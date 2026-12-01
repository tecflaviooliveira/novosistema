import { dispatch } from '../lib/dispatch.mjs';
export function createHandler(assets) {
  return async (request, env) => {
    const url = new URL(request.url);
    let response;
    if (url.pathname.startsWith('/api/')) response = await dispatch(request, env);
    else if (url.pathname === '/' || url.pathname === '/index.html') response = new Response(null, { status: 303, headers: { Location: '/login.html' } });
    else if (request.method !== 'GET' && request.method !== 'HEAD') response = new Response('Método não permitido', { status: 405 });
    else {
      const route = url.pathname === '/painel.html' ? '/index.html' : url.pathname;
      const content = assets[route];
      response = content === undefined ? new Response('Página não encontrada', { status: 404 }) : new Response(request.method === 'HEAD' ? null : content, { headers: { 'Content-Type': route.endsWith('.js') ? 'text/javascript; charset=utf-8' : route.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/html; charset=utf-8' } });
    }
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set('Referrer-Policy', 'same-origin');
    response.headers.set('X-Frame-Options', 'SAMEORIGIN');
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (url.protocol === 'https:') response.headers.set('Strict-Transport-Security', 'max-age=31536000');
    return response;
  };
}
