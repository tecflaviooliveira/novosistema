import { App } from '/app.js';
const message = document.getElementById('backupMessage');
const labels = { automatic: 'Automático', daily: 'Diário', manual: 'Manual' };
async function download(copy, button) {
  button.disabled = true;
  try {
    const response = await App.api('/api/backups/' + encodeURIComponent(copy.id), { raw: true });
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = 'backup-producao-' + copy.createdAt.slice(0, 10) + '-' + copy.id + '.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    message.className = 'message success'; message.textContent = 'Download do backup iniciado.';
  } catch (error) { message.className = 'message error'; message.textContent = error.message; }
  finally { button.disabled = false; }
}
async function load() {
  const result = await App.api('/api/backups');
  document.getElementById('backupStatus').textContent = result.enabled ? 'Armazenamento de backups ativo. Todas as contas são incluídas em cada cópia.' : 'O armazenamento de backups está indisponível.';
  const body = document.getElementById('backupsBody'); body.replaceChildren();
  for (const copy of result.items) {
    const row = document.createElement('tr');
    for (const text of [new Date(copy.createdAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }), labels[copy.kind] || copy.kind, copy.accounts, copy.records, Math.max(1, Math.ceil(copy.bytes / 1024)) + ' KB']) { const cell = document.createElement('td'); cell.textContent = text; row.append(cell); }
    const cell = document.createElement('td'), button = document.createElement('button'); button.textContent = 'Baixar JSON'; button.className = 'secondary'; button.onclick = () => download(copy, button); cell.append(button); row.append(cell); body.append(row);
  }
  if (!result.items.length) { const row = document.createElement('tr'), cell = document.createElement('td'); cell.colSpan = 6; cell.textContent = 'Ainda não há cópias disponíveis.'; row.append(cell); body.append(row); }
}
document.getElementById('createBackup').onclick = async event => {
  event.target.disabled = true; message.textContent = 'Criando e verificando o backup de todas as contas...';
  try { const { copy } = await App.api('/api/backups', { method: 'POST', body: '{}' }); await load(); message.className = 'message success'; message.textContent = `Backup criado: ${copy.accounts} conta(s) e ${copy.records} O.S.`; }
  catch (error) { message.className = 'message error'; message.textContent = error.message; }
  finally { event.target.disabled = false; }
};
document.getElementById('refreshBackups').onclick = () => load().catch(error => { message.textContent = error.message; });
try { await App.ready(); if (App.user.role !== 'admin') location.replace('/painel.html'); else { document.getElementById('backupContent').hidden = false; await load(); } } catch (error) { App.status(error.message, true); }
