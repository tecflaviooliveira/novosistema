import { timingSafeEqual } from 'node:crypto';
import { handleApi } from '../worker/api.mjs';
import { createBackup, downloadBackup, listBackupFiles, downloadBackupFile } from '../worker/backups.mjs';

const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
function authorized(request, secret) {
  if (!secret) return false;
  const expected = Buffer.from('Bearer ' + secret);
  const provided = Buffer.from(request.headers.get('Authorization') || '');
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

export async function dispatch(request, env) {
  const path = new URL(request.url).pathname;
  if (path === '/api/cron/backup') {
    if (request.method !== 'GET') return json({ error: 'Método não permitido.' }, 405);
    if (!authorized(request, env.CRON_SECRET)) return json({ error: 'Acesso não autorizado.' }, 401);
    try {
      const copy = await createBackup(env, 'daily');
      const saved = await (await downloadBackup(env, copy.id)).json();
      if (saved.users.length !== copy.accounts || saved.userData.length !== copy.accounts) throw Error('Backup incompleto.');
      const { files } = await listBackupFiles(env, copy.id);
      if (files.length !== copy.accounts * 2) throw Error('Arquivos por técnico incompletos.');
      for (const file of files) {
        const response = await downloadBackupFile(env, file.id);
        if (!response.ok) throw Error('Falha ao verificar arquivo do backup.');
      }
      return json({ ok: true, verified: true, backup: copy });
    } catch {
      console.error('Falha na rotina diária de backup. Confira banco e armazenamento.');
      return json({ error: 'A cópia diária não pôde ser confirmada.' }, 503);
    }
  }
  // The old scheduler uses credentials specific to the previous hosting provider.
  if (path === '/api/backup-job' || path === '/api/backup-job/instructions') {
    return json({ error: 'Nesta versão, o agendamento usa /api/cron/backup na Vercel.' }, 410);
  }
  return handleApi(request, env);
}
