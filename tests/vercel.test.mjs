import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { createClient } from '@libsql/client';
import { database } from '../lib/database.mjs';
import { blobBucket } from '../lib/blob-bucket.mjs';
import { nodeHandler } from '../lib/node-handler.mjs';
import { dispatch } from '../lib/dispatch.mjs';
import { migrate } from '../scripts/migrate.mjs';
import { restore } from '../scripts/restore.mjs';

function privateStorage() {
  const objects = new Map();
  const calls = [];
  return {
    objects, calls,
    async get(key, options) {
      calls.push(['get', key, options]);
      const value = objects.get(key);
      return value === undefined ? null : { statusCode: 200, stream: new Response(value).body };
    },
    async put(key, value, options) {
      calls.push(['put', key, options]);
      assert.equal(options.access, 'private');
      assert.equal(options.addRandomSuffix, false);
      assert.equal(options.allowOverwrite, false);
      objects.set(key, value);
    },
    async del(key) { objects.delete(key); }
  };
}

async function fixture(t) {
  const client = createClient({ url: 'file::memory:', intMode: 'number' });
  t.after(() => client.close());
  await migrate(client);
  const storage = privateStorage();
  const DB = database(client);
  const env = () => ({ DB, BUCKET: blobBucket('test-token', storage), BACKUPS_REQUIRED: '1', BOOTSTRAP_TOKEN: 'setup-test', CRON_SECRET: 'cron-test' });
  return { client, DB, storage, env };
}

test('libSQL migrations are repeatable and failed batches roll back all changes', async t => {
  const f = await fixture(t);
  await migrate(f.client);
  assert.equal((await f.DB.prepare('SELECT COUNT(*) AS n FROM __web_migrations').first()).n, 3);
  await assert.rejects(() => f.DB.batch([
    f.DB.prepare('INSERT INTO initial_import (id, payload) VALUES (1, ?)').bind('{}'),
    f.DB.prepare('INSERT INTO initial_import (id, payload) VALUES (1, ?)').bind('duplicate')
  ]));
  assert.equal(await f.DB.prepare('SELECT * FROM initial_import').first(), null);
});

test('private Blob adapter verifies real bytes, preserves BOM and exposes no public URL', async () => {
  const sdk = privateStorage();
  const bucket = blobBucket('test-token', sdk);
  const csv = '\uFEFF"O.S";"Técnico"\r\n"1";"Flávio"';
  const saved = await bucket.put('backups/test.csv', csv, { httpMetadata: { contentType: 'text/csv' } });
  assert.equal(saved.size, Buffer.byteLength(csv));
  assert.equal(saved.customMetadata.sha256, createHash('sha256').update(csv).digest('hex'));
  assert.equal(await (await bucket.get('backups/test.csv')).text(), csv);
  assert.equal(sdk.calls.filter(c => c[0] === 'get').length, 1);
  assert.equal(saved.url, undefined);
  assert.equal(sdk.calls.find(c => c[0] === 'get')[2].useCache, false);
  sdk.objects.set('backups/test.csv', 'damaged');
  const next = blobBucket('test-token', sdk);
  assert.notEqual((await next.head('backups/test.csv')).customMetadata.sha256, saved.customMetadata.sha256);
  await next.delete('backups/test.csv');
  assert.equal(await next.get('backups/test.csv'), null);
});

test('Vercel HTTP adapter supports setup, user separation, saves, backups, cron and logout with libSQL', async t => {
  const f = await fixture(t);
  const server = http.createServer(nodeHandler(f.env));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function request(path, body, session, method = body === undefined ? 'GET' : 'POST', extra = {}) {
    const response = await fetch(origin + path, {
      method,
      headers: { Origin: origin, 'Content-Type': 'application/json', 'x-forwarded-proto': 'http', ...extra,
        ...(session ? { Cookie: session.cookie, 'X-Production-Session': session.token } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const data = await response.json();
    return { response, status: response.status, data, cookie: response.headers.get('Set-Cookie')?.split(';')[0], token: data.sessionToken };
  }
  assert.equal((await request('/api/data')).status, 401);
  const legacy = { os: 'LEGACY', modelo: 'L3250', data: '2026-11-10', status: 'remoto' };
  assert.equal((await request('/api/auth/setup/import', { token: 'wrong', data: {} })).status, 403);
  assert.equal((await request('/api/auth/setup/import', { token: 'setup-test', data: { records: [legacy], archivedRecords: [] } })).status, 200);
  const admin = await request('/api/auth/setup', { token: 'setup-test', name: 'Admin', username: 'admin', password: 'teste123' });
  assert.equal(admin.status, 201); assert.equal(admin.data.backup.ok, true);
  assert.equal((await request('/api/data', undefined, admin)).data.records[0].os, 'LEGACY');
  const created = await request('/api/users', { username: 'tecnico', name: 'Técnico', password: 'teste123', role: 'user' }, admin);
  assert.equal(created.status, 201);
  const technician = await request('/api/auth/login', { username: 'tecnico', password: 'teste123' });
  assert.equal(technician.status, 200);
  assert.equal((await request('/api/data?userId=' + admin.data.user.id, undefined, technician)).status, 403);
  assert.equal((await request('/api/users', undefined, technician)).status, 403);
  const payload = { records: [{ os: 'OS-1', modelo: 'L3250', data: '2026-11-11', status: 'aprovada', valor: 120 }], archivedRecords: [], revision: 0 };
  const saved = await request('/api/data', payload, technician);
  assert.equal(saved.status, 200); assert.equal(saved.data.backup.ok, true);
  assert.equal((await request('/api/data', payload, technician)).status, 409);
  assert.equal((await request('/api/data?userId=all', undefined, admin)).data.archivedRecords.length, 2);
  const download = await request('/api/backups/' + saved.data.backup.copy.id, undefined, admin);
  assert.equal(download.status, 200); assert.equal(download.data.users.length, 2);
  assert.equal(download.data.sessions, undefined);
  assert.equal((await request('/api/cron/backup')).status, 401);
  assert.equal((await request('/api/cron/backup', undefined, undefined, 'GET', { Authorization: 'Bearer wrong' })).status, 401);
  const daily = await request('/api/cron/backup', undefined, undefined, 'GET', { Authorization: 'Bearer cron-test' });
  assert.equal(daily.status, 200); assert.equal(daily.data.verified, true);
  const repeated = await request('/api/cron/backup', undefined, undefined, 'GET', { Authorization: 'Bearer cron-test' });
  assert.equal(repeated.data.backup.id, daily.data.backup.id);
  assert.equal((await request('/api/backup-job')).status, 410);
  // Corruption of an exported artifact must fail verification, even in a new invocation.
  const file = await f.DB.prepare('SELECT * FROM backup_files WHERE backup_id = ? LIMIT 1').bind(daily.data.backup.id).first();
  f.storage.objects.set(file.object_key, 'corrupted');
  assert.equal((await request('/api/backup-files/' + file.id, undefined, admin)).status, 503);
  assert.equal((await request('/api/auth/logout', {}, technician)).status, 200);
  assert.equal((await request('/api/data', undefined, technician)).status, 401);
  // Restore a downloaded full backup to a separate empty database, preserving logins.
  const target = createClient({ url: 'file::memory:' }); t.after(() => target.close());
  await restore(target, download.data);
  const restored = database(target);
  assert.equal((await restored.prepare('SELECT COUNT(*) AS n FROM users').first()).n, 2);
  assert.equal((await restored.prepare('SELECT COUNT(*) AS n FROM sessions').first()).n, 0);
  const login = await dispatch(new Request('https://restored.test/api/auth/login', { method: 'POST', headers: { Origin: 'https://restored.test', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'tecnico', password: 'teste123' }) }), { DB: restored });
  assert.equal(login.status, 200);
  await assert.rejects(() => restore(target, download.data), /banco já tem/);
});

test('missing cron secret rejects access and unavailable production configuration returns a safe message', async t => {
  const response = await dispatch(new Request('https://test/api/cron/backup', { headers: { Authorization: 'Bearer undefined' } }), {});
  assert.equal(response.status, 401);
  const server = http.createServer(nodeHandler(() => { throw Error('secret connection details'); }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const result = await fetch(`http://127.0.0.1:${server.address().port}/api/health`);
  assert.equal(result.status, 503); assert.doesNotMatch(await result.text(), /secret connection details/);
});
