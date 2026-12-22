const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'web');
const destination = path.join(root, 'dist');
if (!fs.existsSync(path.join(source, 'index.html'))) throw new Error('Missing web/index.html');
fs.rmSync(destination, { recursive: true, force: true });
fs.cpSync(source, destination, { recursive: true });
console.log('Built the launchpad into dist/. API functions deploy separately from api/.');
