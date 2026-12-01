import { database, productionClient } from './database.mjs';
import { blobBucket } from './blob-bucket.mjs';

let db;
export function productionEnvironment(values = process.env) {
  db ??= database(productionClient(values));
  if (!values.BLOB_READ_WRITE_TOKEN) {
    throw Object.assign(new Error('Conecte um armazenamento Vercel Blob privado ao projeto.'), { status: 503 });
  }
  return {
    DB: db,
    BUCKET: blobBucket(values.BLOB_READ_WRITE_TOKEN),
    BACKUPS_REQUIRED: '1',
    BOOTSTRAP_TOKEN: values.BOOTSTRAP_TOKEN,
    CRON_SECRET: values.CRON_SECRET
  };
}
