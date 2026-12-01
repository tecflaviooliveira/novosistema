import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { productionClient } from '../lib/database.mjs';
import { migrate } from './migrate.mjs';

export function validateBackup(input) {
  if (input?.format !== 'controle-producao-backup' || ![1, 2].includes(input.version) ||
      !Array.isArray(input.users) || !Array.isArray(input.userData) || !Array.isArray(input.initialImport)) throw Error('Formato de backup inválido.');
  const ids = new Set();
  const logins = new Set();
  for (const user of input.users) {
    if (typeof user.id !== 'string' || ids.has(user.id) || typeof user.username !== 'string' || logins.has(user.username) ||
        typeof user.name !== 'string' || !['admin', 'user'].includes(user.role) || ![0, 1].includes(user.active) ||
        !/^pbkdf2-sha256\$100000\$[a-f0-9]{64}\$[a-f0-9]{64}$/.test(user.password_hash) || typeof user.created_at !== 'string') throw Error('Conta inválida no backup.');
    ids.add(user.id); logins.add(user.username);
  }
  if (ids.size && !input.users.some(u => u.role === 'admin' && u.active)) throw Error('O backup precisa conter um administrador ativo.');
  const productionIds = new Set();
  for (const row of input.userData) {
    if (!ids.has(row.user_id) || productionIds.has(row.user_id) || !Number.isSafeInteger(row.revision) || row.revision < 0 ||
        typeof row.updated_at !== 'string' || !Array.isArray(row.payload?.records) || !Array.isArray(row.payload?.archivedRecords) ||
        !Array.isArray(row.payload?.monthlyReports)) throw Error('Produção inválida no backup.');
    productionIds.add(row.user_id);
  }
  if (productionIds.size !== ids.size) throw Error('O backup não contém a produção de todas as contas.');
  if (input.initialImport.length > 1 || input.initialImport.some(row => row.id !== 1 || !Array.isArray(row.payload?.records) || !Array.isArray(row.payload?.archivedRecords))) throw Error('Importação inicial inválida.');
  return input;
}

// Restoration only targets an empty database. Never replace production accounts.
export async function restore(client, input) {
  const data = validateBackup(input);
  await migrate(client);
  const tx = await client.transaction('write');
  try {
    const existing = await tx.execute('SELECT (SELECT COUNT(*) FROM users) + (SELECT COUNT(*) FROM initial_import) AS total');
    if (existing.rows[0].total !== 0) throw Error('O banco já tem contas ou produção importada. Use um banco novo para restaurar.');
    for (const user of data.users) await tx.execute({ sql: 'INSERT INTO users (id, username, name, password_hash, role, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', args: [user.id, user.username, user.name, user.password_hash, user.role, user.active, user.created_at] });
    for (const row of data.userData) await tx.execute({ sql: 'INSERT INTO user_data (user_id, payload, revision, updated_at) VALUES (?, ?, ?, ?)', args: [row.user_id, JSON.stringify(row.payload), row.revision, row.updated_at] });
    for (const row of data.initialImport) await tx.execute({ sql: 'INSERT INTO initial_import (id, payload) VALUES (?, ?)', args: [1, JSON.stringify(row.payload)] });
    await tx.commit();
  } catch (error) { await tx.rollback(); throw error; }
  finally { tx.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let client;
  try {
    if (!process.argv[2]) throw Error('Informe o arquivo JSON de backup completo.');
    const input = JSON.parse(fs.readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, ''));
    validateBackup(input);
    client = productionClient();
    await restore(client, input);
    console.log('Contas e produção restauradas. Entre com os logins existentes; as sessões antigas não foram importadas. Crie um novo backup na tela Backups.');
  } catch (error) {
    console.error(error.message.startsWith('O banco') || error.message.includes('backup') || error.message.startsWith('Informe') ? error.message : 'Falha na restauração. Confira o arquivo, a conexão e as variáveis do banco.');
    process.exitCode = 1;
  } finally { client?.close(); }
}
