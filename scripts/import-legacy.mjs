import fs from 'node:fs';

try {
  const filename = process.argv[2];
  if (!filename || !process.env.APP_URL || !process.env.BOOTSTRAP_TOKEN) throw Error('Uso: defina APP_URL e BOOTSTRAP_TOKEN em .env.local e execute npm run import:legacy -- "caminho/data.json" antes de criar o administrador.');
  const url = new URL(process.env.APP_URL);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw Error('O endereço publicado precisa usar HTTPS.');
  const data = JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
  if (!Array.isArray(data.records) || !Array.isArray(data.archivedRecords)) throw Error('Arquivo inválido. Use o data.json da versão local.');
  const response = await fetch(new URL('/api/auth/setup/import', url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: url.origin },
    body: JSON.stringify({ token: process.env.BOOTSTRAP_TOKEN, data })
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Falha na importação.');
  console.log('Produção anterior preparada. Crie agora o administrador pelo link de configuração.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
