const KV_LIMIT = 64 * 1024;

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

async function updateNativeModelStatus(session, model) {
  if (!cindy.ui?.updateContribution) return;
  const title = model ? 'Magpie · ' + model : 'Magpie · default';
  const target = session ? { sessionId: session } : undefined;
  try {
    await cindy.ui.updateContribution('picker-button', () => ({ title }), target);
    await cindy.ui.updateContribution('model-status', () => ({ title, visible: true }), target);
  } catch { /* The picker and resolver remain usable when the host has no active consumer. */ }
}

async function readState() {
  const response = await fetch('/kv');
  if (!response.ok) throw new Error('Unable to read the saved model selection.');
  const value = await response.json();
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

async function writeState(value) {
  const body = JSON.stringify(value);
  if (body.length > KV_LIMIT) throw new Error('The saved selection is too large.');
  const response = await fetch('/kv', { method: 'PUT', body });
  if (!response.ok) throw new Error('Unable to save the model selection.');
}

async function readMagpieCatalog(session) {
  if (!session) throw new Error('No Cindy session is available for the Magpie catalog.');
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

  const state = await readState();
  const saved = modelId(state.selections?.[session]);
  const selected = saved && models.includes(saved) ? saved : null;
  const description = typeof field?.description === 'string' ? field.description : '';
  const defaultMatch = description.match(/(?:now|current(?:ly)?)\s+([^\s,)]+\/[^\s,)]+)/i);
  const configuredDefault = defaultMatch && models.includes(defaultMatch[1]) ? defaultMatch[1] : null;
  const groups = Object.entries(models.reduce((map, id) => {
    const { provider, name } = splitModel(id);
    (map[provider] ||= []).push({ id, name });
    return map;
  }, {})).map(([provider, items]) => ({ provider, items }));

  await updateNativeModelStatus(session, selected || configuredDefault);
  return { models, groups, selected, configuredDefault };
}

function result(data) {
  return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
}

async function handle(msg) {
  const args = msg.args || {};
  const session = sessionId(args);

  if (msg.tool === 'catalog') return result(await readMagpieCatalog(session));

  if (msg.tool === 'choose') {
    const model = String(args.model ?? '').trim();
    const catalog = await readMagpieCatalog(session);
    if (model && !catalog.models.includes(model)) throw new Error('That model is no longer advertised by Magpie Image. Refresh the catalog and choose again.');
    const state = await readState();
    state.selections = { ...(state.selections || {}) };
    if (model) state.selections[session] = model;
    else delete state.selections[session];
    await writeState(state);
    await updateNativeModelStatus(session, model || catalog.configuredDefault);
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
  if (msg.type !== 'tool-call') return;
  try {
    await cindy.send({ type: 'tool-result', callId: msg.callId, ok: true, result: await handle(msg) });
  } catch (error) {
    await cindy.send({ type: 'tool-result', callId: msg.callId, ok: false, errorCode: 'INVALID_PARAMS', message: error instanceof Error ? error.message : 'Magpie Image picker failed.' });
  }
});
