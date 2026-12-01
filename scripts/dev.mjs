import http from 'node:http';
import fs from 'node:fs';
import { createHandler } from '../worker/router.mjs';
import { localDatabase } from './sqlite.mjs';
import { localBucket } from './local-bucket.mjs';
fs.mkdirSync('.local', { recursive: true });
const bootstrapToken = process.env.BOOTSTRAP_TOKEN || 'local-development-setup';
const env = { DB: localDatabase('.local/production.sqlite'), BUCKET: localBucket('.local/backups'), BACKUPS_REQUIRED: '1', BOOTSTRAP_TOKEN: bootstrapToken, BACKUP_SIGNING_KEY: process.env.BACKUP_SIGNING_KEY };
const server = http.createServer(async (req, res) => {
  try {
    const assets = Object.fromEntries(fs.readdirSync('public').filter(n => /\.(html|css|js)$/.test(n)).map(n => ['/' + n, fs.readFileSync('public/' + n, 'utf8')]));
    const body = []; for await (const chunk of req) body.push(chunk);
    const url = `http://${req.headers.host}${req.url}`;
    const request = new Request(url, { method: req.method, headers: req.headers, ...(body.length ? { body: Buffer.concat(body) } : {}) });
    const response = await createHandler(assets)(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) { console.error(error); res.writeHead(500); res.end('Falha no servidor local.'); }
});
server.listen(Number(process.env.PORT || 3850), '127.0.0.1', () => console.log(`Local: http://127.0.0.1:${server.address().port}\nSetup URL: http://127.0.0.1:${server.address().port}/login.html#setup=${bootstrapToken}`));
