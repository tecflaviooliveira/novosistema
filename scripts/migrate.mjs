import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { productionClient } from '../lib/database.mjs';

export async function migrate(client) {
  await client.execute('CREATE TABLE IF NOT EXISTS __web_migrations (name TEXT PRIMARY KEY)');
  for (const name of fs.readdirSync(new URL('../drizzle/', import.meta.url)).filter(n => n.endsWith('.sql')).sort()) {
    const transaction = await client.transaction('write');
    try {
      const done = await transaction.execute({ sql: 'SELECT name FROM __web_migrations WHERE name = ?', args: [name] });
      if (!done.rows.length) {
        const sql = fs.readFileSync(new URL('../drizzle/' + name, import.meta.url), 'utf8');
        for (const statement of sql.split('--> statement-breakpoint').map(s => s.trim()).filter(Boolean)) {
          // Each migration segment contains one SQL statement.
          await transaction.execute(statement);
        }
        await transaction.execute({ sql: 'INSERT INTO __web_migrations (name) VALUES (?)', args: [name] });
      }
      await transaction.commit();
    } catch (error) { await transaction.rollback(); throw error; }
    finally { transaction.close(); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let client;
  try { client = productionClient(); await migrate(client); console.log('Banco preparado. As migrações preservam os dados existentes.'); }
  catch { console.error('Falha ao preparar o banco. Confira TURSO_DATABASE_URL, TURSO_AUTH_TOKEN e a conexão.'); process.exitCode = 1; }
  finally { client?.close(); }
}
