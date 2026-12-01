import { App } from '/app.js';
const message = document.getElementById('backupMessage');
const labels = { automatic: 'Automático', daily: 'Diário', manual: 'Manual' };
async function download(copy, button, path = '/api/backups/' + encodeURIComponent(copy.id), filename = 'backup-producao-' + copy.createdAt.slice(0, 10) + '-' + copy.id + '.json') {
  button.disabled = true;
  try {
    const response = await App.api(path, { raw: true });
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    message.className = 'message success'; message.textContent = 'Download do backup iniciado.';
  } catch (error) { message.className = 'message error'; message.textContent = error.message; }
  finally { button.disabled = false; }
}
async function showFiles(copy, button) {
  button.disabled = true;
  try {
    const { files } = await App.api('/api/backups/' + encodeURIComponent(copy.id) + '/files');
    const users = new Map();
    for (const file of files) { if (!users.has(file.userId)) users.set(file.userId, []); users.get(file.userId).push(file); }
    const body = document.getElementById('filesBody'); body.replaceChildren();
    for (const group of users.values()) {
      const first = group[0], row = document.createElement('tr'), name = document.createElement('td'), folder = document.createElement('td');
      name.textContent = first.name + ' (' + first.username + ')';
      const code = document.createElement('code'); code.textContent = first.folder.slice(0, first.folder.lastIndexOf('/')); code.style.overflowWrap = 'anywhere'; folder.append(code); row.append(name, folder);
      for (const category of ['planilha', 'relatorio']) {
        const cell = document.createElement('td'), file = group.find(f => f.category === category);
        if (file) { const get = document.createElement('button'); get.className = 'secondary'; get.textContent = category === 'planilha' ? 'Baixar CSV' : 'Baixar relatório'; get.onclick = () => download(copy, get, '/api/backup-files/' + encodeURIComponent(file.id), file.filename); cell.append(get); }
        else cell.textContent = 'Indisponível';
        row.append(cell);
      }
      body.append(row);
    }
    if (!files.length) { const row = document.createElement('tr'), cell = document.createElement('td'); cell.colSpan = 4; cell.textContent = 'Cópia antiga: use o arquivo completo JSON. Novas cópias incluem as pastas por técnico.'; row.append(cell); body.append(row); }
    document.getElementById('filesDate').textContent = 'Cópia de ' + new Date(copy.createdAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    document.getElementById('filesPanel').hidden = false;
    document.getElementById('filesPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    const cell = document.createElement('td'), box = document.createElement('div'); box.className = 'actions';
    const button = document.createElement('button'); button.textContent = 'Cópia completa JSON'; button.className = 'secondary'; button.onclick = () => download(copy, button); box.append(button);
    const folders = document.createElement('button'); folders.textContent = 'Planilhas e relatórios'; folders.className = 'secondary'; folders.onclick = () => showFiles(copy, folders); box.append(folders); cell.append(box); row.append(cell); body.append(row);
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
