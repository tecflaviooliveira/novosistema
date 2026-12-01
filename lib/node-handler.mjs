import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dispatch } from './dispatch.mjs';

const MAX_BODY = 1500000;
export function nodeHandler(environment) {
  return async (req, res) => {
    try {
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) for (const item of value) headers.append(name, item);
        else if (value !== undefined) headers.set(name, value);
      }
      // Vercel normalizes these proxy headers at the edge. Discard caller CF headers.
      headers.delete('CF-Connecting-IP');
      headers.set('CF-Connecting-IP', String(req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim());
      const protocol = req.headers['x-forwarded-proto'] === 'http' ? 'http' : 'https';
      const url = new URL(req.url, `${protocol}://${req.headers.host}`);
      let body;
      if (!['GET', 'HEAD'].includes(req.method)) {
        if (Number(req.headers['content-length']) > MAX_BODY) throw Object.assign(Error('Dados excedem o limite permitido.'), { status: 413 });
        let parsed;
        try { parsed = req.body; }
        catch { throw Object.assign(Error('JSON inválido.'), { status: 400 }); }
        if (parsed !== undefined) {
          body = Buffer.isBuffer(parsed) ? parsed : Buffer.from(typeof parsed === 'string' ? parsed : JSON.stringify(parsed));
        } else {
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += Buffer.byteLength(chunk);
            if (size > MAX_BODY) throw Object.assign(Error('Dados excedem o limite permitido.'), { status: 413 });
            chunks.push(Buffer.from(chunk));
          }
          body = Buffer.concat(chunks);
        }
        if (body.length > MAX_BODY) throw Object.assign(Error('Dados excedem o limite permitido.'), { status: 413 });
      }
      const response = await dispatch(new Request(url, { method: req.method, headers, ...(body ? { body } : {}) }), environment());
      res.statusCode = response.status;
      response.headers.forEach((value, name) => res.setHeader(name, value));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (response.body && req.method !== 'HEAD') await pipeline(Readable.fromWeb(response.body), res);
      else res.end();
    } catch (error) {
      if (res.headersSent) { res.destroy(); return; }
      res.statusCode = error.status || 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ error: error.status ? error.message : 'Servidor indisponível. Confira o banco, as migrações e o armazenamento.' }));
    }
  };
}
