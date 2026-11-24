import { buildUserBackupFiles } from './backup-files.mjs';
const BACKUP_DAYS = 30;
const backupEncoder = new TextEncoder();
const backupFail = message => { throw Object.assign(new Error(message), { status: 503 }); };
const backupHash = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', backupEncoder.encode(value))), b => b.toString(16).padStart(2, '0')).join('');
const backupJson = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
const backupDay = date => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const backupMetadata = row => ({ id: row.id, kind: row.kind, createdAt: row.created_at, accounts: row.account_count, records: row.record_count, bytes: row.size_bytes, sha256: row.sha256, files: Number(row.files_count || 0) });

async function backupObject(env, row) {
  const object = await env.BUCKET.get(row.object_key);
  if (!object) backupFail('Arquivo de backup não encontrado.');
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await object.arrayBuffer());
  if (backupEncoder.encode(text).length !== row.size_bytes || await backupHash(text) !== row.sha256) backupFail('Falha na verificação de integridade do backup.');
  return text;
}

async function pruneBackups(env) {
  const cutoff = new Date(Date.now() - BACKUP_DAYS * 86400000).toISOString();
  const { results } = await env.DB.prepare('SELECT id, object_key FROM backups WHERE created_at < ? ORDER BY created_at LIMIT 100').bind(cutoff).all();
  for (const row of results) {
    const { results: files } = await env.DB.prepare('SELECT object_key FROM backup_files WHERE backup_id = ?').bind(row.id).all();
    for (const file of files) await env.BUCKET.delete(file.object_key);
    await env.BUCKET.delete(row.object_key);
    await env.DB.prepare('DELETE FROM backups WHERE id = ? AND created_at < ?').bind(row.id, cutoff).run();
  }
}

export async function createBackup(env, kind = 'automatic') {
  if (!env.BUCKET) backupFail('O armazenamento de backups não está disponível.');
  if (!['automatic', 'daily', 'manual'].includes(kind)) backupFail('Tipo de backup inválido.');
  // D1 executes this read batch in one transaction, keeping accounts and production consistent.
  const [users, production, pending, refused] = await env.DB.batch([
    env.DB.prepare('SELECT id, username, name, password_hash, role, active, created_at FROM users ORDER BY id'),
    env.DB.prepare('SELECT user_id, payload, revision, updated_at FROM user_data ORDER BY user_id'),
    env.DB.prepare('SELECT id, payload FROM initial_import ORDER BY id'),
    env.DB.prepare('SELECT id, user_id, os, modelo, serie, motivo, situations, created_at AS createdAt FROM refused_orders ORDER BY user_id, created_at, id')
  ]);
  const state = { users: users.results, userData: production.results, initialImport: pending.results,
    ...(refused.results.length ? { refusedOrders: refused.results } : {}) };
  if (state.users.length !== state.userData.length || state.users.some(u => !state.userData.some(d => d.user_id === u.id))) backupFail('Não foi possível confirmar os dados de todas as contas.');
  const stateHash = await backupHash(JSON.stringify(state));
  const date = new Date();
  const slot = kind === 'daily' ? 'v2-daily-' + backupDay(date) : kind === 'manual' ? 'v2-manual-' + crypto.randomUUID() : 'v2-state-' + stateHash;
  const existing = await env.DB.prepare('SELECT b.*, (SELECT COUNT(*) FROM backup_files f WHERE f.backup_id = b.id) AS files_count FROM backups b WHERE slot = ?').bind(slot).first();
  if (existing) {
    const object = await env.BUCKET.head(existing.object_key);
    let complete = !!object && object.size === existing.size_bytes && object.customMetadata?.sha256 === existing.sha256 && existing.files_count === existing.account_count * 2;
    if (complete) {
      const { results: files } = await env.DB.prepare('SELECT * FROM backup_files WHERE backup_id = ?').bind(existing.id).all();
      for (const file of files) { const head = await env.BUCKET.head(file.object_key); if (!head || head.size !== file.size_bytes || head.customMetadata?.sha256 !== file.sha256) { complete = false; break; } }
    }
    if (complete) return { ...backupMetadata(existing), reused: true };
    // Keep the previous copy and allow a repaired copy to take over this slot.
    await env.DB.prepare('UPDATE backups SET slot = ? WHERE id = ?').bind('superseded-' + existing.id, existing.id).run();
  }
  const refusedByUser = new Map();
  for (const { user_id, ...order } of refused.results) {
    if (!refusedByUser.has(user_id)) refusedByUser.set(user_id, []);
    refusedByUser.get(user_id).push({ ...order, situations: JSON.parse(order.situations) });
  }
  const userData = state.userData.map(row => {
    const payload = JSON.parse(row.payload);
    if (refusedByUser.has(row.user_id)) payload.refusedOrders = refusedByUser.get(row.user_id);
    return { ...row, payload };
  });
  const initialImport = state.initialImport.map(row => ({ ...row, payload: JSON.parse(row.payload) }));
  const recordCount = userData.reduce((total, row) => {
    const keys = new Set([...(row.payload.archivedRecords || []), ...(row.payload.records || [])].map(r => String(r.os || '').trim().toUpperCase() + '|' + (r.status || 'orcamento')));
    return total + keys.size + (row.payload.refusedOrders?.length || 0);
  }, 0);
  const id = crypto.randomUUID();
  const createdAt = date.toISOString();
  const artifacts = buildUserBackupFiles(state.users, userData, id, createdAt, backupDay(date));
  for (const artifact of artifacts) { artifact.bytes = backupEncoder.encode(artifact.content).length; artifact.sha256 = await backupHash(artifact.content); }
  const manifest = artifacts.map(({ content, ...metadata }) => metadata);
  const file = JSON.stringify({ format: 'controle-producao-backup', version: 2, createdAt, users: state.users, userData, initialImport, files: manifest });
  const bytes = backupEncoder.encode(file).length;
  if (bytes > 20 * 1024 * 1024) backupFail('O backup excede o tamanho permitido.');
  const sha256 = await backupHash(file);
  const key = `backups/sistema/${backupDay(date)}/${id}.json`;
  const uploaded = [];
  let result;
  try {
    for (const artifact of [...artifacts, { objectKey: key, content: file, bytes, sha256, category: 'sistema' }]) {
      const written = await env.BUCKET.put(artifact.objectKey, artifact.content, { httpMetadata: { contentType: artifact.category === 'planilha' ? 'text/csv; charset=utf-8' : artifact.category === 'relatorio' ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8' }, customMetadata: { sha256: artifact.sha256, backupId: id } });
      uploaded.push(artifact.objectKey);
      const head = await env.BUCKET.head(artifact.objectKey);
      if (!written || !head || head.size !== artifact.bytes || head.customMetadata?.sha256 !== artifact.sha256) backupFail('Não foi possível confirmar a gravação do backup.');
    }
    const statements = [env.DB.prepare('INSERT OR IGNORE INTO backups (id, slot, object_key, kind, created_at, account_count, record_count, size_bytes, sha256, state_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(id, slot, key, kind, createdAt, state.users.length, recordCount, bytes, sha256, stateHash)];
    for (const artifact of artifacts) statements.push(env.DB.prepare('INSERT INTO backup_files (id, backup_id, user_id, username, display_name, category, object_key, filename, size_bytes, sha256) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM backups WHERE id = ?)').bind(artifact.id, id, artifact.userId, artifact.username, artifact.displayName, artifact.category, artifact.objectKey, artifact.filename, artifact.bytes, artifact.sha256, id));
    result = (await env.DB.batch(statements))[0];
  } catch (error) { for (const objectKey of uploaded) await env.BUCKET.delete(objectKey); throw error; }
  if (result.meta.changes !== 1) {
    for (const objectKey of uploaded) await env.BUCKET.delete(objectKey);
    const winner = await env.DB.prepare('SELECT b.*, (SELECT COUNT(*) FROM backup_files f WHERE f.backup_id = b.id) AS files_count FROM backups b WHERE slot = ?').bind(slot).first();
    if (!winner) backupFail('Não foi possível localizar a cópia de segurança.');
    return { ...backupMetadata(winner), reused: true };
  }
  try { await pruneBackups(env); } catch (error) { console.error('Backup retention cleanup failed:', error.message); }
  return { id, kind, createdAt, accounts: state.users.length, records: recordCount, bytes, sha256, files: artifacts.length, reused: false };
}

export async function backupBeforeChange(env) {
  if (env.BUCKET || env.BACKUPS_REQUIRED === '1') await createBackup(env);
}

export async function backupAfterChange(env) {
  if (!env.BUCKET && env.BACKUPS_REQUIRED !== '1') return null;
  try { return { ok: true, copy: await createBackup(env) }; }
  catch (error) { console.error('Automatic backup failed:', error.message); return { ok: false, error: 'Os dados foram salvos, mas o backup precisa ser repetido pelo administrador.' }; }
}

export async function listBackups(env) {
  const { results } = await env.DB.prepare('SELECT b.*, (SELECT COUNT(*) FROM backup_files f WHERE f.backup_id = b.id) AS files_count FROM backups b ORDER BY created_at DESC, id DESC LIMIT 100').all();
  return { enabled: !!env.BUCKET, retentionDays: BACKUP_DAYS, items: results.map(backupMetadata) };
}

export async function downloadBackup(env, id) {
  const row = await env.DB.prepare('SELECT * FROM backups WHERE id = ?').bind(id).first();
  if (!row) return backupJson({ error: 'Backup não encontrado.' }, 404);
  const text = await backupObject(env, row);
  return new Response(text, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="backup-producao-${row.created_at.slice(0, 10)}-${row.id}.json"`, 'Cache-Control': 'no-store' } });
}

export async function listBackupFiles(env, backupId) {
  const { results } = await env.DB.prepare('SELECT id, user_id, username, display_name, category, object_key, filename, size_bytes FROM backup_files WHERE backup_id = ? ORDER BY username, user_id, category').bind(backupId).all();
  return { files: results.map(file => ({ id: file.id, userId: file.user_id, username: file.username, name: file.display_name, category: file.category, folder: file.object_key.slice(0, file.object_key.lastIndexOf('/')), filename: file.filename, bytes: file.size_bytes })) };
}

export async function downloadBackupFile(env, id) {
  const row = await env.DB.prepare('SELECT * FROM backup_files WHERE id = ?').bind(id).first();
  if (!row) return backupJson({ error: 'Arquivo não encontrado.' }, 404);
  const text = await backupObject(env, row);
  return new Response(text, { headers: { 'Content-Type': row.category === 'planilha' ? 'text/csv; charset=utf-8' : 'text/html; charset=utf-8', 'Content-Disposition': `attachment; filename="${row.filename}"`, 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } });
}

export function backupJobInstructions() {
  return { version: 1, client: '/backup-service.js', method: 'POST', path: '/api/backup-job', actions: ['daily', 'verify'], authentication: 'Get this Site using Sites.get_site. Pass its siwc_bypass_bearer_token and current_live_url to the published client through hidden stdin only. Never print or save credentials.', covers: 'All accounts, production and history; no active session tokens.' };
}

export async function handleBackupJob(request, env) {
  const timestamp = request.headers.get('X-Backup-Timestamp') || '';
  const signature = request.headers.get('X-Backup-Signature') || '';
  if (!env.BACKUP_SIGNING_KEY || !/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 || !/^[a-f0-9]{64}$/.test(signature)) return backupJson({ error: 'Autenticação do backup inválida.' }, 401);
  const body = await request.text();
  if (body.length > 1024) return backupJson({ error: 'Solicitação inválida.' }, 400);
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(env.BACKUP_SIGNING_KEY.match(/../g), h => parseInt(h, 16)), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify('HMAC', key, Uint8Array.from(signature.match(/../g), h => parseInt(h, 16)), backupEncoder.encode(timestamp + '\n' + body));
  if (!valid) return backupJson({ error: 'Autenticação do backup inválida.' }, 401);
  let input;
  try { input = JSON.parse(body); } catch { return backupJson({ error: 'JSON inválido.' }, 400); }
  let copy;
  if (input.action === 'daily') copy = await createBackup(env, 'daily');
  else if (input.action === 'verify') copy = (await listBackups(env)).items[0];
  else return backupJson({ error: 'Operação inválida.' }, 400);
  if (!copy) return backupJson({ error: 'Nenhuma cópia encontrada.' }, 404);
  const row = await env.DB.prepare('SELECT * FROM backups WHERE id = ?').bind(copy.id).first();
  const text = await backupObject(env, row);
  const saved = JSON.parse(text);
  if (saved.users.length !== copy.accounts || saved.userData.length !== copy.accounts) backupFail('Backup incompleto.');
  if (saved.version >= 2) {
    const { results: files } = await env.DB.prepare('SELECT * FROM backup_files WHERE backup_id = ?').bind(copy.id).all();
    if (files.length !== copy.accounts * 2) backupFail('As pastas dos técnicos estão incompletas.');
    for (const file of files) await backupObject(env, file);
  }
  return backupJson({ ok: true, verified: true, backup: copy, retentionDays: BACKUP_DAYS });
}
