const KV_LIMIT = 64 * 1024;
const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;
let stateWriteQueue = Promise.resolve();
let stateCache;
let stateLoadPromise;
const catalogMemoryCache = new Map();
let activeSession;

function textFromReply(reply) {
  const block = reply?.content?.find(item => item.type === 'text');
  return block?.text ?? '';
}

function unwrap(reply) {
  if (reply?.isError) throw new Error(textFromReply(reply) || 'Host tool call failed.');
  const text = textFromReply(reply);
  if (text) {
    try { return JSON.parse(text); } catch { /* structuredContent may be the usable result */ }
  }
  return reply?.structuredContent ?? reply;
}

function sessionId(args) {
  return args.session || args.session_id || args.cindy_ui?.sessionId || args.session_context?.session_id || '';
}

function modelId(value) {
  return typeof value === 'string' && value.includes('/') && !(/[\s\u0000-\u001f]/.test(value)) ? value.trim() : '';
}

function splitModel(id) {
  const slash = id.indexOf('/');
  return { provider: id.slice(0, slash), name: id.slice(slash + 1) };
}

function knownDefaultModel(state) {
  if (modelId(state.defaultModel)) return state.defaultModel;
  const entries = Object.values(state.catalogs || {});
  const cached = entries.find(entry => modelId(entry?.configuredDefault));
  if (cached) return cached.configuredDefault;
  for (const entry of catalogMemoryCache.values()) {
    if (modelId(entry?.configuredDefault)) return entry.configuredDefault;
  }
  return null;
}

async function updateNativeModelStatus(session, model, fallbackModel = null) {
  if (!cindy.ui?.updateContribution) return;
  const shownModel = model || fallbackModel;
  const title = shownModel ? 'Magpie · ' + shownModel : 'Magpie · default';
  const value = shownModel || 'default';
  const target = session ? { sessionId: session } : undefined;
  try {
    await cindy.ui.updateContribution('picker-button', () => ({ title }), target);
    await cindy.ui.updateContribution('model-status', () => ({ title: 'Magpie Image', value, visible: true }), target);
  } catch { /* The picker and resolver remain usable when the host has no active consumer. */ }
}

async function writeComposerInstruction(session, model) {
  if (!session || !model || !cindy.ui?.draft) return;
  const text = 'Use Magpie Image to generate an image with model=' + model + '. Describe the image in this message.';
  try {
    await cindy.ui.draft({ mode: 'append', text }, { sessionId: session });
  } catch { /* Selection remains saved when the task has no editable composer. */ }
}

async function syncActiveStatus(session) {
  if (!session) return;
  const state = await getState();
  const cached = catalogMemoryCache.get(session) || state.catalogs?.[session];
  await updateNativeModelStatus(session, modelId(state.selections?.[session]) || null, cached?.configuredDefault || knownDefaultModel(state));
}

async function readState() {
  const response = await fetch('/kv');
  if (!response.ok) throw new Error('Unable to read the saved model selection.');
  const value = await response.json();
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

async function getState() {
  if (stateCache) return stateCache;
  if (!stateLoadPromise) {
    stateLoadPromise = readState().then(value => {
      stateCache = value;
      return value;
    });
  }
  return stateLoadPromise;
}

async function writeState(value) {
  const body = JSON.stringify(value);
  if (body.length > KV_LIMIT) throw new Error('The saved selection is too large.');
  const response = await fetch('/kv', { method: 'PUT', body });
  if (!response.ok) throw new Error('Unable to save the model selection.');
}

function validCatalogCache(value) {
  return value && Array.isArray(value.models) && value.models.length &&
    typeof value.cachedAt === 'number' && Date.now() - value.cachedAt < MODEL_CACHE_TTL_MS;
}

async function updateState(mutator) {
  const operation = stateWriteQueue.then(async () => {
    const current = await getState();
    const next = mutator(current);
    await writeState(next);
    stateCache = next;
    return next;
  });
  stateWriteQueue = operation.catch(() => undefined);
  return operation;
}

async function readMagpieCatalog(session, forceRefresh = false) {
  if (!session) throw new Error('No Cindy session is available for the Magpie catalog.');
  let state = await getState();
  let directory = catalogMemoryCache.get(session) || state.catalogs?.[session];

  if (forceRefresh || !validCatalogCache(directory)) {
    const raw = await cindy.host.call('cindy_helper', 'get_session_tool_catalog', {
      session_id: session,
      method: 'readMcpServerTools',
      server_name: 'magpie-image'
    });
    const reply = unwrap(raw);
    const tools = reply?.result?.tools ?? reply?.tools ?? [];
    const imageTool = tools.find(tool => tool?.name === 'generate_image');
    const field = imageTool?.inputSchema?.properties?.model;
    const models = [...new Set((field?.enum ?? []).map(modelId).filter(Boolean))];
    if (!models.length) throw new Error('Magpie Image has not advertised any selectable image models for this session.');
    const description = typeof field?.description === 'string' ? field.description : '';
    const defaultMatch = description.match(/(?:now|current(?:ly)?)\s+([^\s,)]+\/[^\s,)]+)/i);
    const configuredDefault = defaultMatch && models.includes(defaultMatch[1]) ? defaultMatch[1] : null;
    directory = { models, configuredDefault, cachedAt: Date.now() };
    catalogMemoryCache.set(session, directory);
    state = await updateState(current => ({
      ...current,
      catalogs: { ...(current.catalogs || {}), [session]: directory },
      defaultModel: configuredDefault || current.defaultModel || null
    }));
  }

  const models = directory.models;
  const saved = modelId(state.selections?.[session]);
  const selected = saved && models.includes(saved) ? saved : null;
  const configuredDefault = directory.configuredDefault;
  if (configuredDefault && state.defaultModel !== configuredDefault) {
    state = await updateState(current => ({ ...current, defaultModel: configuredDefault }));
  }
  const groups = Object.entries(models.reduce((map, id) => {
    const { provider, name } = splitModel(id);
    (map[provider] ||= []).push({ id, name });
    return map;
  }, {})).map(([provider, items]) => ({ provider, items }));

    await updateNativeModelStatus(session, selected, configuredDefault);
  return { models, groups, selected, configuredDefault, cached: Date.now() - directory.cachedAt < MODEL_CACHE_TTL_MS };
}

async function refreshCatalogInBackground(session) {
  if (!session) return;
  try { await readMagpieCatalog(session, true); } catch { /* Cached status remains available when Magpie is unavailable. */ }
}

function result(data) {
  return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
}

async function handle(msg) {
  const args = msg.args || {};
  const session = sessionId(args);

  if (msg.tool === 'catalog') return result(await readMagpieCatalog(session, Boolean(args.force)));

  if (msg.tool === 'choose') {
    const model = String(args.model ?? '').trim();
    const catalog = await readMagpieCatalog(session);
    if (model && !catalog.models.includes(model)) throw new Error('That model is no longer advertised by Magpie Image. Refresh the catalog and choose again.');
    await updateState(state => {
      const next = { ...state, selections: { ...(state.selections || {}) } };
      if (model) next.selections[session] = model;
      else delete next.selections[session];
      return next;
    });
    await updateNativeModelStatus(session, model || catalog.configuredDefault);
    await writeComposerInstruction(session, model || catalog.configuredDefault);
    return result({ selected: model || null, followsDefault: !model });
  }

  if (msg.tool === 'resolve_image_model') {
    const catalog = await readMagpieCatalog(session);
    return result({ model: catalog.selected, selected: catalog.selected, followsDefault: !catalog.selected, configuredDefault: catalog.configuredDefault });
  }

  if (msg.tool === 'complete') {
    const query = String(args.query || '').trim().toLowerCase();
    const catalog = await readMagpieCatalog(session);
    const terms = query.replace(/^\/?@?/, '').split(/\s+/).filter(Boolean);
    const items = catalog.models.filter(id => terms.every(term => id.toLowerCase().includes(term))).slice(0, 20).map((id, index) => ({
      id: 'magpie-image-' + index,
      label: id,
      description: 'Select this live Magpie Image model',
      insertText: 'Use Magpie Image with model=' + id + ' for this image generation.'
    }));
    return result({ items });
  }

  throw new Error('Unknown tool: ' + msg.tool);
}

cindy.onHostMessage(async msg => {
  if (msg.type === 'event') {
    const session = msg.data?.sessionId;
    if (msg.name === 'did-session-switched' || msg.name === 'did-session-created') {
      activeSession = session;
      await syncActiveStatus(session);
      void refreshCatalogInBackground(session);
    }
    if (msg.name === 'did-turn-start' || msg.name === 'did-turn-end') {
      activeSession = session;
      await syncActiveStatus(session);
    }
    return;
  }
  if (msg.type !== 'tool-call') return;
  try {
    await cindy.send({ type: 'tool-result', callId: msg.callId, ok: true, result: await handle(msg) });
  } catch (error) {
    await cindy.send({ type: 'tool-result', callId: msg.callId, ok: false, errorCode: 'INVALID_PARAMS', message: error instanceof Error ? error.message : 'Magpie Image picker failed.' });
  }
});
