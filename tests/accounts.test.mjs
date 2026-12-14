import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.mjs';
import { localDatabase } from '../scripts/sqlite.mjs';
import { createHandler } from '../worker/router.mjs';
import { App } from '../public/app.js';
const password = 'teste123';
function fixture() {
  const env = { DB: localDatabase(), BOOTSTRAP_TOKEN: crypto.randomUUID() };
  const tabSessions = new Map();
  const request = async (path, body, cookie = '', method = body === undefined ? 'GET' : 'POST', origin = 'https://production.test', tabToken = tabSessions.get(cookie)) => {
    const res = await handleApi(new Request('https://production.test' + path, { method, headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie, ...(tabToken ? { 'X-Production-Session': tabToken } : {}), 'CF-Connecting-IP': '127.0.0.1' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env);
    const data = await res.json(), newCookie = res.headers.get('Set-Cookie')?.split(';')[0];
    if (data.sessionToken) tabSessions.set(newCookie, data.sessionToken);
    return { status: res.status, data, cookie: newCookie, rawCookie: res.headers.get('Set-Cookie') };
  };
  const setup = async () => { const result = await request('/api/auth/setup', { token: env.BOOTSTRAP_TOKEN, name: 'Flávio', username: 'flavio', password }); assert.equal(result.status, 201); return result; };
  return { env, request, setup };
}

test('the refusal migration preserves accounts, sessions and production revisions', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = ON');
    const migrate = name => {
      const sql = readFileSync(new URL(`../drizzle/${name}.sql`, import.meta.url), 'utf8');
      db.exec('BEGIN');
      for (const statement of sql.split('--> statement-breakpoint')) db.exec(statement);
      db.exec('COMMIT');
    };
    for (const name of ['0000_users', '0001_backups', '0002_backup_files']) migrate(name);
    db.exec(`INSERT INTO users VALUES ('existing', 'login', 'Técnico', 'hash', 'user', 1, '2026-11-12');
      INSERT INTO user_data VALUES ('existing', '{"records":[{"os":"123"}]}', 7, '2026-11-13');
      INSERT INTO sessions VALUES ('session', 'existing', 9999999999999);`);
    migrate('0003_refused_orders');
    assert.equal(db.prepare("SELECT password_hash FROM users WHERE id = 'existing'").get().password_hash, 'hash');
    assert.equal(db.prepare("SELECT user_id FROM sessions WHERE token_hash = 'session'").get().user_id, 'existing');
    const data = db.prepare("SELECT revision, payload FROM user_data WHERE user_id = 'existing'").get();
    assert.equal(data.revision, 7);
    assert.equal(JSON.parse(data.payload).records[0].os, '123');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.throws(() => db.exec("INSERT INTO sessions VALUES ('invalid', 'missing', 1)"), /FOREIGN KEY/);
  } finally { db.close(); }
});

test('refusal users can register and read only their refusals, and administrators see all', async t => {
  const f = fixture(), admin = await f.setup();
  t.after(() => f.env.DB.close());
  const route = '/api/refused-orders';
  const create = async (username, role) => {
    const created = await f.request('/api/users', { name: username, username, password, role }, admin.cookie);
    assert.equal(created.status, 201);
    assert.equal(created.data.user.role, role);
    return f.request('/api/auth/login', { username, password });
  };
  const first = await create('recepcao1', 'refused');
  const second = await create('recepcao2', 'refused');
  const technician = await create('tecnico', 'user');
  const { situations } = (await f.request(route + '?options=1', undefined, first.cookie)).data;
  const refusal = { os: '  0007-a  ', modelo: 'L3250', serie: 'ABC123', motivo: '  Reparo recusado  ', situations: [situations[0], 'Outro'] };

  assert.equal((await f.request(route)).status, 401);
  for (const denied of ['/api/data', '/api/data?userId=all', '/api/os-lookup?os=0007-a', '/api/users', '/api/users?monthlyBudgets=1', '/api/backups']) {
    assert.equal((await f.request(denied, undefined, first.cookie)).status, 403);
  }
  const production = { records: [{ os: '0007-A', modelo: 'L3250', status: 'orcamento', data: '2026-11-24' }], archivedRecords: [], revision: 0 };
  assert.equal((await f.request('/api/data', production, first.cookie)).status, 403);
  assert.equal((await f.request(route, undefined, technician.cookie)).status, 403);
  assert.equal((await f.request(route, refusal, technician.cookie)).status, 403);
  assert.equal((await f.request(route, refusal, admin.cookie)).status, 403);
  assert.equal((await f.request(route, { ...refusal, motivo: 'a'.repeat(1001) }, first.cookie)).status, 400);
  assert.equal((await f.request(route, { ...refusal, situations: [] }, first.cookie)).status, 400);
  assert.equal((await f.request(route, { ...refusal, situations: ['Inválida'] }, first.cookie)).status, 400);
  const concurrent = await Promise.all([1, 2].map(() => f.request(route, refusal, first.cookie)));
  assert.deepEqual(concurrent.map(result => result.status).sort(), [201, 409]);
  assert.equal((await f.request(route, { ...refusal, os: '8', situations: [situations[0]] }, second.cookie)).status, 201);
  assert.equal((await f.request(route, { ...refusal, os: '9', motivo: undefined, situations: ['Outro'] }, second.cookie)).status, 201);
  assert.equal((await f.request('/api/data', production, technician.cookie)).status, 200);

  const own = (await f.request(route + '?userId=all', undefined, first.cookie)).data.orders;
  assert.equal(own.length, 1);
  assert.equal(own[0].os, '0007-A');
  assert.equal(own[0].motivo, 'Reparo recusado');
  assert.deepEqual(own[0].situations, refusal.situations);
  const team = (await f.request(route, undefined, admin.cookie)).data.orders;
  assert.deepEqual(team.map(order => order.registeredBy).sort(), ['recepcao1', 'recepcao2', 'recepcao2']);
  assert.ok(team.filter(order => order.registeredBy === 'recepcao2').every(order => order.motivo === ''));
  const teamProduction = (await f.request('/api/data?userId=all', undefined, admin.cookie)).data;
  assert.equal(teamProduction.archivedRecords.length, 1);
  assert.equal(teamProduction.monthlyReports[0].total, 1);

  const account = first.data.user.id;
  assert.equal((await f.request('/api/users/' + account, { role: 'user' }, admin.cookie, 'PATCH')).status, 200);
  assert.equal((await f.request(route, undefined, first.cookie)).status, 401);
  assert.equal((await f.request(route, undefined, admin.cookie)).data.orders.length, 3);
});
test('setup requires secret, imports legacy data once, hashes passwords and secures session', async () => {
 const f = fixture();
 assert.equal((await f.request('/api/auth/setup', {token: 'invalid'})).status, 403);
 const record = { os: '1', modelo: 'L3250', status: 'aprovada', data: '2026-11-10', valor: 100 };
 assert.equal((await f.request('/api/auth/setup/import', { token: f.env.BOOTSTRAP_TOKEN, data: {records:[record],archivedRecords:[],tecnico:'Flávio'} })).data.imported, 1);
 const admin = await f.setup();
 assert.match(admin.rawCookie, /HttpOnly/); assert.match(admin.rawCookie, /Secure/); assert.match(admin.rawCookie, /SameSite=Strict/);
 const row = await f.env.DB.prepare('SELECT password_hash FROM users').first(); assert.ok(!row.password_hash.includes(password)); assert.match(row.password_hash, /^pbkdf2/);
 const data = await f.request('/api/data', undefined, admin.cookie); assert.equal(data.data.archivedRecords.length, 1); assert.equal(data.data.records[0].modelo, 'L3250');
 assert.equal((await f.request('/api/auth/setup', {token:f.env.BOOTSTRAP_TOKEN,name:'Outro',username:'outro',password})).status,409);
 assert.equal((await f.request('/api/auth/setup/import', {token:f.env.BOOTSTRAP_TOKEN,data:{records:[],archivedRecords:[]}})).status,409);
 f.env.DB.close();
});
test('tenant separation, administrator views and protection against stale saves', async () => {
 const f=fixture(), admin=await f.setup();
 assert.equal((await f.request('/api/data')).status,401);
 const create=await f.request('/api/users',{name:'Técnico 2',username:'tecnico2',password,role:'user'},admin.cookie); assert.equal(create.status,201);
 const second=await f.request('/api/auth/login',{username:'tecnico2',password}); assert.equal(second.status,200);
 const id=create.data.user.id;
 assert.equal((await f.request('/api/users',undefined,second.cookie)).status,403);
 assert.equal((await f.request('/api/users',{name:'Intruso',username:'intruso',password,role:'admin'},second.cookie)).status,403);
 assert.equal((await f.request('/api/data?userId='+admin.data.user.id,undefined,second.cookie)).status,403);
 assert.equal((await f.request('/api/data?userId=all',undefined,second.cookie)).status,403);
 const item={os:'SAME-OS',modelo:'L3250',data:'2026-11-10',status:'aprovada',valor:150};
 const payload={records:[item],archivedRecords:[],revision:0};
 assert.equal((await f.request('/api/data',payload,second.cookie)).status,200);
 assert.equal((await f.request('/api/data',payload,second.cookie)).status,409);
 assert.equal((await f.request('/api/data?userId='+id,undefined,admin.cookie)).data.records.length,1);
 assert.equal((await f.request('/api/data',undefined,admin.cookie)).data.records.length,0);
 assert.equal((await f.request('/api/data?userId='+id,payload,admin.cookie)).status,403);
 assert.equal((await f.request('/api/data',payload,admin.cookie)).status,403);
 const thirdCreated=await f.request('/api/users',{name:'Técnico 3',username:'tecnico3',password,role:'user'},admin.cookie);assert.equal(thirdCreated.status,201);
 const third=await f.request('/api/auth/login',{username:'tecnico3',password});
 assert.equal((await f.request('/api/data',{...payload,records:[{...item,status:'garantia'}]},third.cookie)).status,200);
 const all=await f.request('/api/data?userId=all',undefined,admin.cookie); assert.equal(all.data.archivedRecords.length,2); assert.notEqual(all.data.archivedRecords[0].os,all.data.archivedRecords[1].os); assert.equal(all.data.monthlyReports[0].modelos.L3250,2);
 const overview=await f.request('/api/users',undefined,admin.cookie);assert.equal(overview.data.users.reduce((s,u)=>s+u.total,0),2);
 // A deletion explicitly removes a record from history too.
 assert.equal((await f.request('/api/data',{records:[],archivedRecords:[],revision:1},second.cookie)).status,200);
 assert.equal((await f.request('/api/data?userId='+id,undefined,admin.cookie)).data.archivedRecords.length,0);
 assert.equal((await f.request('/api/data',payload,admin.cookie,'POST','https://attacker.test')).status,403);
 f.env.DB.close();
});
test('O.S lookup covers other accounts and historical records without exposing their tables', async () => {
 const f = fixture();
 try {
  const admin = await f.setup();
  const technician = async (name, username) => {
   const created = await f.request('/api/users', { name, username, password, role: 'user' }, admin.cookie);
   assert.equal(created.status, 201);
   return f.request('/api/auth/login', { username, password });
  };
  const owner = await technician('Ana', 'ana');
  const other = await technician('Bia', 'bia');
  const item = { os: '  0001-á ', modelo: 'L3250', serie: 'SN-PRIVADO', data: '2026-11-10', dataEntrada: '2026-11-09', status: 'orcamento' };
  const unrelated = { ...item, os: '0001' };
  const payload = { records: [item, unrelated], archivedRecords: [item], revision: 0 };
  assert.equal((await f.request('/api/data', payload, owner.cookie)).status, 200);

  const lookup = '/api/os-lookup?os=' + encodeURIComponent('0001-Á');
  assert.equal((await f.request(lookup)).status, 401);
  assert.equal((await f.request(lookup, undefined, admin.cookie)).status, 403);
  assert.deepEqual((await f.request(lookup, undefined, owner.cookie)).data.matches, []);
  assert.equal((await f.request('/api/data?userId=' + owner.data.user.id, undefined, other.cookie)).status, 403);
  const matches = (await f.request(lookup, undefined, other.cookie)).data.matches;
  assert.deepEqual(matches, [{ os: '0001-Á', status: 'orcamento', source: 'active', tecnico: 'Ana', data: '2026-11-10', dataEntrada: '2026-11-09', modelo: 'L3250' }]);
  assert.deepEqual((await f.request('/api/os-lookup?os=1', undefined, other.cookie)).data.matches, []);

  const archived = { records: [unrelated], archivedRecords: [item], revision: 1 };
  assert.equal((await f.request('/api/data', archived, owner.cookie)).status, 200);
  const blocked = await f.request('/api/data', { ...payload, records: [item], archivedRecords: [] }, other.cookie);
  assert.equal(blocked.status, 422);
  assert.equal(blocked.data.code, 'duplicate_os');
  assert.equal(blocked.data.matches[0].source, 'archived');
  assert.deepEqual((await f.request('/api/data', undefined, other.cookie)).data.records, []);
  assert.equal((await f.request('/api/data', { ...payload, records: [{ ...item, status: 'garantia' }], archivedRecords: [] }, other.cookie)).status, 200);

  const concurrent = { ...item, os: 'EXCLUSIVA' };
  const race = await Promise.all([
   f.request('/api/data', { revision: 2, records: [unrelated, concurrent], archivedRecords: [item] }, owner.cookie),
   f.request('/api/data', { revision: 1, records: [{ ...item, status: 'garantia' }, concurrent], archivedRecords: [] }, other.cookie)
  ]);
  assert.deepEqual(race.map(result => result.status).sort(), [200, 422]);
 } finally { f.env.DB.close(); }
});
test('administrator user comparison returns the report value without double counting history', async () => {
 const f = fixture();
 try {
  const admin = await f.setup();
  const created = await f.request('/api/users', { name: 'Produção', username: 'producao', password, role: 'user' }, admin.cookie);
  const empty = await f.request('/api/users', { name: 'Sem produção', username: 'semproducao', password, role: 'user' }, admin.cookie);
  const producer = await f.request('/api/auth/login', { username: 'producao', password });
  const records = [
   { os: '1', data: '2026-10-01', status: 'orcamento', taxa: 'taxa', valor: 999 },
   { os: '2', data: '2026-11-01', status: 'orcamento', taxa: 'outros', valor: 35.25 },
   { os: '3', data: '2026-11-09', status: 'aprovada', valor: 274.75 },
   { os: '4', data: '2026-11-03', status: 'orcamento', taxa: 'isento', valor: 1000 },
   { os: '5', data: '2026-11-07', status: 'garantia', valor: 1000 },
   { os: '6', data: '2026-11-30', status: 'remoto', valor: 1000 }
  ];
  assert.equal((await f.request('/api/data', { records, archivedRecords: records, revision: 0 }, producer.cookie)).status, 200);
  assert.equal((await f.request('/api/users', undefined, producer.cookie)).status, 403);
  let overview = await f.request('/api/users', undefined, admin.cookie);
  assert.equal(overview.status, 200);
  let production = overview.data.users.find(user => user.id === created.data.user.id);
  assert.equal(production.totalValue, 410);
  assert.equal(production.total, 6);
  assert.equal(overview.data.users.find(user => user.id === empty.data.user.id).totalValue, 0);
  const report = (await f.request('/api/data?userId=' + created.data.user.id, undefined, admin.cookie)).data;
  assert.equal(production.totalValue, report.monthlyReports.reduce((sum, month) => sum + month.taxaTotal + month.aprovadaTotal, 0));
  const monthlyOverview = await f.request('/api/users?monthlyBudgets=1', undefined, admin.cookie);
  const monthlyProduction = monthlyOverview.data.users.find(user => user.id === created.data.user.id);
  assert.deepEqual(monthlyProduction.monthlyReports.map(month => [month.key, month.total, month.taxaTotal + month.aprovadaTotal]), [
   ['2026-10', 1, 100], ['2026-11', 5, 310]
  ]);
  assert.deepEqual(monthlyOverview.data.users.find(user => user.id === empty.data.user.id).monthlyReports, []);
  // October starts on Thursday. November starts on Sunday and ends on Monday.
  assert.deepEqual(monthlyProduction.monthlyReports[0].weeks[1],
   { start: 1, end: 9, total: 1, taxaTotal: 100, aprovadaTotal: 0 });
  assert.deepEqual(monthlyProduction.monthlyReports[1].weeks, {
   1: { start: 2, end: 6, total: 1, taxaTotal: 0, aprovadaTotal: 0 },
   2: { start: 9, end: 13, total: 1, taxaTotal: 0, aprovadaTotal: 274.75 },
   3: { start: 16, end: 20, total: 0, taxaTotal: 0, aprovadaTotal: 0 },
   4: { start: 23, end: 30, total: 1, taxaTotal: 0, aprovadaTotal: 0 }
  });
  // Edits and deletions must be reflected without retaining stale amounts.
  assert.equal((await f.request('/api/data', { records: [{ ...records[2], valor: 0.3 }], archivedRecords: [], revision: 1 }, producer.cookie)).status, 200);
  overview = await f.request('/api/users', undefined, admin.cookie);
  production = overview.data.users.find(user => user.id === created.data.user.id);
  assert.equal(production.totalValue, 0.3);
  assert.equal(production.total, 1);
 } finally { f.env.DB.close(); }
});

test('admin monthly budgets count the same O.S. as approved in its original budget month', async () => {
 const f = fixture();
 try {
  const order = (os, data, status = 'orcamento') => ({ os, data, status });
  const imported = await f.request('/api/auth/setup/import', {
   token: f.env.BOOTSTRAP_TOKEN,
   data: { records: [order('LEGADO-ADMIN', '2026-08-01')], archivedRecords: [] }
  });
  assert.equal(imported.status, 200);
  const admin = await f.setup();
  const route = '/api/users?monthlyBudgets=1';
  assert.deepEqual((await f.request(route, undefined, admin.cookie)).data.monthlyBudgets, []);

  const hire = async (name, username) => {
   assert.equal((await f.request('/api/users', { name, username, password, role: 'user' }, admin.cookie)).status, 201);
   return f.request('/api/auth/login', { username, password });
  };
  const ana = await hire('Ana', 'ana');
  const bia = await hire('Bia', 'bia');
  const save = (account, records, archivedRecords = [], revision = 0) =>
   f.request('/api/data', { records, archivedRecords, revision }, account.cookie);
  const budget = order(' 0001-á ', '2026-09-29');
  assert.equal((await save(ana, [budget, order('2', '2026-10-02'), order('3', '2026-10-08', 'garantia')], [budget])).status, 200);
  assert.equal((await save(bia, [
   order('0001-Á', '2026-10-01', 'aprovada'),
   order('4', '2026-10-06', 'aprovada'),
   order('5', '2026-10-17')
  ])).status, 200);
  assert.equal((await f.request(route)).status, 401);
  assert.equal((await f.request(route, undefined, bia.cookie)).status, 403);
  assert.equal((await f.request('/api/users/' + ana.data.user.id, { active: false }, admin.cookie, 'PATCH')).status, 200);

  const overview = await f.request(route, undefined, admin.cookie);
  assert.equal(overview.status, 200);
  assert.deepEqual(overview.data.monthlyBudgets, [
   { month: '2026-10', budgets: 2, approved: 0 },
   { month: '2026-09', budgets: 1, approved: 1 }
  ]);
  assert.equal((await save(bia, [order('5', '2026-10-17')], [], 1)).status, 200);
  assert.equal((await f.request(route, undefined, admin.cookie)).data.monthlyBudgets[1].approved, 0);
 } finally { f.env.DB.close(); }
});

test('admin roles, resets, deactivation and logout invalidate access', async () => {
 const f=fixture(),admin=await f.setup();
 const created=await f.request('/api/users',{name:'Admin 2',username:'admin2',password,role:'admin'},admin.cookie); const id=created.data.user.id;
 let second=await f.request('/api/auth/login',{username:'admin2',password}); assert.equal((await f.request('/api/users',undefined,second.cookie)).status,200);
 assert.equal((await f.request('/api/users/'+admin.data.user.id,{active:false},admin.cookie,'PATCH')).status,400);
 assert.equal((await f.request('/api/users/'+id,{role:'user'},admin.cookie,'PATCH')).status,200);
 assert.equal((await f.request('/api/auth/me',undefined,second.cookie)).status,401);
 second=await f.request('/api/auth/login',{username:'admin2',password});assert.equal((await f.request('/api/users',undefined,second.cookie)).status,403);
 const next='nova2026';
 assert.equal((await f.request('/api/auth/password',{currentPassword:password,password:next},second.cookie)).status,200);
 assert.equal((await f.request('/api/auth/me',undefined,second.cookie)).status,401);
 assert.equal((await f.request('/api/auth/login',{username:'admin2',password})).status,401);
 second=await f.request('/api/auth/login',{username:'admin2',password:next});assert.equal(second.status,200);
 assert.equal((await f.request('/api/users/'+id,{active:false},admin.cookie,'PATCH')).status,200);
 assert.equal((await f.request('/api/data',undefined,second.cookie)).status,401);
 assert.equal((await f.request('/api/auth/login',{username:'admin2',password:next})).status,401);
 await f.request('/api/auth/logout',{},admin.cookie);assert.equal((await f.request('/api/users',undefined,admin.cookie)).status,401);
 f.env.DB.close();
});
test('login rejects bad credentials and rate limits repeated attempts', async () => {
 const f=fixture();await f.setup();
 for(let i=0;i<10;i++)assert.equal((await f.request('/api/auth/login',{username:'flavio',password:'bad'})).status,401);
 assert.equal((await f.request('/api/auth/login',{username:'flavio',password})).status,429);
 f.env.DB.close();
});
test('concurrent setup creates exactly one administrator', async () => {
 const f=fixture();
 const results=await Promise.all([1,2].map(i=>f.request('/api/auth/setup',{token:f.env.BOOTSTRAP_TOKEN,name:'Admin '+i,username:'admin'+i,password})));
 assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
 assert.equal((await f.env.DB.prepare('SELECT count(*) AS n FROM users').first()).n,1);
 f.env.DB.close();
});
test('a cookie alone cannot reopen production and login cookies do not persist', async () => {
 const f=fixture(),admin=await f.setup();
 assert.doesNotMatch(admin.rawCookie,/Max-Age|Expires/i);
 assert.equal((await f.request('/api/auth/me',undefined,admin.cookie)).status,200);
 assert.equal((await f.request('/api/data',undefined,admin.cookie,'GET','https://production.test',null)).status,401);
 assert.equal((await f.request('/api/auth/status',undefined,admin.cookie,'GET','https://production.test',null)).data.user,null);
 assert.equal((await f.request('/api/auth/me',undefined,admin.cookie,'GET','https://production.test','0'.repeat(64))).status,401);
 const login=await f.request('/api/auth/login',{username:'flavio',password});
 assert.equal(login.status,200);
 assert.equal((await f.request('/api/auth/me',undefined,login.cookie,'GET','https://production.test',admin.data.sessionToken)).status,401);
 assert.equal((await f.request('/api/auth/me',undefined,login.cookie)).status,200);
 const logout=await f.request('/api/auth/logout',{},login.cookie);
 assert.match(logout.rawCookie,/Max-Age=0/);
 f.env.DB.close();
});
test('opening the site always shows login while internal navigation retains the dashboard', async () => {
 const f=fixture(),admin=await f.setup(),handler=createHandler({'/index.html':'dashboard','/login.html':'login'});
 for(const path of ['/','/index.html']) {
  const response=await handler(new Request('https://production.test'+path,{headers:{Cookie:admin.cookie}}),f.env);
  assert.equal(response.status,303);assert.equal(response.headers.get('Location'),'/login.html');
 }
 assert.equal(await(await handler(new Request('https://production.test/painel.html'),f.env)).text(),'dashboard');
 f.env.DB.close();
});
test('tab storage is required on the client and a new login restores access', async () => {
 const f=fixture();await f.setup();
 const originals={fetch:globalThis.fetch,sessionStorage:globalThis.sessionStorage,location:globalThis.location};
 let cookie='',redirect='';const storage=new Map();
 globalThis.sessionStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)};
 globalThis.location={pathname:'/login.html',replace:url=>{redirect=url;}};
 globalThis.fetch=async(url,options={})=>{
  const response=await handleApi(new Request('https://production.test'+url,{...options,headers:{...options.headers,Origin:'https://production.test',Cookie:cookie}}),f.env);
  if(response.headers.has('Set-Cookie'))cookie=response.headers.get('Set-Cookie').split(';')[0];
  return response;
 };
 try {
  await App.api('/api/auth/login',{method:'POST',body:JSON.stringify({username:'flavio',password})});
  assert.ok(storage.has(App.sessionKey));
  globalThis.location.pathname='/painel.html';
  assert.equal((await App.api('/api/auth/me')).user.username,'flavio');
  storage.clear(); // A new tab has no credentials from the previous tab.
  await assert.rejects(()=>App.api('/api/auth/me'),error=>error.status===401);
  assert.equal(redirect,'/login.html');
  globalThis.location.pathname='/login.html';
  await App.api('/api/auth/login',{method:'POST',body:JSON.stringify({username:'flavio',password})});
  assert.equal((await App.api('/api/data')).owner.name,'Flávio');
  App.clearSession();assert.equal(storage.size,0);
 } finally {for(const[key,value]of Object.entries(originals)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}f.env.DB.close();}
});
test('new passwords accept up to eight characters across setup, creation, change and reset', async () => {
 const f=fixture();
 for(const invalid of ['','test-Pw9X'])assert.equal((await f.request('/api/auth/setup',{token:f.env.BOOTSTRAP_TOKEN,name:'Flávio',username:'flavio',password:invalid})).status,400);
 const admin=await f.setup();
 for(const invalid of ['','test-Pw9X'])assert.equal((await f.request('/api/users',{name:'Técnico',username:'tecnico',password:invalid,role:'user'},admin.cookie)).status,400);
 const created=await f.request('/api/users',{name:'Técnico',username:'tecnico',password:'test-Pw8',role:'user'},admin.cookie);assert.equal(created.status,201);
 let user=await f.request('/api/auth/login',{username:'tecnico',password:'test-Pw8'});assert.equal(user.status,200);
 assert.equal((await f.request('/api/auth/password',{currentPassword:'test-Pw8',password:'test-Pw9X'},user.cookie)).status,400);
 assert.equal((await f.request('/api/auth/login',{username:'tecnico',password:'test-Pw8'})).status,200);
 const changed=await f.request('/api/auth/password',{currentPassword:'test-Pw8',password:'1'},user.cookie);assert.equal(changed.status,200);
 assert.equal((await f.request('/api/auth/login',{username:'tecnico',password:'1'})).status,200);
 const id=created.data.user.id;
 for(const invalid of ['','test-Pw9X'])assert.equal((await f.request('/api/users/'+id,{password:invalid},admin.cookie,'PATCH')).status,400);
 assert.equal((await f.request('/api/users/'+id,{password:'87654321'},admin.cookie,'PATCH')).status,200);
 assert.equal((await f.request('/api/auth/login',{username:'tecnico',password:'87654321'})).status,200);
 f.env.DB.close();
});
test('existing passwords longer than eight characters still log in and can be changed', async () => {
 const f=fixture(),admin=await f.setup();
 const legacyPassword='senha-anterior-mais-longa',salt='legacy-test-salt';
 const hash='pbkdf2-sha256$100000$'+salt+'$'+pbkdf2Sync(legacyPassword,salt,100000,32,'sha256').toString('hex');
 await f.env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(hash,admin.data.user.id).run();
 const login=await f.request('/api/auth/login',{username:'flavio',password:legacyPassword});assert.equal(login.status,200);
 const changed=await f.request('/api/auth/password',{currentPassword:legacyPassword,password:'test-Pw8'},login.cookie);assert.equal(changed.status,200);
 assert.equal((await f.request('/api/auth/login',{username:'flavio',password:'test-Pw8'})).status,200);
 assert.equal((await f.request('/api/auth/login',{username:'flavio',password:legacyPassword})).status,401);
 f.env.DB.close();
});
test('only an administrator can rename and delete a technician', async t => {
 const f = fixture();
 t.after(() => f.env.DB.close());
 const admin = await f.setup();
 const { data: { user } } = await f.request('/api/users', {
  name: 'Nome anterior', username: 'tecnico-equipe', password, role: 'user'
 }, admin.cookie);
 const technician = await f.request('/api/auth/login', { username: user.username, password });
 assert.equal(technician.status, 200);
 const payload = { records: [{ os: 'TEST-1', modelo: 'L3250', data: '2026-11-10', status: 'remoto' }], archivedRecords: [], revision: 0 };
 assert.equal((await f.request('/api/data', payload, technician.cookie)).status, 200);
 const route = '/api/users/' + user.id;

 assert.equal((await f.request(route, { name: 'Outro nome' }, technician.cookie, 'PATCH')).status, 403);
 assert.equal((await f.request(route, undefined, technician.cookie, 'DELETE')).status, 403);
 assert.equal((await f.request(route, { name: '   ' }, admin.cookie, 'PATCH')).status, 400);
 assert.equal((await f.request(route, { name: '  João Técnico  ' }, admin.cookie, 'PATCH')).status, 200);
 const account = (await f.request('/api/auth/me', undefined, technician.cookie)).data.user;
 assert.equal(account.name, 'João Técnico');
 assert.equal(account.username, user.username);
 const saved = (await f.request('/api/data', undefined, technician.cookie)).data;
 assert.equal(saved.tecnico, account.name);
 assert.equal(saved.archivedRecords[0].os, 'TEST-1');
 assert.equal((await f.request('/api/auth/login', { username: user.username, password })).status, 200);

 assert.equal((await f.request('/api/users/' + admin.data.user.id, undefined, admin.cookie, 'DELETE')).status, 400);
 assert.equal((await f.request(route, undefined, admin.cookie, 'DELETE')).status, 200);
 assert.equal((await f.request('/api/auth/me', undefined, technician.cookie)).status, 401);
 const { users } = (await f.request('/api/users', undefined, admin.cookie)).data;
 assert.deepEqual(users.map(entry => entry.id), [admin.data.user.id]);
 assert.equal((await f.request('/api/data?userId=' + user.id, undefined, admin.cookie)).status, 404);
});
test('an administrator cannot record production and retains read access to existing records', async () => {
 const f=fixture(),admin=await f.setup();
 const created=await f.request('/api/users',{name:'Técnico',username:'tecnico',password,role:'user'},admin.cookie);
 const user=await f.request('/api/auth/login',{username:'tecnico',password});
 const payload={records:[{os:'TEST-1',modelo:'L3250',data:'2026-11-10',status:'remoto'}],archivedRecords:[],revision:0};
 assert.equal((await f.request('/api/data',payload,user.cookie)).status,200);
 assert.equal((await f.request('/api/users/'+created.data.user.id,{role:'admin'},admin.cookie,'PATCH')).status,200);
 const promoted=await f.request('/api/auth/login',{username:'tecnico',password});
 assert.equal((await f.request('/api/data',undefined,promoted.cookie)).data.archivedRecords.length,1);
 assert.equal((await f.request('/api/data',{records:[],archivedRecords:[],revision:1},promoted.cookie)).status,403);
 assert.equal((await f.request('/api/data',undefined,promoted.cookie)).data.archivedRecords.length,1);
 assert.equal((await f.request('/api/data?userId=all',undefined,promoted.cookie)).data.archivedRecords.length,1);
 f.env.DB.close();
});
test('administrator production pages redirect before the form loads and reports default to the team', async () => {
 const original={api:App.api,user:App.user,location:globalThis.location};let redirect='';
 globalThis.location={pathname:'/controle-producao.html',search:'',replace:url=>{redirect=url;}};
 App.api=async()=>({user:{id:'administrator',name:'Admin',role:'admin'}});
 try {
  await assert.rejects(()=>App.ready(),/exclusivo/);
  assert.equal(redirect,'/painel.html');
  assert.equal(App.dataUrl(),'/api/data?userId=all');
  globalThis.location.search='?userId=selected-user';assert.equal(App.dataUrl(),'/api/data?userId=selected-user');
  App.user={id:'technician',role:'user'};globalThis.location.search='';assert.equal(App.dataUrl(),'/api/data');
 } finally {App.api=original.api;App.user=original.user;if(original.location===undefined)delete globalThis.location;else globalThis.location=original.location;}
});
