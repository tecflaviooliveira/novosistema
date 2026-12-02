import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localDatabase } from './sqlite.mjs';
import { localBucket } from './local-bucket.mjs';
import { createBackup, downloadBackup } from '../worker/backups.mjs';

const root = path.dirname(fileURLToPath(new URL('../server.mjs', import.meta.url)));
const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, '.data'));
fs.mkdirSync(dataDir, { recursive: true });
const env = {
  DB: localDatabase(path.join(dataDir, 'production.sqlite')),
  BUCKET: localBucket(path.join(dataDir, 'backups')),
};
try {
  const backup = await createBackup(env, 'daily');
  const response = await downloadBackup(env, backup.id);
  if (!response.ok) throw new Error('Não foi possível reler o backup criado.');
  const saved = await response.json();
  if (saved.users.length !== backup.accounts || saved.userData.length !== backup.accounts) throw new Error('A verificação das contas falhou.');
  console.log(JSON.stringify({ ok: true, verified: true, backup }));
} finally {
  env.DB.close();
}
