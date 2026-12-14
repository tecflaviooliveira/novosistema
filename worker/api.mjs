import { backupBeforeChange, backupAfterChange, createBackup, listBackups, downloadBackup, listBackupFiles, downloadBackupFile, handleBackupJob, backupJobInstructions } from './backups.mjs';
const COOKIE = 'producao_session';
const SESSION_SECONDS = 60 * 60 * 12;
const MAX_BODY = 1500000;
const USER_ROLES = ['admin', 'user', 'refused'];
const REFUSAL_SITUATIONS = [
  'Orçamento não aprovado',
  'Cliente desistiu do reparo',
  'Sem retorno do cliente',
  'Peça indisponível',
  'Equipamento sem condições de reparo',
  'Cliente optou por trocar o equipamento',
  'Outro'
];
const enc = new TextEncoder();
const now = () => new Date().toISOString();
function productionWeeks(key, daily) {
  const [year, month] = key.split('-').map(Number);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const weeks = {};
  let index = 0;
  for (let day = 1; day <= days; day++) {
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    // Keep a partial opening week with the first full week and any overflow in week four.
    if (!index) index = 1;
    else if (weekday === 1 && day >= 8 && index < 4) index++;
    const week = weeks[index] ??= { start: day, total: 0, taxaTotal: 0, aprovadaTotal: 0 };
    week.end = day;
    const entry = daily?.get(key + '-' + String(day).padStart(2, '0'));
    if (entry) {
      week.total += entry.total;
      week.taxaTotal += entry.taxaTotal;
      week.aprovadaTotal += entry.aprovadaTotal;
    }
  }
  return weeks;
}

const emptyData = name => ({ records: [], archivedRecords: [], monthlyReports: [], tecnico: name });
const normalizeOSNumber = value => String(value || '').trim().toUpperCase();
const productionOSKey = (os, status) => `${os}|${status || 'orcamento'}`;
const productionDatePattern = /^\d{4}-(0[1-9]|1[0-2])-\d{2}$/;
const publicUser = u => ({ id: u.id, username: u.username, name: u.name, role: u.role, active: !!u.active });
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
const random = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(value))), b => b.toString(16).padStart(2, '0')).join('');
function equal(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
async function passwordHash(password, salt = random()) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 100000 }, key, 256);
  return `pbkdf2-sha256$100000$${salt}$${Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('')}`;
}
function credentials(body) {
  const username = String(body.username || '').trim().toLowerCase();
  const name = String(body.name || '').trim();
  const password = String(body.password || '');
  if (!/^[a-z0-9._@-]{3,80}$/.test(username)) fail(400, 'Login deve ter de 3 a 80 caracteres: letras, números, ponto, @, hífen ou sublinhado.');
  if (!name || name.length > 100) fail(400, 'Informe um nome de até 100 caracteres.');
  if (password.length < 1 || password.length > 8) fail(400, 'Informe uma senha de até 8 caracteres.');
  return { username, name, password };
}
async function bodyOf(request) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) fail(415, 'Envie dados no formato JSON.');
  if (Number(request.headers.get('Content-Length')) > MAX_BODY) fail(413, 'Dados excedem o limite permitido.');
  const text = await request.text();
  if (enc.encode(text).length > MAX_BODY) fail(413, 'Dados excedem o limite permitido.');
  try { const data = JSON.parse(text); if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error(); return data; } catch { fail(400, 'JSON inválido.'); }
}
async function handleRefusedOrders(request, env, user) {
  const { DB: db } = env;
  if (request.method === 'GET') {
    if (!['admin', 'refused'].includes(user.role)) fail(403, 'Este perfil não tem acesso ao relatório de O.S. recusadas.');
    if (new URL(request.url).searchParams.get('options') === '1') return json({ situations: REFUSAL_SITUATIONS });
    const query = `SELECT r.id, r.os, r.modelo, r.serie, r.motivo, r.situations,
      r.created_at AS createdAt, u.name AS registeredBy
      FROM refused_orders r JOIN users u ON u.id = r.user_id`;
    const order = ' ORDER BY r.created_at DESC, r.id';
    const statement = user.role === 'admin' ? db.prepare(query + order)
      : db.prepare(query + ' WHERE r.user_id = ?' + order).bind(user.id);
    const { results } = await statement.all();
    return json({ orders: results.map(row => ({ ...row, situations: JSON.parse(row.situations) })) });
  }
  if (request.method !== 'POST') fail(405, 'Método inválido.');
  if (user.role !== 'refused') fail(403, 'O cadastro de O.S. recusadas exige o perfil Cadastro de recusadas.');

  const body = await bodyOf(request);
  const requiredText = (key, label, limit) => {
    const value = typeof body[key] === 'string' ? body[key].trim() : '';
    if (!value || value.length > limit) fail(400, `Informe ${label} com até ${limit} caracteres.`);
    return value;
  };
  const os = requiredText('os', 'o número da O.S.', 200).toUpperCase();
  const modelo = requiredText('modelo', 'o modelo da impressora', 200);
  const serie = requiredText('serie', 'o número de série', 200);
  if (!Array.isArray(body.situations) || !body.situations.length || body.situations.length > REFUSAL_SITUATIONS.length ||
      body.situations.some(situation => !REFUSAL_SITUATIONS.includes(situation))) {
    fail(400, 'Marque pelo menos uma situação de recusa válida.');
  }
  const situations = REFUSAL_SITUATIONS.filter(situation => body.situations.includes(situation));
  const motivo = situations.includes('Outro') && typeof body.motivo === 'string' ? body.motivo.trim() : '';
  if (motivo.length > 1000) fail(400, 'Informe o motivo da recusa com até 1000 caracteres.');
  const id = crypto.randomUUID();
  await backupBeforeChange(env);
  const createdAt = now();
  const result = await db.prepare(`INSERT INTO refused_orders (id, user_id, os, modelo, serie, motivo, situations, created_at)
    SELECT ?, id, ?, ?, ?, ?, ?, ? FROM users WHERE id = ? AND role = 'refused' AND active = 1
    ON CONFLICT(user_id, os) DO NOTHING`).bind(id, os, modelo, serie, motivo, JSON.stringify(situations), createdAt, user.id).run();
  if (result.meta.changes !== 1) {
    const activeUser = await db.prepare("SELECT id FROM users WHERE id = ? AND role = 'refused' AND active = 1").bind(user.id).first();
    if (!activeUser) fail(403, 'Seu perfil não tem mais permissão para cadastrar O.S. recusadas.');
    fail(409, 'Esta O.S. já foi cadastrada como recusada nesta conta.');
  }
  return json({ ok: true, id, backup: await backupAfterChange(env) }, 201);
}

async function deleteRefusedOrder(env, user, id) {
  const permissionError = 'A exclusão de O.S. recusadas é exclusiva do perfil Cadastro de recusadas.';
  if (user.role !== 'refused') fail(403, permissionError);
  const { DB: db } = env;
  const notFound = 'O.S. recusada não encontrada na sua conta.';
  if (!await db.prepare('SELECT id FROM refused_orders WHERE id = ? AND user_id = ?').bind(id, user.id).first()) {
    fail(404, notFound);
  }

  await backupBeforeChange(env);
  const activeAccount = "SELECT id FROM users WHERE id = ? AND role = 'refused' AND active = 1";
  const result = await db.prepare(`DELETE FROM refused_orders WHERE id = ? AND user_id = ? AND EXISTS (${activeAccount})`).bind(id, user.id, user.id).run();
  if (result.meta.changes !== 1) {
    if (!await db.prepare(activeAccount).bind(user.id).first()) fail(403, permissionError);
    fail(404, notFound);
  }
  return json({ ok: true, backup: await backupAfterChange(env) });
}

function normalizeData(input, name) {
  if (!Array.isArray(input.records) || !Array.isArray(input.archivedRecords)) fail(400, 'Registros e arquivo devem ser listas.');
  const clean = list => list.map(r => {
    if (!r || typeof r !== 'object' || !['orcamento', 'aprovada', 'garantia', 'remoto'].includes(r.status || 'orcamento')) fail(400, 'O.S com tipo inválido.');
    const result = {};
    for (const key of ['os', 'modelo', 'serie', 'data', 'dataEntrada', 'status', 'taxa']) {
      const value = String(r[key] || '');
      if (value.length > 200) fail(400, 'Campo da O.S excede 200 caracteres.');
      result[key] = value;
    }
    result.status ||= 'orcamento';
    result.valor = Number(r.valor) || 0;
    if (!Number.isFinite(result.valor) || result.valor < 0) fail(400, 'Valor inválido.');
    return result;
  });
  const records = clean(input.records), archived = clean(input.archivedRecords);
  const map = new Map();
  for (const r of [...archived, ...records]) map.set(productionOSKey(normalizeOSNumber(r.os), r.status), r);
  const archivedRecords = [...map.values()].sort((a, b) => a.data.localeCompare(b.data));
  const monthly = new Map();
  const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  for (const r of archivedRecords) {
    if (!productionDatePattern.test(r.data)) continue;
    const key = r.data.slice(0, 7), year = Number(key.slice(0, 4)), month = Number(key.slice(5));
    if (!monthly.has(key)) monthly.set(key, { key, year, month, label: `${months[month - 1]}/${year}`, orcamento: 0, aprovada: 0, garantia: 0, remoto: 0, total: 0, modelos: Object.create(null), taxaTotal: 0, aprovadaTotal: 0, isentos: 0, comTaxa: 0 });
    const m = monthly.get(key); m[r.status]++; m.total++;
    if (r.modelo) m.modelos[r.modelo] = (m.modelos[r.modelo] || 0) + 1;
    if (r.status === 'aprovada') m.aprovadaTotal += r.valor;
    if (r.status === 'orcamento') {
      if (r.taxa === 'taxa' || r.taxa === 'outros') { m.comTaxa++; m.taxaTotal += r.taxa === 'taxa' ? 100 : r.valor; }
      else m.isentos++;
    }
  }
  return { records, archivedRecords, monthlyReports: [...monthly.values()].sort((a, b) => a.key.localeCompare(b.key)), tecnico: name, updatedAt: now() };
}

async function readMonthlyBudgets(db) {
  const { results } = await db.prepare(`SELECT d.payload FROM user_data d
    JOIN users u ON u.id = d.user_id WHERE u.role = 'user'`).all();
  const budgetMonths = new Map();
  const approvedOrders = new Set();
  for (const row of results) {
    // The archived snapshot also contains the current records.
    const { archivedRecords } = JSON.parse(row.payload);
    for (const record of archivedRecords) {
      const os = normalizeOSNumber(record.os);
      if (!os) continue;
      if (record.status === 'aprovada') {
        approvedOrders.add(os);
      } else if ((record.status || 'orcamento') === 'orcamento' && productionDatePattern.test(record.data)) {
        const month = record.data.slice(0, 7);
        const previous = budgetMonths.get(os);
        if (!previous || month < previous) budgetMonths.set(os, month);
      }
    }
  }

  const monthly = new Map();
  for (const [os, month] of budgetMonths) {
    if (!monthly.has(month)) monthly.set(month, { month, budgets: 0, approved: 0 });
    const counts = monthly.get(month);
    counts.budgets++;
    if (approvedOrders.has(os)) counts.approved++;
  }
  return [...monthly.values()].sort((a, b) => b.month.localeCompare(a.month));
}

async function readOtherProduction(db, userId) {
  const { results } = await db.prepare(`SELECT d.user_id, d.payload, d.revision, u.name
    FROM user_data d JOIN users u ON u.id = d.user_id WHERE d.user_id <> ? ORDER BY u.name, u.id`).bind(userId).all();
  return results;
}

function findOtherOrders(rows, isMatch) {
  const matches = [];
  for (const row of rows) {
    const data = JSON.parse(row.payload);
    const seen = new Set();
    for (const [source, orders] of [['active', data.records], ['archived', data.archivedRecords]]) {
      for (const record of orders || []) {
        const os = normalizeOSNumber(record.os);
        const status = record.status || 'orcamento';
        const key = productionOSKey(os, status);
        if (!os || !isMatch(os, key) || seen.has(key)) continue;
        seen.add(key);
        matches.push({ os, status, source, tecnico: row.name, data: record.data, dataEntrada: record.dataEntrada, modelo: record.modelo });
      }
    }
  }
  return matches;
}

async function saveProduction(request, env, user) {
  const db = env.DB;
  const body = await bodyOf(request);
  if (!Number.isSafeInteger(body.revision) || body.revision < 0) fail(400, 'Versão dos dados inválida.');
  const ownData = db.prepare('SELECT payload, revision FROM user_data WHERE user_id = ?').bind(user.id);
  const stale = 'A produção foi alterada em outra aba ou dispositivo. Recarregue a página antes de continuar.';
  const current = await ownData.first();
  if (current?.revision !== body.revision) fail(409, stale);
  const previous = JSON.parse(current.payload);
  const keyFor = record => productionOSKey(normalizeOSNumber(record.os), record.status);
  const previousKeys = new Set([...(previous.records || []), ...(previous.archivedRecords || [])].map(keyFor));
  const data = normalizeData(body, user.name);
  const addedKeys = new Set(data.archivedRecords.filter(record => normalizeOSNumber(record.os)).map(keyFor)
    .filter(key => !previousKeys.has(key)));

  const update = `UPDATE user_data SET payload = ?, revision = revision + 1, updated_at = ? WHERE user_id = ? AND revision = ?
    AND EXISTS (SELECT 1 FROM users WHERE id = user_data.user_id AND role = 'user' AND active = 1)`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const peers = addedKeys.size ? await readOtherProduction(db, user.id) : null;
    const matches = peers ? findOtherOrders(peers, (_os, key) => addedKeys.has(key)) : [];
    if (matches.length) return json({ error: 'Esta O.S. já foi cadastrada por outro técnico com o mesmo tipo.', code: 'duplicate_os', matches }, 422);
    if (attempt === 0) await backupBeforeChange(env);

    // The same atomic update verifies the revisions whose O.S. were checked above.
    const write = peers ? db.prepare(`${update} AND NOT EXISTS (
      SELECT 1 FROM user_data d LEFT JOIN json_each(?) checked ON json_extract(checked.value, '$[0]') = d.user_id
      WHERE d.user_id <> ? AND (checked.value IS NULL OR d.revision <> json_extract(checked.value, '$[1]'))
    )`).bind(JSON.stringify(data), now(), user.id, body.revision, JSON.stringify(peers.map(row => [row.user_id, row.revision])), user.id)
      : db.prepare(update).bind(JSON.stringify(data), now(), user.id, body.revision);
    if ((await write.run()).meta.changes === 1) {
      return json({ ok: true, revision: body.revision + 1, backup: await backupAfterChange(env) });
    }
    const activeUser = await db.prepare("SELECT id FROM users WHERE id = ? AND role = 'user' AND active = 1").bind(user.id).first();
    if (!activeUser) fail(403, 'Seu perfil não tem mais permissão para cadastrar O.S. de produção.');
    if (!peers || (await ownData.first())?.revision !== body.revision) fail(409, stale);
  }
  fail(503, 'A produção da equipe está sendo atualizada. Tente salvar novamente.');
}
async function getSession(request, db) {
  const token = request.headers.get('Cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  const tabToken = request.headers.get('X-Production-Session');
  if (!token || !tabToken || !/^[a-f0-9]{64}$/.test(token) || !/^[a-f0-9]{64}$/.test(tabToken)) return null;
  return db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1').bind(await digest(token + ':' + tabToken), Date.now()).first();
}
function cookie(request, token) {
  return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/${token ? '' : '; Max-Age=0'}${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`;
}
async function startSession(request, db, user, status = 200, backup = null) {
  const token = random(), sessionToken = random();
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(Date.now()),
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await digest(token + ':' + sessionToken), user.id, Date.now() + SESSION_SECONDS * 1000)
  ]);
  return json({ user: publicUser(user), sessionToken, ...(backup ? { backup } : {}) }, status, { 'Set-Cookie': cookie(request, token) });
}
async function throttle(db, key, limit) {
  const time = Date.now();
  await db.prepare('INSERT INTO login_attempts (key, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = CASE WHEN reset_at < ? THEN 1 ELSE count + 1 END, reset_at = CASE WHEN reset_at < ? THEN excluded.reset_at ELSE reset_at END').bind(key, time + 15 * 60000, time, time).run();
  const row = await db.prepare('SELECT count FROM login_attempts WHERE key = ?').bind(key).first();
  if (row.count > limit) fail(429, 'Muitas tentativas. Aguarde 15 minutos e tente novamente.');
}
async function setupAccess(body, env) {
  if (!env.BOOTSTRAP_TOKEN || !equal(String(body.token || ''), env.BOOTSTRAP_TOKEN)) fail(403, 'Link de configuração inválido.');
  if (await env.DB.prepare('SELECT id FROM users LIMIT 1').first()) fail(409, 'Administrador inicial já cadastrado. Faça login.');
}
export async function handleApi(request, env) {
  try {
    const { pathname, searchParams } = new URL(request.url), db = env.DB;
    if (!db) fail(503, 'Banco de dados não configurado.');
    if (!['GET', 'HEAD'].includes(request.method)) {
      const origin = request.headers.get('Origin');
      if (origin !== new URL(request.url).origin) fail(403, 'Origem da solicitação inválida.');
    }
    if (pathname === '/api/backup-job/instructions' && request.method === 'GET') return json(backupJobInstructions());
    if (pathname === '/api/backup-job' && request.method === 'POST') return await handleBackupJob(request, env);
    if (pathname === '/api/health' && request.method === 'GET') { await db.prepare('SELECT id FROM users LIMIT 1').first(); return json({ ok: true }); }
    if (pathname === '/api/auth/status' && request.method === 'GET') {
      const configured = !!await db.prepare('SELECT id FROM users LIMIT 1').first();
      const user = await getSession(request, db);
      return json({ configured, user: user ? publicUser(user) : null });
    }
    if (pathname === '/api/auth/setup/import' && request.method === 'POST') {
      await throttle(db, 'setup:' + (request.headers.get('CF-Connecting-IP') || 'local'), 10);
      const body = await bodyOf(request); await setupAccess(body, env);
      const data = normalizeData(body.data, String(body.data.tecnico || 'Produção anterior'));
      await db.prepare('INSERT INTO initial_import (id, payload) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload').bind(JSON.stringify(data)).run();
      return json({ ok: true, imported: data.archivedRecords.length });
    }
    if (pathname === '/api/auth/setup' && request.method === 'POST') {
      await throttle(db, 'setup:' + (request.headers.get('CF-Connecting-IP') || 'local'), 10);
      const body = await bodyOf(request); await setupAccess(body, env);
      const c = credentials(body), id = crypto.randomUUID(), date = now();
      const legacy = await db.prepare('SELECT payload FROM initial_import WHERE id = 1').first();
      const data = legacy ? normalizeData(JSON.parse(legacy.payload), c.name) : emptyData(c.name);
      const user = { id, username: c.username, name: c.name, role: 'admin', active: 1 };
      // A constant ID serializes concurrent setup attempts without a request-time schema change.
      user.id = 'initial-administrator';
      await backupBeforeChange(env);
      try {
        await db.batch([
          db.prepare('INSERT INTO users (id, username, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(user.id, c.username, c.name, await passwordHash(c.password), 'admin', date),
          db.prepare('INSERT INTO user_data (user_id, payload, updated_at) VALUES (?, ?, ?)').bind(user.id, JSON.stringify(data), date),
          db.prepare('DELETE FROM initial_import WHERE id = 1')
        ]);
      } catch (error) { if (/UNIQUE|PRIMARY KEY/i.test(error.message)) fail(409, 'Administrador inicial já cadastrado.'); throw error; }
      return startSession(request, db, user, 201, await backupAfterChange(env));
    }
    if (pathname === '/api/auth/login' && request.method === 'POST') {
      const body = await bodyOf(request), username = String(body.username || '').trim().toLowerCase(), password = String(body.password || '');
      if (username.length > 80 || password.length > 200) fail(400, 'Credenciais inválidas.');
      const ip = request.headers.get('CF-Connecting-IP') || 'local';
      await throttle(db, 'ip:' + ip, 60); await throttle(db, 'login:' + username, 10);
      const user = await db.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
      const stored = user?.password_hash || `pbkdf2-sha256$100000$${'0'.repeat(64)}$${'0'.repeat(64)}`;
      const calculated = await passwordHash(password, stored.split('$')[2]);
      if (!user || !user.active || !equal(calculated, stored)) fail(401, 'Login ou senha incorretos.');
      await db.prepare('DELETE FROM login_attempts WHERE key = ?').bind('login:' + username).run();
      return startSession(request, db, user, 200, await backupAfterChange(env));
    }
    const user = await getSession(request, db);
    if (!user) fail(401, 'Entre na sua conta para continuar.');
    if (pathname === '/api/backups' || pathname.startsWith('/api/backups/') || pathname.startsWith('/api/backup-files/')) {
      if (user.role !== 'admin') fail(403, 'Acesso permitido apenas a administradores.');
      if (pathname === '/api/backups' && request.method === 'GET') return json(await listBackups(env));
      if (pathname === '/api/backups' && request.method === 'POST') return json({ ok: true, copy: await createBackup(env, 'manual'), backup: { ok: true } }, 201);
      const folderMatch = pathname.match(/^\/api\/backups\/([^/]+)\/files$/);
      if (folderMatch && request.method === 'GET') return json(await listBackupFiles(env, decodeURIComponent(folderMatch[1])));
      if (pathname.startsWith('/api/backup-files/') && request.method === 'GET') return await downloadBackupFile(env, decodeURIComponent(pathname.slice('/api/backup-files/'.length)));
      if (pathname.startsWith('/api/backups/') && request.method === 'GET') return await downloadBackup(env, decodeURIComponent(pathname.slice('/api/backups/'.length)));
    }
    if (pathname === '/api/auth/me' && request.method === 'GET') return json({ user: publicUser(user) });
    if (pathname === '/api/auth/logout' && request.method === 'POST') {
      const token = request.headers.get('Cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
      if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await digest(token + ':' + request.headers.get('X-Production-Session'))).run();
      return json({ ok: true }, 200, { 'Set-Cookie': cookie(request, '') });
    }
    if (pathname === '/api/auth/password' && request.method === 'POST') {
      const body = await bodyOf(request);
      await throttle(db, 'password:' + user.id, 10);
      if (!equal(await passwordHash(String(body.currentPassword || ''), user.password_hash.split('$')[2]), user.password_hash)) fail(400, 'Senha atual incorreta.');
      const c = credentials({ ...user, password: body.password });
      await backupBeforeChange(env);
      await db.batch([
        db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await passwordHash(c.password), user.id),
        db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id)
      ]);
      return startSession(request, db, user, 200, await backupAfterChange(env));
    }
    if (pathname === '/api/os-lookup' && request.method === 'GET') {
      if (user.role !== 'user') fail(403, 'A consulta de cadastro é exclusiva dos técnicos de produção.');
      const os = normalizeOSNumber(searchParams.get('os'));
      if (!os || os.length > 200) fail(400, 'Informe um número de O.S. válido.');
      const rows = await readOtherProduction(db, user.id);
      return json({ matches: findOtherOrders(rows, number => number === os) });
    }
    if (pathname === '/api/refused-orders') return await handleRefusedOrders(request, env, user);
    const refusedOrderRoute = pathname.match(/^\/api\/refused-orders\/([a-f0-9-]{36})$/i);
    if (refusedOrderRoute && request.method === 'DELETE') return await deleteRefusedOrder(env, user, refusedOrderRoute[1]);
    if (pathname === '/api/data') {
      if (user.role === 'refused') fail(403, 'Este perfil tem acesso ao cadastro e ao relatório de O.S. recusadas.');
      const target = searchParams.get('userId') || user.id;
      if (target !== user.id && user.role !== 'admin') fail(403, 'Você só pode acessar a sua produção.');
      if (target === 'all' && request.method === 'GET' && user.role === 'admin') {
        const rows = await db.prepare('SELECT d.payload, u.name, u.id FROM user_data d JOIN users u ON u.id = d.user_id ORDER BY u.name').all();
        const combined = { records: [], archivedRecords: [], monthlyReports: [], tecnico: 'Todos os técnicos', owner: { id: 'all', name: 'Todos os técnicos' }, revision: 0 };
        const monthly = new Map();
        for (const row of rows.results) {
          const data = JSON.parse(row.payload);
          const tag = r => ({ ...r, os: `${row.name} [${row.id.slice(0, 8)}] · ${r.os}` });
          combined.records.push(...data.records.map(tag));
          combined.archivedRecords.push(...data.archivedRecords.map(tag));
          for (const report of data.monthlyReports || []) {
            if (!monthly.has(report.key)) monthly.set(report.key, { ...report, modelos: Object.create(null), orcamento: 0, aprovada: 0, garantia: 0, remoto: 0, total: 0, taxaTotal: 0, aprovadaTotal: 0, isentos: 0, comTaxa: 0 });
            const m = monthly.get(report.key);
            for (const field of ['orcamento', 'aprovada', 'garantia', 'remoto', 'total', 'taxaTotal', 'aprovadaTotal', 'isentos', 'comTaxa']) m[field] += Number(report[field] || 0);
            for (const [model, count] of Object.entries(report.modelos || {})) m.modelos[model] = (m.modelos[model] || 0) + Number(count);
          }
        }
        combined.monthlyReports = [...monthly.values()].sort((a, b) => a.key.localeCompare(b.key));
        return json(combined);
      }
      const owner = await db.prepare('SELECT id, name FROM users WHERE id = ?').bind(target).first();
      if (!owner) fail(404, 'Técnico não encontrado.');
      if (request.method === 'GET') {
        const row = await db.prepare('SELECT payload, revision FROM user_data WHERE user_id = ?').bind(target).first();
        return json({ ...(row ? JSON.parse(row.payload) : emptyData(owner.name)), revision: row?.revision || 0, owner: { id: target, name: owner.name } });
      }
      if (request.method === 'POST') {
        if (user.role === 'admin') fail(403, 'Administradores podem consultar a produção. O cadastro e a edição de O.S são exclusivos dos técnicos de produção.');
        if (target !== user.id) fail(403, 'A produção de outros técnicos está disponível apenas para consulta.');
        return await saveProduction(request, env, user);
      }
    }
    if (pathname === '/api/users' || pathname.startsWith('/api/users/')) {
      if (user.role !== 'admin') fail(403, 'Acesso permitido apenas a administradores.');
      if (pathname === '/api/users' && request.method === 'GET') {
        const rows = await db.prepare(`SELECT u.id, u.username, u.name, u.role, u.active,
          COALESCE(json_array_length(d.payload, '$.archivedRecords'), 0) AS total,
          (SELECT COUNT(*) FROM refused_orders r WHERE r.user_id = u.id) AS refusedTotal,
          ROUND(COALESCE((SELECT SUM(COALESCE(json_extract(m.value, '$.taxaTotal'), 0) + COALESCE(json_extract(m.value, '$.aprovadaTotal'), 0))
            FROM json_each(d.payload, '$.monthlyReports') m), 0), 2) AS totalValue
          FROM users u LEFT JOIN user_data d ON d.user_id = u.id ORDER BY u.name`).all();
        const users = rows.results.map(u => ({ ...publicUser(u), total: u.total, totalValue: u.totalValue, refusedTotal: u.refusedTotal }));
        if (searchParams.get('monthlyBudgets') === '1') {
          const monthlyRows = await db.prepare(`SELECT user_id, json_extract(payload, '$.monthlyReports') AS reports FROM user_data`).all();
          const reportsByUser = new Map(monthlyRows.results.map(row => [row.user_id, JSON.parse(row.reports || '[]')]));
          // Use the same deduplicated archive as the monthly reports, including historical data.
          const daily = await db.prepare(`WITH entries AS (
            SELECT d.user_id, json_extract(r.value, '$.data') AS day,
              json_extract(r.value, '$.status') AS status, json_extract(r.value, '$.taxa') AS fee,
              json_extract(r.value, '$.valor') AS amount
            FROM user_data d, json_each(d.payload, '$.archivedRecords') r
          )
          SELECT user_id, day,
            COUNT(*) AS total, SUM(CASE WHEN status = 'aprovada' THEN amount ELSE 0 END) AS aprovadaTotal,
            SUM(CASE WHEN status = 'orcamento' AND fee = 'taxa' THEN 100
                     WHEN status = 'orcamento' AND fee = 'outros' THEN amount ELSE 0 END) AS taxaTotal
          FROM entries WHERE strftime('%w', day) BETWEEN '1' AND '5' GROUP BY user_id, day`).all();
          const byUser = new Map();
          for (const { user_id, day, ...values } of daily.results) {
            if (!byUser.has(user_id)) byUser.set(user_id, new Map());
            byUser.get(user_id).set(day, values);
          }
          for (const account of users) {
            account.monthlyReports = reportsByUser.get(account.id) || [];
            for (const report of account.monthlyReports) {
              report.weeks = productionWeeks(report.key, byUser.get(account.id));
            }
          }
          return json({ users, monthlyBudgets: await readMonthlyBudgets(db) });
        }
        return json({ users });
      }
      if (pathname === '/api/users' && request.method === 'POST') {
        const body = await bodyOf(request), c = credentials(body), role = body.role;
        if (!USER_ROLES.includes(role)) fail(400, 'Perfil inválido.');
        const id = crypto.randomUUID(), date = now();
        await backupBeforeChange(env);
        try {
          await db.batch([
            db.prepare('INSERT INTO users (id, username, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, c.username, c.name, await passwordHash(c.password), role, date),
            db.prepare('INSERT INTO user_data (user_id, payload, updated_at) VALUES (?, ?, ?)').bind(id, JSON.stringify(emptyData(c.name)), date)
          ]);
        } catch (error) { if (/UNIQUE/i.test(error.message)) fail(409, 'Esse login já está cadastrado.'); throw error; }
        return json({ user: publicUser({ id, ...c, role, active: 1 }), backup: await backupAfterChange(env) }, 201);
      }
      if (pathname.startsWith('/api/users/') && request.method === 'PATCH') {
        const id = decodeURIComponent(pathname.slice('/api/users/'.length)), body = await bodyOf(request);
        const target = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
        if (!target) fail(404, 'Usuário não encontrado.');
        // Administrators cannot remove their own administrative access.
        if (id === user.id && (body.active === false || (body.role && body.role !== 'admin'))) fail(400, 'Você não pode desativar ou retirar o perfil de administrador da própria conta.');
        const role = body.role ?? target.role, active = body.active === undefined ? target.active : Number(body.active === true);
        if (!USER_ROLES.includes(role)) fail(400, 'Perfil inválido.');
        const username = body.username === undefined ? target.username : String(body.username).trim().toLowerCase();
        if (body.username !== undefined && !/^[a-z0-9._@-]{3,80}$/.test(username)) fail(400, 'Login deve ter de 3 a 80 caracteres: letras, números, ponto, @, hífen ou sublinhado.');
        if (username !== target.username && await db.prepare('SELECT id FROM users WHERE username = ?').bind(username).first()) fail(409, 'Esse login já está cadastrado.');
        const name = body.name === undefined ? target.name : String(body.name).trim();
        if (!name || name.length > 100) fail(400, 'Informe um nome de até 100 caracteres.');
        const hash = body.password === undefined ? target.password_hash : await passwordHash(credentials({ ...target, password: body.password }).password);
        await backupBeforeChange(env);
        const statements = [db.prepare('UPDATE users SET username = ?, role = ?, active = ?, password_hash = ?, name = ? WHERE id = ?').bind(username, role, active, hash, name, id)];
        if (name !== target.name) statements.push(db.prepare("UPDATE user_data SET payload = json_set(payload, '$.tecnico', ?), revision = revision + 1, updated_at = ? WHERE user_id = ?").bind(name, now(), id));
        if (body.password !== undefined || role !== target.role || active !== target.active) statements.push(db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id));
        try { await db.batch(statements); } catch (error) { if (/UNIQUE/i.test(error.message)) fail(409, 'Esse login já está cadastrado.'); throw error; }
        return json({ ok: true, backup: await backupAfterChange(env) });
      }
      if (pathname.startsWith('/api/users/') && request.method === 'DELETE') {
        const id = decodeURIComponent(pathname.slice('/api/users/'.length));
        const target = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
        if (!target) fail(404, 'Usuário não encontrado.');
        if (id === user.id) fail(400, 'Você não pode excluir a própria conta de administrador.');
        if (target.role === 'admin') {
          const remaining = await db.prepare("SELECT COUNT(*) AS total FROM users WHERE role = 'admin' AND active = 1 AND id <> ?").bind(id).first();
          if (!remaining.total) fail(400, 'Mantenha pelo menos um administrador ativo.');
        }
        await backupBeforeChange(env);
        await db.batch([
          db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
          db.prepare('DELETE FROM refused_orders WHERE user_id = ?').bind(id),
          db.prepare('DELETE FROM user_data WHERE user_id = ?').bind(id),
          db.prepare('DELETE FROM users WHERE id = ?').bind(id)
        ]);
        return json({ ok: true, backup: await backupAfterChange(env) });
      }
    }
    if (pathname === '/api/backup-pdf') fail(410, 'Na nuvem, use Salvar PDF para baixar uma cópia. A produção é salva no banco de dados.');
    fail(404, 'Recurso não encontrado.');
  } catch (error) {
    if (!error.status) console.error('API failure:', error.message);
    return json({ error: error.status ? error.message : 'Não foi possível concluir a operação. Tente novamente.' }, error.status || 500);
  }
}
