import { createClient } from '@libsql/client/web';

// Preserve the application's prepared statements and atomic batches on remote libSQL.
export function database(client) {
  const convert = result => ({
    results: result.rows.map(row => Object.fromEntries(Object.entries(row))),
    meta: { changes: result.rowsAffected }
  });
  function prepare(sql, args = []) {
    return {
      sql, args,
      bind(...values) { return prepare(sql, values); },
      async first() { return (await this.all()).results[0] ?? null; },
      async all() { return convert(await client.execute({ sql, args })); },
      async run() { return this.all(); }
    };
  }
  return {
    prepare,
    async batch(statements) {
      return (await client.batch(statements.map(({ sql, args }) => ({ sql, args })), 'write')).map(convert);
    },
    close() { client.close(); }
  };
}

export function productionClient(env = process.env) {
  if (!env.TURSO_DATABASE_URL?.startsWith('libsql://') || !env.TURSO_AUTH_TOKEN) {
    throw Object.assign(new Error('Configure TURSO_DATABASE_URL e TURSO_AUTH_TOKEN na Vercel.'), { status: 503 });
  }
  return createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN, intMode: 'number' });
}
