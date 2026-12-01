import * as blob from '@vercel/blob';
import { createHash } from 'node:crypto';

// Private Blob has no R2 customMetadata. Derive integrity metadata from actual bytes.
// A request-scoped cache avoids downloading the same immutable object more than once.
export function blobBucket(token, sdk = blob) {
  const cache = new Map();
  const missing = error => error?.name === 'BlobNotFoundError';
  async function read(key) {
    if (cache.has(key)) return cache.get(key);
    let result;
    try { result = await sdk.get(key, { token, access: 'private', useCache: false }); }
    catch (error) { if (missing(error)) return null; throw error; }
    if (!result) return null;
    if (result.statusCode !== 200 || !result.stream) throw Error('Falha ao ler o backup privado.');
    const bytes = new Uint8Array(await new Response(result.stream).arrayBuffer());
    const object = {
      size: bytes.length,
      customMetadata: { sha256: createHash('sha256').update(bytes).digest('hex') },
      arrayBuffer: async () => bytes.slice().buffer,
      text: async () => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
    };
    cache.set(key, object);
    return object;
  }
  return {
    get: read,
    head: read,
    async put(key, value, options = {}) {
      cache.delete(key);
      await sdk.put(key, value, {
        token, access: 'private', addRandomSuffix: false, allowOverwrite: false,
        contentType: options.httpMetadata?.contentType
      });
      return read(key);
    },
    async delete(key) { await sdk.del(key, { token }); cache.delete(key); }
  };
}
