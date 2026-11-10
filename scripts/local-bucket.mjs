import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
export function localBucket(directory) {
  fs.mkdirSync(directory, { recursive: true });
  const file = key => path.join(directory, createHash('sha256').update(key).digest('hex'));
  const head = async key => { try { return { size: fs.statSync(file(key) + '.json').size, ...JSON.parse(fs.readFileSync(file(key) + '.meta', 'utf8')) }; } catch { return null; } };
  return {
    head,
    async get(key) { const metadata = await head(key); if (!metadata) return null; return { ...metadata, text: async () => fs.readFileSync(file(key) + '.json', 'utf8'), arrayBuffer: async () => Uint8Array.from(fs.readFileSync(file(key) + '.json')).buffer }; },
    async put(key, value, metadata = {}) { fs.writeFileSync(file(key) + '.json', value); fs.writeFileSync(file(key) + '.meta', JSON.stringify(metadata)); return head(key); },
    async delete(key) { for (const ext of ['.json', '.meta']) { try { fs.unlinkSync(file(key) + ext); } catch (error) { if (error.code !== 'ENOENT') throw error; } } }
  };
}
