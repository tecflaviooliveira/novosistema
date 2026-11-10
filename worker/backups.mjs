const BACKUP_DAYS = 30;
const backupEncoder = new TextEncoder();
const backupFail = message => { throw Object.assign(new Error(message), { status: 503 }); };
const backupHash = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', backupEncoder.encode(value))), b => b.toString(16).padStart(2, '0')).join('');
const backupJson = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
const backupDay = date => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const backupMetadata = row => ({ id: row.id, kind: row.kind, createdAt: row.created_at, accounts: row.account_count, records: row.record_count, bytes: row.size_bytes, sha256: row.sha256 });

async function backupObject(env, row) {
  const object = await env.BUCKET.get(row.object_key);
  if (!object) backupFail('Arquivo de backup não encontrado.');
  const text = await object.text();
  if (backupEncoder.encode(text).length !== row.size_bytes || await backupHash(text) !== row.sha256) backupFail('Falha na verificação de integridade do backup.');
  return text;
}

async function pruneBackups(env) {
  const cutoff = new Date(Date.now() - BACKUP_DAYS * 86400000).toISOString();
  const { results } = await env.DB.prepare('SELECT id, object_key FROM backups WHERE created_at < ? ORDER BY created_at LIMIT 100').bind(cutoff).all();
  for (const row of results) {
    await env.BUCKET.delete(row.object_key);
    await env.DB.prepare('DELETE FROM backups WHERE id = ? AND created_at < ?').bind(row.id, cutoff).run();
  }
}

export async function createBackup(env, kind = 'automatic') {
  if (!env.BUCKET) backupFail('O armazenamento de backups não está disponível.');
  if (!['automatic', 'daily', 'manual'].includes(kind)) backupFail('Tipo de backup inválido.');
  // D1 executes this read batch in one transaction, keeping accounts and production consistent.
  const [users, production, pending] = await env.DB.batch([
    env.DB.prepare('SELECT id, username, name, password_hash, role, active, created_at FROM users ORDER BY id'),
    env.DB.prepare('SELECT user_id, payload, revision, updated_at FROM user_data ORDER BY user_id'),
    env.DB.prepare('SELECT id, payload FROM initial_import ORDER BY id')
  ]);
  const state = { users: users.results, userData: production.results, initialImport: pending.results };
  if (state.users.length !== state.userData.length || state.users.some(u => !state.userData.some(d => d.user_id === u.id))) backupFail('Não foi possível confirmar os dados de todas as contas.');
  const stateHash = await backupHash(JSON.stringify(state));
  const date = new Date();
  const slot = kind === 'daily' ? 'daily-' + backupDay(date) : kind === 'manual' ? 'manual-' + crypto.randomUUID() : 'state-' + stateHash;
  const existing = await env.DB.prepare('SELECT * FROM backups WHERE slot = ?').bind(slot).first();
  if (existing) {
    const object = await env.BUCKET.head(existing.object_key);
    if (object && object.size === existing.size_bytes && object.customMetadata?.sha256 === existing.sha256) return { ...backupMetadata(existing), reused: true };
    await env.DB.prepare('DELETE FROM backups WHERE id = ?').bind(existing.id).run();
  }
  const userData = state.userData.map(row => ({ ...row, payload: JSON.parse(row.payload) }));
  const initialImport = state.initialImport.map(row => ({ ...row, payload: JSON.parse(row.payload) }));
  const recordCount = userData.reduce((total, row) => {
    const keys = new Set([...(row.payload.archivedRecords || []), ...(row.payload.records || [])].map(r => String(r.os || '').trim().toUpperCase() + '|' + (r.status || 'orcamento')));
    return total + keys.size;
  }, 0);
  const id = crypto.randomUUID();
  const createdAt = date.toISOString();
  const file = JSON.stringify({ format: 'controle-producao-backup', version: 1, createdAt, users: state.users, userData, initialImport });
  const bytes = backupEncoder.encode(file).length;
  if (bytes > 20 * 1024 * 1024) backupFail('O backup excede o tamanho permitido.');
  const sha256 = await backupHash(file);
  const key = `backups/${createdAt.slice(0, 10)}/${id}.json`;
  const written = await env.BUCKET.put(key, file, { httpMetadata: { contentType: 'application/json; charset=utf-8' }, customMetadata: { sha256, accounts: String(state.users.length) } });
  const head = await env.BUCKET.head(key);
  if (!written || !head || head.size !== bytes || head.customMetadata?.sha256 !== sha256) backupFail('Não foi possível confirmar a gravação do backup.');
  let result;
  try {
    result = await env.DB.prepare('INSERT OR IGNORE INTO backups (id, slot, object_key, kind, created_at, account_count, record_count, size_bytes, sha256, state_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(id, slot, key, kind, createdAt, state.users.length, recordCount, bytes, sha256, stateHash).run();
  } catch (error) { await env.BUCKET.delete(key); throw error; }
  if (result.meta.changes !== 1) {
    await env.BUCKET.delete(key);
    const winner = await env.DB.prepare('SELECT * FROM backups WHERE slot = ?').bind(slot).first();
    if (!winner) backupFail('Não foi possível localizar a cópia de segurança.');
    return { ...backupMetadata(winner), reused: true };
  }
  try { await pruneBackups(env); } catch (error) { console.error('Backup retention cleanup failed:', error.message); }
  return { id, kind, createdAt, accounts: state.users.length, records: recordCount, bytes, sha256, reused: false };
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
  const { results } = await env.DB.prepare('SELECT * FROM backups ORDER BY created_at DESC, id DESC LIMIT 100').all();
  return { enabled: !!env.BUCKET, retentionDays: BACKUP_DAYS, items: results.map(backupMetadata) };
}

export async function downloadBackup(env, id) {
  const row = await env.DB.prepare('SELECT * FROM backups WHERE id = ?').bind(id).first();
  if (!row) return backupJson({ error: 'Backup não encontrado.' }, 404);
  const text = await backupObject(env, row);
  return new Response(text, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="backup-producao-${row.created_at.slice(0, 10)}-${row.id}.json"`, 'Cache-Control': 'no-store' } });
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
  return backupJson({ ok: true, verified: true, backup: copy, retentionDays: BACKUP_DAYS });
}
