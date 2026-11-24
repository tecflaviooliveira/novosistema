import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { handleApi } from '../worker/api.mjs';
import { createBackup, listBackups, downloadBackup, listBackupFiles, downloadBackupFile } from '../worker/backups.mjs';
import { buildUserBackupFiles } from '../worker/backup-files.mjs';
import { localDatabase } from '../scripts/sqlite.mjs';

function memoryBucket() {
  const objects = new Map();
  return {
    objects, failWrites: false, writeCount: 0, failAfter: Infinity,
    async put(key, value, options = {}) { this.writeCount++; if (this.failWrites || this.writeCount > this.failAfter) throw Error('Test storage failure'); objects.set(key, { value, options }); return this.head(key); },
    async head(key) { const object = objects.get(key); return object ? { size: Buffer.byteLength(object.value), customMetadata: object.options.customMetadata } : null; },
    async get(key) { const object = objects.get(key); return object ? { ...(await this.head(key)), text: async () => object.value, arrayBuffer: async () => Uint8Array.from(Buffer.from(object.value)).buffer } : null; },
    async delete(key) { objects.delete(key); }
  };
}

async function fixture() {
  const env = { DB: localDatabase(), BUCKET: memoryBucket(), BACKUPS_REQUIRED: '1', BOOTSTRAP_TOKEN: crypto.randomUUID() };
  const request = async (path, body, session, method = body === undefined ? 'GET' : 'POST') => {
    const response = await handleApi(new Request('https://production.test' + path, { method, headers: { Origin: 'https://production.test', 'Content-Type': 'application/json', Cookie: session?.cookie || '', 'X-Production-Session': session?.data?.sessionToken || '' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env);
    const text = await response.text();
    return { status: response.status, data: JSON.parse(text), text, cookie: response.headers.get('Set-Cookie')?.split(';')[0], headers: response.headers };
  };
  const admin = await request('/api/auth/setup', { token: env.BOOTSTRAP_TOKEN, name: 'Administrador', username: 'admin', password: 'teste123' });
  assert.equal(admin.status, 201);
  for (const username of ['tecnico1', 'tecnico2']) assert.equal((await request('/api/users', { name: username, username, password: 'teste123', role: 'user' }, admin)).status, 201);
  const first = await request('/api/auth/login', { username: 'tecnico1', password: 'teste123' });
  const second = await request('/api/auth/login', { username: 'tecnico2', password: 'teste123' });
  return { env, request, admin, first, second };
}

test('a refusal is included in the account JSON, spreadsheet and report backups', async t => {
  const f = await fixture();
  t.after(() => f.env.DB.close());
  const credentials = { name: 'Recepção', username: 'recepcao', password: 'teste123', role: 'refused' };
  const created = await f.request('/api/users', credentials, f.admin);
  assert.equal(created.status, 201);
  const account = await f.request('/api/auth/login', { username: credentials.username, password: credentials.password });
  const saved = await f.request('/api/refused-orders', { os: '321', modelo: 'L3250', serie: 'XYZ', motivo: '<motivo>', situations: ['Outro'] }, account);
  assert.equal(saved.status, 201);
  assert.equal(saved.data.backup.ok, true);
  const { id, records } = saved.data.backup.copy;
  assert.equal(records, 1);
  const json = await f.request('/api/backups/' + id, undefined, f.admin);
  const data = json.data.userData.find(row => row.user_id === created.data.user.id).payload;
  assert.equal(data.refusedOrders[0].motivo, '<motivo>');
  assert.equal(data.records.length, 0);
  const files = await listBackupFiles(f.env, id);
  const accountFiles = files.files.filter(file => file.userId === created.data.user.id);
  assert.equal(accountFiles.length, 2);
  const csv = await (await downloadBackupFile(f.env, accountFiles.find(file => file.category === 'planilha').id)).text();
  const html = await (await downloadBackupFile(f.env, accountFiles.find(file => file.category === 'relatorio').id)).text();
  assert.match(csv, /"Recusada";"";"";"<motivo>";"Outro"/);
  assert.match(html, /&lt;motivo&gt;/);
});

test('only the refusal account that owns the record can delete it and the prior backup keeps it', async t => {
  const f = await fixture();
  t.after(() => f.env.DB.close());
  const entries = [];
  for (const username of ['recepcao1', 'recepcao2']) {
    const password = 'teste123';
    const created = await f.request('/api/users', { name: username, username, password, role: 'refused' }, f.admin);
    assert.equal(created.status, 201);
    const account = await f.request('/api/auth/login', { username, password });
    const saved = await f.request('/api/refused-orders', { os: '321', modelo: 'L3250', serie: 'XYZ', situations: ['Outro'] }, account);
    assert.equal(saved.status, 201);
    assert.equal(saved.data.backup.ok, true);
    entries.push({ account, id: saved.data.id, backup: saved.data.backup.copy });
  }

  const [first, second] = entries;
  const route = '/api/refused-orders/' + first.id;
  assert.equal((await f.request(route, undefined, undefined, 'DELETE')).status, 401);
  assert.equal((await f.request(route, undefined, f.admin, 'DELETE')).status, 403);
  assert.equal((await f.request(route, undefined, f.first, 'DELETE')).status, 403);
  assert.equal((await f.request(route, undefined, second.account, 'DELETE')).status, 404);
  const results = await Promise.all([1, 2].map(() => f.request(route, undefined, first.account, 'DELETE')));
  assert.deepEqual(results.map(result => result.status).sort(), [200, 404]);
  assert.equal(results.find(result => result.status === 200).data.backup.copy.records, 1);
  const team = await f.request('/api/refused-orders', undefined, f.admin);
  assert.deepEqual(team.data.orders.map(order => order.id), [second.id]);
  const personal = await f.request('/api/refused-orders', undefined, first.account);
  assert.deepEqual(personal.data.orders, []);

  const prior = await f.request('/api/backups/' + second.backup.id, undefined, f.admin);
  const archived = prior.data.userData.find(row => row.user_id === first.account.data.user.id);
  assert.equal(archived.payload.refusedOrders[0].id, first.id);
});

test('automatic files cover every account, including empty accounts, and can be downloaded only by admins', async () => {
  const f = await fixture();
  const record = { os: '1', modelo: 'L3250', data: '2026-11-10', status: 'remoto' };
  const saved = await f.request('/api/data', { records: [record], archivedRecords: [], revision: 0 }, f.first);
  assert.equal(saved.status, 200); assert.equal(saved.data.backup.ok, true); assert.equal(saved.data.backup.copy.accounts, 3);
  const copy = saved.data.backup.copy;
  const downloaded = await f.request('/api/backups/' + copy.id, undefined, f.admin);
  assert.equal(downloaded.status, 200); assert.match(downloaded.headers.get('Content-Disposition'), /attachment/);
  assert.equal(downloaded.data.users.length, 3); assert.equal(downloaded.data.userData.length, 3);
  assert.equal(downloaded.data.userData.reduce((n, d) => n + d.payload.archivedRecords.length, 0), 1);
  assert.equal(downloaded.data.users.filter(u => u.role === 'admin').length, 1);
  assert.ok(downloaded.data.users.every(u => u.password_hash.startsWith('pbkdf2')));
  assert.ok(!downloaded.text.includes('teste123')); assert.ok(!downloaded.text.includes(f.first.data.sessionToken)); assert.equal(downloaded.data.sessions, undefined);
  assert.equal((await f.request('/api/backups', undefined, f.first)).status, 403);
  assert.equal((await f.request('/api/backups/' + copy.id, undefined, f.first)).status, 403);
  assert.equal((await f.request('/api/backups')).status, 401);
  // The same O.S number with a different type remains a separate record in the full backup.
  const other = await f.request('/api/data', { records: [{ ...record, status: 'garantia' }], archivedRecords: [], revision: 0 }, f.second);
  assert.equal(other.status, 200);
  assert.equal(other.data.backup.copy.records, 2);
  assert.equal((await f.request('/api/backups', undefined, f.admin)).data.enabled, true);
  f.env.DB.close();
});

test('existing records are protected before deletion and account changes generate new backups', async () => {
  const f = await fixture();
  const item = { os: '1', modelo: 'L3150', data: '2026-11-10', status: 'garantia' };
  const saved = await f.request('/api/data', { records: [item], archivedRecords: [], revision: 0 }, f.first);
  const removed = await f.request('/api/data', { records: [], archivedRecords: [], revision: 1 }, f.first);
  assert.equal(removed.status, 200); assert.equal(removed.data.backup.copy.records, 0);
  assert.equal((await f.request('/api/backups/' + saved.data.backup.copy.id, undefined, f.admin)).data.userData.find(d => d.user_id === f.first.data.user.id).payload.records.length, 1);
  const changed = await f.request('/api/users/' + f.second.data.user.id, { active: false }, f.admin, 'PATCH');
  assert.equal(changed.status, 200); assert.equal(changed.data.backup.ok, true);
  const copy = await f.request('/api/backups/' + changed.data.backup.copy.id, undefined, f.admin);
  assert.equal(copy.data.users.find(u => u.id === f.second.data.user.id).active, 0);
  f.env.DB.close();
});

test('unchanged data is reused, concurrent daily requests are idempotent, and retention prunes only old backup files', async () => {
  const f = await fixture();
  const initial = await createBackup(f.env);
  const again = await createBackup(f.env); assert.equal(again.id, initial.id); assert.equal(again.reused, true);
  const daily = await Promise.all([createBackup(f.env, 'daily'), createBackup(f.env, 'daily')]);
  assert.equal(daily[0].id, daily[1].id);
  assert.equal((await f.env.DB.prepare("SELECT COUNT(*) AS n FROM backups WHERE kind = 'daily'").first()).n, 1);
  const old = await f.env.DB.prepare('SELECT * FROM backups WHERE id = ?').bind(initial.id).first();
  await f.env.DB.prepare('UPDATE backups SET created_at = ? WHERE id = ?').bind('2020-01-01T00:00:00.000Z', initial.id).run();
  await createBackup(f.env, 'manual');
  assert.equal(await f.env.DB.prepare('SELECT id FROM backups WHERE id = ?').bind(initial.id).first(), null);
  assert.equal(await f.env.BUCKET.head(old.object_key), null);
  assert.equal((await f.env.DB.prepare('SELECT COUNT(*) AS n FROM users').first()).n, 3);
  assert.equal((await f.env.DB.prepare('SELECT COUNT(*) AS n FROM user_data').first()).n, 3);
  f.env.DB.close();
});

test('a failed backup before a write prevents data loss and damaged downloads fail verification', async () => {
  const f = await fixture();
  const original = await f.request('/api/data', undefined, f.first);
  f.env.BUCKET.objects.clear(); f.env.BUCKET.failWrites = true;
  const saved = await f.request('/api/data', { records: [{ os: '1', status: 'remoto', data: '2026-11-10' }], archivedRecords: [], revision: 0 }, f.first);
  assert.equal(saved.status, 500); // An unexpected storage error is sanitized by the API.
  assert.equal((await f.request('/api/data', undefined, f.first)).data.revision, original.data.revision);
  f.env.BUCKET.failWrites = false;
  const copy = await createBackup(f.env, 'manual');
  const row = await f.env.DB.prepare('SELECT object_key FROM backups WHERE id = ?').bind(copy.id).first();
  f.env.BUCKET.objects.get(row.object_key).value = '{}';
  await assert.rejects(() => downloadBackup(f.env, copy.id), /integridade/);
  f.env.DB.close();
});

test('a post-save backup failure is explicit while the saved production remains available', async () => {
  const f = await fixture(); await createBackup(f.env);
  f.env.BUCKET.failWrites = true;
  const result = await f.request('/api/data', { records: [{ os: '1', data: '2026-11-10', status: 'remoto' }], archivedRecords: [], revision: 0 }, f.first);
  assert.equal(result.status, 200); assert.equal(result.data.backup.ok, false);
  assert.equal((await f.request('/api/data', undefined, f.first)).data.records.length, 1);
  f.env.BUCKET.failWrites = false;
  assert.equal((await createBackup(f.env)).records, 1);
  f.env.DB.close();
});

test('the unattended writer requires a fresh signature, creates a complete daily copy and verifies it without exposing data', async () => {
  const f = await fixture();
  const key = createHash('sha256').update('test-service-token').digest(); f.env.BACKUP_SIGNING_KEY = key.toString('hex');
  const signed = async (action, offset = 0, tampered = false) => {
    const body = JSON.stringify({ action }), timestamp = String(Math.floor(Date.now() / 1000) + offset);
    const signature = createHmac('sha256', key).update(timestamp + '\n' + body).digest('hex');
    const response = await handleApi(new Request('https://production.test/api/backup-job', { method: 'POST', headers: { Origin: 'https://production.test', 'Content-Type': 'application/json', 'X-Backup-Timestamp': timestamp, 'X-Backup-Signature': tampered ? '0'.repeat(64) : signature }, body }), f.env);
    return { status: response.status, data: await response.json() };
  };
  assert.equal((await f.request('/api/backup-job', { action: 'daily' })).status, 401);
  assert.equal((await signed('daily', -600)).status, 401); assert.equal((await signed('daily', 0, true)).status, 401);
  const daily = await signed('daily'); assert.equal(daily.status, 200); assert.equal(daily.data.verified, true); assert.equal(daily.data.backup.accounts, 3); assert.equal(daily.data.users, undefined);
  assert.equal((await signed('daily')).data.backup.id, daily.data.backup.id);
  assert.equal((await signed('verify')).data.verified, true);
  assert.equal((await signed('download')).status, 400);
  f.env.DB.close();
});

test('each account has its own spreadsheet and report folder, including accounts without records', async () => {
  const f = await fixture();
  const item = { os: 'PRIVATE-FIRST', modelo: '=HYPERLINK("test")', serie: '<script>alert(1)</script>', data: '2026-11-10', status: 'remoto' };
  const saved = await f.request('/api/data', { records: [item], archivedRecords: [], revision: 0 }, f.first);
  const copy = saved.data.backup.copy;
  assert.equal(copy.files, 6);
  const listing = await f.request('/api/backups/' + copy.id + '/files', undefined, f.admin);
  assert.equal(listing.status, 200); assert.equal(listing.data.files.length, 6);
  assert.equal((await f.request('/api/backups/' + copy.id + '/files', undefined, f.first)).status, 403);
  const files = listing.data.files;
  for (const user of [f.admin.data.user, f.first.data.user, f.second.data.user]) {
    const accountFiles = files.filter(file => file.userId === user.id);
    assert.deepEqual(accountFiles.map(file => file.category).sort(), ['planilha', 'relatorio']);
    assert.ok(accountFiles.every(file => file.folder.startsWith('backups/usuarios/' + user.username + '-' + user.id + '/')));
    const sheet = accountFiles.find(file => file.category === 'planilha');
    const report = accountFiles.find(file => file.category === 'relatorio');
    const csvResponse = await downloadBackupFile(f.env, sheet.id);
    const csv = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await csvResponse.arrayBuffer());
    assert.ok(csv.startsWith('\uFEFF')); assert.match(csvResponse.headers.get('Content-Type'), /text\/csv/);
    assert.ok(!csv.includes('pbkdf2'));
    const html = await (await downloadBackupFile(f.env, report.id)).text();
    assert.ok(html.includes('Modelos mais frequentes')); assert.ok(!html.includes('<script>'));
    assert.doesNotMatch(html, /Resumo por mês|Comparativo entre meses/);
    if (user.id === f.first.data.user.id) { assert.ok(csv.includes('PRIVATE-FIRST')); assert.ok(csv.includes("'=HYPERLINK")); }
    else assert.ok(!csv.includes('PRIVATE-FIRST'));
  }
  const object = await f.env.DB.prepare('SELECT * FROM backups WHERE id = ?').bind(copy.id).first();
  assert.ok(object.object_key.startsWith('backups/sistema/'));
  const whole = JSON.parse(await (await downloadBackup(f.env, copy.id)).text());
  assert.equal(whole.version, 2); assert.equal(whole.files.length, 6);
  const file = files[0];
  assert.equal((await f.request('/api/backup-files/' + file.id, undefined, f.second)).status, 403);
  f.env.DB.close();
});

test('folder exports escape HTML and use the supplied local date rather than the UTC date', () => {
  const user = { id: 'id-1', username: 'nome@example.com', name: '<img src=x onerror=alert(1)>' };
  const data = [{ user_id: user.id, payload: { records: [{ os: '1', modelo: '<script>alert(1)</script>', data: '2026-11-10', status: 'remoto' }], archivedRecords: [] } }];
  const files = buildUserBackupFiles([user], data, 'snapshot', '2026-11-11T01:00:00.000Z', '2026-11-10');
  assert.ok(files.every(file => file.objectKey.includes('/2026-11-10/')));
  assert.ok(files.every(file => !file.objectKey.includes('@') && !file.objectKey.includes('..')));
  const report = files.find(file => file.category === 'relatorio').content;
  assert.ok(report.includes('&lt;img')); assert.ok(report.includes('&lt;script&gt;')); assert.ok(!report.includes('<img') && !report.includes('<script>'));
});

test('a partial folder upload is cleaned up and is not advertised as a completed backup', async () => {
  const f = await fixture();
  const oldKeys = [...f.env.BUCKET.objects.keys()].sort();
  const before = (await f.env.DB.prepare('SELECT COUNT(*) AS n FROM backups').first()).n;
  f.env.BUCKET.failAfter = f.env.BUCKET.writeCount + 1;
  await assert.rejects(() => createBackup(f.env, 'manual'), /storage failure/);
  assert.deepEqual([...f.env.BUCKET.objects.keys()].sort(), oldKeys);
  assert.equal((await f.env.DB.prepare('SELECT COUNT(*) AS n FROM backups').first()).n, before);
  f.env.DB.close();
});
