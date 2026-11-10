import fs from 'node:fs';
import path from 'node:path';
const assets = {};
for (const name of fs.readdirSync('public')) {
  if (!/\.(html|js|css)$/.test(name)) throw Error('Unexpected public asset: ' + name);
  assets['/' + name] = fs.readFileSync(path.join('public', name), 'utf8');
}
const backupFiles = fs.readFileSync('worker/backup-files.mjs', 'utf8').replaceAll('export ', '');
const backups = fs.readFileSync('worker/backups.mjs', 'utf8').replace(/^import .* from '\.\/backup-files\.mjs';\r?\n/m, '').replaceAll('export ', '');
const api = fs.readFileSync('worker/api.mjs', 'utf8').replace(/^import .* from '\.\/backups\.mjs';\r?\n/m, '').replace('export async function handleApi', 'async function handleApi');
const router = fs.readFileSync('worker/router.mjs', 'utf8').replace("import { handleApi } from './api.mjs';", '').replace('export function createHandler', 'function createHandler');
const worker = `const assets = ${JSON.stringify(assets)};\n${backupFiles}\n${backups}\n${api}\n${router}\nexport default { fetch: createHandler(assets) };\n`;
fs.mkdirSync('dist/server', { recursive: true }); fs.mkdirSync('dist/.openai', { recursive: true });
fs.writeFileSync('dist/server/index.js', worker);
fs.copyFileSync('.openai/hosting.json', 'dist/.openai/hosting.json');
console.log(`Built Worker with ${Object.keys(assets).length} assets and D1 storage.`);
