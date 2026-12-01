import fs from 'node:fs';
import { productionClient } from '../lib/database.mjs';
import { migrate } from './migrate.mjs';

if (process.env.VERCEL === '1') {
  for (const name of ['BLOB_READ_WRITE_TOKEN', 'CRON_SECRET']) {
    if (!process.env[name]) throw Error(`Configure ${name} nas variáveis de ambiente da Vercel antes de publicar.`);
  }
  const client = productionClient();
  try {
    await migrate(client);
    const users = await client.execute('SELECT id FROM users LIMIT 1');
    if (!users.rows.length && !process.env.BOOTSTRAP_TOKEN) throw Error('Configure BOOTSTRAP_TOKEN para criar o primeiro administrador.');
    console.log('Migrações do banco concluídas.');
  }
  finally { client.close(); }
}

const output = new URL('../dist/', import.meta.url);
fs.mkdirSync(output, { recursive: true });
for (const name of fs.readdirSync(new URL('../public/', import.meta.url))) {
  if (!/\.(html|css|js)$/.test(name) || name === 'backup-service.js') continue;
  fs.copyFileSync(new URL('../public/' + name, import.meta.url), new URL(name === 'index.html' ? 'painel.html' : name, output));
}
fs.writeFileSync(new URL('index.html', output), '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/login.html"><title>Controle de Produção</title><a href="/login.html">Entrar no sistema</a></html>');
console.log('Telas da Vercel geradas em dist/. As APIs usam Turso e Blob privado.');
