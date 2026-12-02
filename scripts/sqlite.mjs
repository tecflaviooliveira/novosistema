import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
export function localDatabase(filename = ':memory:') {
  const sqlite = new DatabaseSync(filename);
  sqlite.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 10000;');
  sqlite.exec('CREATE TABLE IF NOT EXISTS __local_migrations (name TEXT PRIMARY KEY)');
  if (sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'users'").get()) sqlite.prepare('INSERT OR IGNORE INTO __local_migrations (name) VALUES (?)').run('0000_users.sql');
  for (const name of fs.readdirSync(new URL('../drizzle/', import.meta.url)).filter(n => n.endsWith('.sql')).sort()) {
    if (sqlite.prepare('SELECT name FROM __local_migrations WHERE name = ?').get(name)) continue;
    sqlite.exec('BEGIN');
    try { sqlite.exec(fs.readFileSync(new URL('../drizzle/' + name, import.meta.url), 'utf8')); sqlite.prepare('INSERT INTO __local_migrations (name) VALUES (?)').run(name); sqlite.exec('COMMIT'); } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  }
  function prepare(sql) {
    let values = [];
    return {
      bind(...args) { values = args; return this; },
      async first() { return sqlite.prepare(sql).get(...values) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...values) }; },
      run() { if (/^\s*SELECT\b/i.test(sql)) return { results: sqlite.prepare(sql).all(...values), meta: { changes: 0 } }; const result = sqlite.prepare(sql).run(...values); return { meta: { changes: Number(result.changes) } }; }
    };
  }
  return { prepare, async batch(statements) { sqlite.exec('BEGIN'); try { const results = statements.map(s => s.run()); sqlite.exec('COMMIT'); return results; } catch(e) { sqlite.exec('ROLLBACK'); throw e; } }, close: () => sqlite.close() };
}
