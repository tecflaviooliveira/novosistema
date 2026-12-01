import { App } from '/app.js';
import { getProductionRanking } from '/production-ranking.js';
const message = document.getElementById('usersMessage');
function selectAdminSection() {
 const cadastros = location.hash === '#cadastros';
 document.getElementById('panelProducao').hidden = cadastros;
 document.getElementById('panelCadastros').hidden = !cadastros;
 for (const link of document.querySelectorAll('[data-admin-view]')) {
  if (link.dataset.adminView === (cadastros ? 'cadastros' : 'producao')) link.setAttribute('aria-current', 'page');
  else link.removeAttribute('aria-current');
 }
}
selectAdminSection();
window.addEventListener('hashchange', selectAdminSection);
const action = async (user, change) => { try { await App.api('/api/users/' + encodeURIComponent(user.id), { method: 'PATCH', body: JSON.stringify(change) }); await load(); message.className = 'message success'; message.textContent = 'Técnico atualizado.'; } catch(e) { message.className = 'message error'; message.textContent = e.message; } };
function resetPassword(user) {
 const dialog = document.createElement('dialog');
 dialog.innerHTML = '<form><h2>Redefinir senha</h2><p></p><label>Nova senha<input name="password" type="password" autocomplete="new-password" maxlength="8" required></label><p class="muted">As sessões atuais desse técnico serão encerradas.</p><div class="message error" role="status"></div><div class="dialog-actions"><button type="button" class="secondary">Cancelar</button><button type="submit">Redefinir</button></div></form>';
 dialog.querySelector('p').textContent = user.name;
 dialog.querySelector('[type=button]').onclick = () => dialog.close(); dialog.onclose = () => dialog.remove();
 dialog.querySelector('form').onsubmit = async e => { e.preventDefault(); const btn = dialog.querySelector('[type=submit]'); btn.disabled = true; try { await App.api('/api/users/' + encodeURIComponent(user.id), { method: 'PATCH', body: JSON.stringify({ password: new FormData(e.target).get('password') }) }); dialog.close(); message.textContent = 'Senha redefinida.'; } catch(error) { dialog.querySelector('.message').textContent = error.message; } finally { btn.disabled = false; } };
 document.body.append(dialog); dialog.showModal();
}
function editUsername(user) {
 const dialog = document.createElement('dialog');
 dialog.innerHTML = '<form><h2>Editar nome de usuário</h2><label>Novo nome de usuário<input name="username" autocomplete="off" autocapitalize="none" spellcheck="false" minlength="3" maxlength="80" pattern="[a-zA-Z0-9._@-]{3,80}" required></label><p class="muted">Use de 3 a 80 caracteres: letras, números, ponto, @, hífen ou sublinhado.</p><div class="message error" role="status"></div><div class="dialog-actions"><button type="button" class="secondary">Cancelar</button><button type="submit">Salvar nome de usuário</button></div></form>';
 const input = dialog.querySelector('[name=username]'); input.value = user.username;
 dialog.querySelector('[type=button]').onclick = () => dialog.close(); dialog.onclose = () => dialog.remove();
 dialog.querySelector('form').onsubmit = async e => { e.preventDefault(); const btn = dialog.querySelector('[type=submit]'); btn.disabled = true; try { await App.api('/api/users/' + encodeURIComponent(user.id), { method: 'PATCH', body: JSON.stringify({ username: new FormData(e.target).get('username') }) }); dialog.close(); await load(); message.className = 'message success'; message.textContent = 'Nome de usuário atualizado.'; } catch(error) { dialog.querySelector('.message').textContent = error.message; } finally { btn.disabled = false; } };
 document.body.append(dialog); dialog.showModal();
}
function renderProductionRanking(users) {
 const { rows, total, leaders } = getProductionRanking(users);
 const number = new Intl.NumberFormat('pt-BR');
 const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
 const percent = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
 const summary = document.getElementById('productionRankingSummary');
 summary.textContent = !rows.length ? 'Nenhum técnico de produção cadastrado.' : !total ? 'Ainda não há valor de produção registrado pelos técnicos.' : leaders.length === 1 ? `Maior valor de produção: ${leaders[0].name}, com ${currency.format(leaders[0].totalValue)}.` : `Empate no maior valor de produção: ${leaders.map(user => user.name).join(', ')}, com ${currency.format(leaders[0].totalValue)} cada.`;
 const body = document.getElementById('productionRankingBody'); body.replaceChildren();
 for (const user of rows) {
  const row = document.createElement('tr');
  for (const value of [total ? `${user.position}º` : '—', `${user.name} (${user.username})${user.active ? '' : ' · Inativo'}`, currency.format(user.totalValue), number.format(user.total), `${percent.format(user.share)}%`]) {
   const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
  }
  body.append(row);
 }
 document.getElementById('productionRankingTable').hidden = !rows.length;
}
async function load() {
 const { users } = await App.api('/api/users');
 renderProductionRanking(users);
 document.getElementById('userCount').textContent = users.filter(user => user.role === 'user').length;
 document.getElementById('totalCount').textContent = users.reduce((s, u) => s + u.total, 0);
 const body = document.getElementById('usersBody'); body.replaceChildren();
 for (const u of users) {
  const row = document.createElement('tr');
  for (const value of [u.name + ' (' + u.username + ')', u.role === 'admin' ? 'Administrador' : 'Técnico', u.active ? 'Ativo' : 'Inativo', u.total]) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
  const actions = document.createElement('td'); const box = document.createElement('div'); box.className = 'actions';
  const report = document.createElement('a'); report.className = 'button secondary'; report.textContent = 'Ver produção'; report.href = '/relatorio-producao.html?userId=' + encodeURIComponent(u.id); box.append(report);
  const reset = document.createElement('button'); reset.className = 'secondary'; reset.textContent = 'Redefinir senha'; reset.onclick = () => resetPassword(u); box.append(reset);
  const editUsernameButton = document.createElement('button'); editUsernameButton.className = 'secondary'; editUsernameButton.textContent = 'Editar nome de usuário'; editUsernameButton.onclick = () => editUsername(u); box.append(editUsernameButton);
  if (u.id !== App.user.id) {
   const role = document.createElement('button'); role.className = 'secondary'; role.textContent = u.role === 'admin' ? 'Tornar técnico' : 'Tornar administrador'; role.onclick = () => { if (confirm(`Alterar o perfil de ${u.name}?`)) action(u, { role: u.role === 'admin' ? 'user' : 'admin' }); }; box.append(role);
   const toggle = document.createElement('button'); toggle.className = 'secondary'; toggle.textContent = u.active ? 'Desativar' : 'Reativar'; toggle.onclick = () => { if (confirm(`${u.active ? 'Desativar' : 'Reativar'} o acesso de ${u.name}? Os dados serão preservados.`)) action(u, { active: !u.active }); }; box.append(toggle);
  }
  actions.append(box); row.append(actions); body.append(row);
 }
}
try {
 await App.ready(); if (App.user.role !== 'admin') location.replace('/painel.html');
 else { selectAdminSection(); document.getElementById('adminContent').hidden = false; await load(); }
} catch(e) { App.status(e.message, true); }
document.getElementById('createUser').onsubmit = async e => {
 e.preventDefault(); const btn = e.target.querySelector('[type=submit]'), msg = document.getElementById('createMessage'); btn.disabled = true; msg.textContent = '';
 try { await App.api('/api/users', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.target))) }); e.target.reset(); msg.className = 'message success'; msg.textContent = 'Técnico cadastrado com produção separada.'; await load(); } catch(error) { msg.className = 'message error'; msg.textContent = error.message; } finally { btn.disabled = false; }
};
document.getElementById('refreshProductionRanking').onclick = async event => {
 const button = event.currentTarget; button.disabled = true;
 try { await load(); message.textContent = ''; }
 catch(error) { App.status(error.message, true); }
 finally { button.disabled = false; }
};
