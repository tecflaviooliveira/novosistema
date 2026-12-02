import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHandler } from './worker/router.mjs';
import { localDatabase } from './scripts/sqlite.mjs';
import { localBucket } from './scripts/local-bucket.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, '.data'));
if (!process.env.BOOTSTRAP_TOKEN) throw new Error('Configure BOOTSTRAP_TOKEN como variável de ambiente antes de iniciar.');
fs.mkdirSync(dataDir, { recursive: true });

const env = {
  DB: localDatabase(path.join(dataDir, 'production.sqlite')),
  BUCKET: localBucket(path.join(dataDir, 'backups')),
  BACKUPS_REQUIRED: '1',
  BOOTSTRAP_TOKEN: process.env.BOOTSTRAP_TOKEN,
};
const assets = Object.fromEntries(fs.readdirSync(path.join(root, 'public'))
  .filter(name => /\.(html|css|js)$/.test(name))
  .map(name => ['/' + name, fs.readFileSync(path.join(root, 'public', name), 'utf8')]));
const handler = createHandler(assets);
const server = http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    const protocol = forwardedProto === 'https' ? 'https' : 'http';
    const request = new Request(`${protocol}://${req.headers.host || 'localhost'}${req.url}`, {
      method: req.method,
      headers: req.headers,
      ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
    });
    const response = await handler(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error('Request failed:', error.message);
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Falha no servidor.');
  }
});

const port = Number(process.env.PORT || 3000);
server.listen(port, '0.0.0.0', () => console.log(`Controle de Produção ouvindo na porta ${port}.`));
