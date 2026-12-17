const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const pluginDir = path.join(root, 'plugin');
const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, 'ghost.json'), 'utf8'));

for (const name of ['ghost.json', 'main.js', 'picker.html']) {
  if (!fs.existsSync(path.join(pluginDir, name))) {
    throw new Error('Missing plugin/' + name);
  }
}

if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) {
  throw new Error('ghost.json version must be semver');
}
if (manifest.id !== 'magpie-image-picker') {
  throw new Error('Unexpected plugin id');
}

const picker = fs.readFileSync(path.join(pluginDir, 'picker.html'), 'utf8');
if (picker.includes('sendMessage')) {
  throw new Error('Model selection must not send chat messages');
}
if (!picker.includes("call('choose'")) {
  throw new Error('Picker must persist a selection');
}

const main = fs.readFileSync(path.join(pluginDir, 'main.js'), 'utf8');
if (!main.includes("name === 'generate_image'")) {
  throw new Error('Catalog must read Magpie generate_image');
}

console.log('ok: ' + manifest.id + ' ' + manifest.version);
