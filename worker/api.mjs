const COOKIE = 'producao_session';
const SESSION_SECONDS = 60 * 60 * 12;
const MAX_BODY = 1500000;
const enc = new TextEncoder();
const now = () => new Date().toISOString();
const emptyData = name => ({ records: [], archivedRecords: [], monthlyReports: [], tecnico: name });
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
  for (const r of [...archived, ...records]) map.set(`${r.os.trim().toUpperCase()}|${r.status}`, r);
  const archivedRecords = [...map.values()].sort((a, b) => a.data.localeCompare(b.data));
  const monthly = new Map();
  const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  for (const r of archivedRecords) {
    if (!/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(r.data)) continue;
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
async function getSession(request, db) {
  const token = request.headers.get('Cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  const tabToken = request.headers.get('X-Production-Session');
  if (!token || !tabToken || !/^[a-f0-9]{64}$/.test(token) || !/^[a-f0-9]{64}$/.test(tabToken)) return null;
  return db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1').bind(await digest(token + ':' + tabToken), Date.now()).first();
}
function cookie(request, token) {
  return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/${token ? '' : '; Max-Age=0'}${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`;
}
async function startSession(request, db, user, status = 200) {
  const token = random(), sessionToken = random();
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(Date.now()),
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await digest(token + ':' + sessionToken), user.id, Date.now() + SESSION_SECONDS * 1000)
  ]);
  return json({ user: publicUser(user), sessionToken }, status, { 'Set-Cookie': cookie(request, token) });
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
    // Temporary, owner-authorized maintenance operation; removed after the confirmed reset.
    if (pathname === '/api/maintenance/production-reset' && request.method === 'POST') {
      if (!env.PRODUCTION_CLEANUP_TOKEN || !(Number(env.PRODUCTION_CLEANUP_EXPIRES_AT) > Date.now())) fail(404, 'Recurso não encontrado.');
      const body = await bodyOf(request);
      if (!equal(String(body.token || ''), env.PRODUCTION_CLEANUP_TOKEN)) fail(403, 'Operação não autorizada.');
      if (body.cutoff !== '2026-11-10') fail(400, 'Data fora do alcance autorizado.');
      const { results: rows } = await db.prepare('SELECT user_id, payload, revision, updated_at FROM user_data ORDER BY user_id').all();
      const snapshotHash = await digest(JSON.stringify(rows));
      let before = 0, after = 0;
      const remaining = rows.map(row => {
        const data = JSON.parse(row.payload);
        const normalized = normalizeData(data, data.tecnico);
        const keep = record => String(record.data || '').slice(0, 10) > body.cutoff;
        const next = normalizeData({ records: data.records.filter(keep), archivedRecords: data.archivedRecords.filter(keep) }, data.tecnico);
        before += normalized.archivedRecords.length;
        after += next.archivedRecords.length;
        return { ...row, next: JSON.stringify(next) };
      });
      const usersFingerprint = await digest(JSON.stringify((await db.prepare('SELECT * FROM users ORDER BY id').all()).results));
      const summary = { cutoff: body.cutoff, accounts: rows.length, before, deleted: before - after, remaining: after, snapshotHash, usersFingerprint };
      if (body.action === 'preview') return json({ ...summary, rows });
      if (body.action !== 'execute' || body.confirm !== 'APAGAR TODAS AS O.S') fail(400, 'Confirmação inválida.');
      if (body.snapshotHash !== snapshotHash) fail(409, 'Os dados mudaram após a cópia de segurança.');
      if (!rows.length) return json({ ...summary, ok: true });
      const cases = remaining.map(() => 'WHEN ? THEN ?').join(' ');
      const matches = rows.map(() => '(user_id = ? AND revision = ?)').join(' OR ');
      const args = remaining.flatMap(row => [row.user_id, row.next]);
      args.push(now(), rows.length, ...rows.flatMap(row => [row.user_id, row.revision]), rows.length);
      const update = db.prepare(`UPDATE user_data SET payload = CASE user_id ${cases} ELSE payload END, revision = revision + 1, updated_at = ? WHERE (SELECT COUNT(*) FROM user_data) = ? AND (SELECT COUNT(*) FROM user_data WHERE ${matches}) = ?`).bind(...args);
      const result = await db.batch([update, db.prepare('DELETE FROM sessions')]);
      if (result[0].meta.changes !== rows.length) fail(409, 'Os dados mudaram durante a operação. Nenhuma produção foi apagada.');
      return json({ ...summary, ok: true });
    }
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
      try {
        await db.batch([
          db.prepare('INSERT INTO users (id, username, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(user.id, c.username, c.name, await passwordHash(c.password), 'admin', date),
          db.prepare('INSERT INTO user_data (user_id, payload, updated_at) VALUES (?, ?, ?)').bind(user.id, JSON.stringify(data), date),
          db.prepare('DELETE FROM initial_import WHERE id = 1')
        ]);
      } catch (error) { if (/UNIQUE|PRIMARY KEY/i.test(error.message)) fail(409, 'Administrador inicial já cadastrado.'); throw error; }
      return startSession(request, db, user, 201);
    }
    if (pathname === '/api/auth/login' && request.method === 'POST') {
      const body = await bodyOf(request), username = String(body.username || '').trim().toLowerCase(), password = String(body.password || '');
      if (username.length > 80 || password.length > 200) fail(400, 'Credenciais inválidas.');
      const ip = request.headers.get('CF-Connecting-IP') || 'local';
      await throttle(db, 'ip:' + ip, 60); await throttle(db, 'login:' + username, 10);
      const user = await db.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
      const stored = user?.password_hash || `pbkdf2-sha256$100000$${'0'.repeat(64)}$${'0'.repeat(64)}`;
      const calculated = await passwordHash(password, stored.split('$')[2]);
      if (!user || !user.active || !equal(calculated, stored)) fail(401, 'Usuário ou senha incorretos.');
      await db.prepare('DELETE FROM login_attempts WHERE key = ?').bind('login:' + username).run();
      return startSession(request, db, user);
    }
    const user = await getSession(request, db);
    if (!user) fail(401, 'Entre na sua conta para continuar.');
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
      await db.batch([
        db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await passwordHash(c.password), user.id),
        db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id)
      ]);
      return startSession(request, db, user);
    }
    if (pathname === '/api/data') {
      const target = searchParams.get('userId') || user.id;
      if (target !== user.id && user.role !== 'admin') fail(403, 'Você só pode acessar a sua produção.');
      if (target === 'all' && request.method === 'GET' && user.role === 'admin') {
        const rows = await db.prepare('SELECT d.payload, u.name, u.id FROM user_data d JOIN users u ON u.id = d.user_id ORDER BY u.name').all();
        const combined = { records: [], archivedRecords: [], monthlyReports: [], tecnico: 'Todos os usuários', owner: { id: 'all', name: 'Todos os usuários' }, revision: 0 };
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
      if (!owner) fail(404, 'Usuário não encontrado.');
      if (request.method === 'GET') {
        const row = await db.prepare('SELECT payload, revision FROM user_data WHERE user_id = ?').bind(target).first();
        return json({ ...(row ? JSON.parse(row.payload) : emptyData(owner.name)), revision: row?.revision || 0, owner: { id: target, name: owner.name } });
      }
      if (request.method === 'POST') {
        if (user.role === 'admin') fail(403, 'Administradores podem consultar a produção. O cadastro e a edição de O.S são exclusivos dos usuários de produção.');
        if (target !== user.id) fail(403, 'A produção de outros usuários está disponível apenas para consulta.');
        const body = await bodyOf(request);
        if (!Number.isSafeInteger(body.revision) || body.revision < 0) fail(400, 'Versão dos dados inválida.');
        const data = normalizeData(body, user.name);
        const result = await db.prepare('UPDATE user_data SET payload = ?, revision = revision + 1, updated_at = ? WHERE user_id = ? AND revision = ?').bind(JSON.stringify(data), now(), user.id, body.revision).run();
        if (result.meta.changes !== 1) fail(409, 'A produção foi alterada em outra aba ou dispositivo. Recarregue a página antes de continuar.');
        return json({ ok: true, revision: body.revision + 1 });
      }
    }
    if (pathname === '/api/users' || pathname.startsWith('/api/users/')) {
      if (user.role !== 'admin') fail(403, 'Acesso permitido apenas a administradores.');
      if (pathname === '/api/users' && request.method === 'GET') {
        const rows = await db.prepare("SELECT u.id, u.username, u.name, u.role, u.active, COALESCE(json_array_length(d.payload, '$.archivedRecords'), 0) AS total FROM users u LEFT JOIN user_data d ON d.user_id = u.id ORDER BY u.name").all();
        return json({ users: rows.results.map(u => ({ ...publicUser(u), total: u.total })) });
      }
      if (pathname === '/api/users' && request.method === 'POST') {
        const body = await bodyOf(request), c = credentials(body), role = body.role;
        if (!['admin', 'user'].includes(role)) fail(400, 'Perfil inválido.');
        const id = crypto.randomUUID(), date = now();
        try {
          await db.batch([
            db.prepare('INSERT INTO users (id, username, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, c.username, c.name, await passwordHash(c.password), role, date),
            db.prepare('INSERT INTO user_data (user_id, payload, updated_at) VALUES (?, ?, ?)').bind(id, JSON.stringify(emptyData(c.name)), date)
          ]);
        } catch (error) { if (/UNIQUE/i.test(error.message)) fail(409, 'Esse login já está cadastrado.'); throw error; }
        return json({ user: publicUser({ id, ...c, role, active: 1 }) }, 201);
      }
      if (pathname.startsWith('/api/users/') && request.method === 'PATCH') {
        const id = decodeURIComponent(pathname.slice('/api/users/'.length)), body = await bodyOf(request);
        const target = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
        if (!target) fail(404, 'Usuário não encontrado.');
        // Administrators cannot remove their own administrative access.
        if (id === user.id && (body.active === false || (body.role && body.role !== 'admin'))) fail(400, 'Você não pode desativar ou retirar o perfil de administrador da própria conta.');
        const role = body.role ?? target.role, active = body.active === undefined ? target.active : Number(body.active === true);
        if (!['admin', 'user'].includes(role)) fail(400, 'Perfil inválido.');
        const hash = body.password === undefined ? target.password_hash : await passwordHash(credentials({ ...target, password: body.password }).password);
        await db.batch([
          db.prepare('UPDATE users SET role = ?, active = ?, password_hash = ? WHERE id = ?').bind(role, active, hash, id),
          db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id)
        ]);
        return json({ ok: true });
      }
    }
    if (pathname === '/api/backup-pdf') fail(410, 'Na nuvem, use Salvar PDF para baixar uma cópia. A produção é salva no banco de dados.');
    fail(404, 'Recurso não encontrado.');
  } catch (error) {
    if (!error.status) console.error('API failure:', error.message);
    return json({ error: error.status ? error.message : 'Não foi possível concluir a operação. Tente novamente.' }, error.status || 500);
  }
}
