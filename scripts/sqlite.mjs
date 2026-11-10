import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
export function localDatabase(filename = ':memory:') {
  const sqlite = new DatabaseSync(filename);
  sqlite.exec('PRAGMA foreign_keys = ON;');
  if (!sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'users'").get()) sqlite.exec(fs.readFileSync(new URL('../drizzle/0000_users.sql', import.meta.url), 'utf8'));
  function prepare(sql) {
    let values = [];
    return {
      bind(...args) { values = args; return this; },
      async first() { return sqlite.prepare(sql).get(...values) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...values) }; },
      run() { const result = sqlite.prepare(sql).run(...values); return { meta: { changes: Number(result.changes) } }; }
    };
  }
  return { prepare, async batch(statements) { sqlite.exec('BEGIN'); try { const results = statements.map(s => s.run()); sqlite.exec('COMMIT'); return results; } catch(e) { sqlite.exec('ROLLBACK'); throw e; } }, close: () => sqlite.close() };
}
