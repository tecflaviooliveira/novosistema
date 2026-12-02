import { App, roleLabels } from '/app.js';
import { getProductionRanking } from '/production-ranking.js';
import { renderMonthlyBudgets } from '/monthly-budgets.js';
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
document.addEventListener('click', event => {
 for (const menu of document.querySelectorAll('.user-actions-menu[open]')) if (!menu.contains(event.target)) menu.open = false;
});
document.addEventListener('keydown', event => {
 if (event.key === 'Escape') for (const menu of document.querySelectorAll('.user-actions-menu[open]')) menu.open = false;
});
const action = async (user, change) => { try { await App.api('/api/users/' + encodeURIComponent(user.id), { method: 'PATCH', body: JSON.stringify(change) }); await load(); message.className = 'message success'; message.textContent = 'Usuário atualizado.'; } catch(e) { message.className = 'message error'; message.textContent = e.message; } };
function resetPassword(user) {
 const dialog = document.createElement('dialog');
 dialog.innerHTML = '<form><h2>Redefinir senha</h2><p></p><label>Nova senha<input name="password" type="password" autocomplete="new-password" maxlength="8" required></label><p class="muted">As sessões atuais dessa conta serão encerradas.</p><div class="message error" role="status"></div><div class="dialog-actions"><button type="button" class="secondary">Cancelar</button><button type="submit">Redefinir</button></div></form>';
 dialog.querySelector('p').textContent = user.name;
 dialog.querySelector('[type=button]').onclick = () => dialog.close(); dialog.onclose = () => dialog.remove();
 dialog.querySelector('form').onsubmit = async e => { e.preventDefault(); const btn = dialog.querySelector('[type=submit]'); btn.disabled = true; try { await App.api('/api/users/' + encodeURIComponent(user.id), { method: 'PATCH', body: JSON.stringify({ password: new FormData(e.target).get('password') }) }); dialog.close(); message.textContent = 'Senha redefinida.'; } catch(error) { dialog.querySelector('.message').textContent = error.message; } finally { btn.disabled = false; } };
 document.body.append(dialog); dialog.showModal();
}
function showAccountChange(text, backup) {
 message.className = backup?.ok === false ? 'message error' : 'message success';
 message.textContent = backup?.ok === false ? `${text} ${backup.error}` : text;
}

function editLogin(user) {
 const dialog = document.createElement('dialog');
 dialog.setAttribute('aria-labelledby', 'editLoginTitle');
 dialog.innerHTML = `<form>
  <h2 id="editLoginTitle">Editar login</h2>
  <label>Novo login<input name="username" autocomplete="off" autocapitalize="none" spellcheck="false" pattern="[a-zA-Z0-9._@\\-]{3,80}" maxlength="80" required autofocus></label>
  <p class="muted">O nome e a senha continuam os mesmos.</p>
  <div class="message error" role="status"></div>
  <div class="dialog-actions">
   <button type="button" class="secondary">Cancelar</button>
   <button type="submit">Salvar login</button>
  </div>
 </form>`;
 const form = dialog.querySelector('form');
 const input = form.elements.username;
 const submit = form.querySelector('[type=submit]');
 const cancel = form.querySelector('[type=button]');
 const feedback = form.querySelector('.message');
 input.value = user.username;
 cancel.onclick = () => dialog.close();
 dialog.onclose = () => dialog.remove();
 dialog.oncancel = event => { if (submit.disabled) event.preventDefault(); };
 form.onsubmit = async event => {
  event.preventDefault();
  const username = input.value.trim().toLowerCase();
  if (!username) {
   feedback.textContent = 'Informe o login.';
   input.focus();
   return;
  }
  if (username === user.username) {
   dialog.close();
   return;
  }
  submit.disabled = cancel.disabled = input.disabled = true;
  feedback.textContent = '';
  try {
   const { backup } = await App.api('/api/users/' + encodeURIComponent(user.id), {
    method: 'PATCH',
    body: JSON.stringify({ username })
   });
   dialog.close();
   await refreshAfterAccountChange('Login atualizado.', backup);
  } catch (error) {
   feedback.textContent = error.message;
  } finally {
   submit.disabled = cancel.disabled = input.disabled = false;
  }
 };
 document.body.append(dialog);
 dialog.showModal();
}

async function refreshAfterAccountChange(text, backup) {
 try {
  await load();
 } catch {
  text += ' Recarregue a página para atualizar a lista.';
 }
 showAccountChange(text, backup);
}

async function deleteUser(user, button) {
 if (App.user?.role !== 'admin' || user.id === App.user.id) return;
 const account = user.role === 'user' ? 'o técnico' : 'o usuário';
 if (!confirm(`Excluir ${account} ${user.name}? A conta perderá o acesso e a produção e as O.S. recusadas vinculadas serão removidas. O sistema faz uma cópia de segurança antes da exclusão quando o armazenamento de backups está configurado.`)) return;
 button.disabled = true;
 try {
  const { backup } = await App.api('/api/users/' + encodeURIComponent(user.id), { method: 'DELETE' });
  await refreshAfterAccountChange(`${user.name} foi excluído da equipe.`, backup);
 } catch (error) {
  message.className = 'message error';
  message.textContent = error.message;
 } finally {
  button.disabled = false;
 }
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
 const { users, monthlyBudgets } = await App.api('/api/users?monthlyBudgets=1');
 renderMonthlyBudgets(monthlyBudgets);
 renderProductionRanking(users);
 document.getElementById('userCount').textContent = users.filter(user => user.role === 'user').length;
 document.getElementById('totalCount').textContent = users.reduce((s, u) => s + u.total, 0);
 const body = document.getElementById('usersBody'); body.replaceChildren();
 for (const u of users) {
  const row = document.createElement('tr');
  for (const value of [u.name + ' (' + u.username + ')', roleLabels[u.role], u.active ? 'Ativo' : 'Inativo', u.total, u.refusedTotal]) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
  const actions = document.createElement('td'); const box = document.createElement('div'); box.className = 'actions';
  if (u.role !== 'refused') {
   const report = document.createElement('a'); report.className = 'button secondary'; report.textContent = 'Ver produção'; report.href = '/relatorio-producao.html?userId=' + encodeURIComponent(u.id); box.append(report);
  }
  const menu = document.createElement('details'); menu.className = 'user-actions-menu';
  const trigger = document.createElement('summary'); trigger.className = 'user-actions-trigger'; trigger.setAttribute('aria-label', `Ações de ${u.name}`); trigger.title = `Ações de ${u.name}`;
  const dots = document.createElement('span'); dots.setAttribute('aria-hidden', 'true'); dots.textContent = '⋯'; trigger.append(dots);
  const menuItems = document.createElement('div'); menuItems.className = 'user-actions-popover';
  menu.addEventListener('toggle', () => {
   if (!menu.open) return;
   const rect = trigger.getBoundingClientRect();
   const width = Math.min(240, window.innerWidth - 16);
   menuItems.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`;
   const height = menuItems.scrollHeight;
   menuItems.style.top = `${rect.bottom + height + 8 <= window.innerHeight ? rect.bottom + 4 : Math.max(8, rect.top - height - 4)}px`;
  });
  menu.addEventListener('click', event => { if (event.target.closest('button')) menu.open = false; });
  const reset = document.createElement('button'); reset.type = 'button'; reset.textContent = 'Redefinir senha'; reset.onclick = () => resetPassword(u); menuItems.append(reset);
  if (App.user?.role === 'admin' && u.role === 'user') {
   const edit = document.createElement('button'); edit.type = 'button'; edit.textContent = 'Editar login'; edit.onclick = () => editLogin(u); menuItems.append(edit);
  }
  if (App.user?.role === 'admin' && u.id !== App.user.id) {
   const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = u.role === 'user' ? 'Excluir técnico' : 'Excluir usuário'; remove.onclick = () => deleteUser(u, remove); menuItems.append(remove);
   const roleActions = { user: 'Tornar técnico', admin: 'Tornar administrador', refused: 'Permitir cadastro de recusadas' };
   for (const [role, label] of Object.entries(roleActions)) {
    if (role === u.role) continue;
    const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
    button.onclick = () => { if (confirm(`Alterar o perfil de ${u.name} para ${roleLabels[role]}?`)) action(u, { role }); };
    menuItems.append(button);
   }
   const toggle = document.createElement('button'); toggle.type = 'button'; toggle.textContent = u.active ? 'Desativar' : 'Reativar'; toggle.onclick = () => { if (confirm(`${u.active ? 'Desativar' : 'Reativar'} o acesso de ${u.name}? Os dados serão preservados.`)) action(u, { active: !u.active }); }; menuItems.append(toggle);
  }
  menu.append(trigger, menuItems); box.append(menu);
  actions.append(box); row.append(actions); body.append(row);
 }
}
try {
 await App.ready(); if (App.user.role !== 'admin') location.replace('/painel.html');
 else { selectAdminSection(); document.getElementById('adminContent').hidden = false; await load(); }
} catch(e) {
 App.status(e.message, true);
 document.getElementById('monthlyBudgetsStatus').textContent = 'Não foi possível carregar os orçamentos.';
}
document.getElementById('createUser').onsubmit = async e => {
 e.preventDefault(); const btn = e.target.querySelector('[type=submit]'), msg = document.getElementById('createMessage'); btn.disabled = true; msg.textContent = '';
 try { const { user } = await App.api('/api/users', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.target))) }); e.target.reset(); msg.className = 'message success'; msg.textContent = `${user.name} cadastrado com o perfil ${roleLabels[user.role]}.`; await load(); } catch(error) { msg.className = 'message error'; msg.textContent = error.message; } finally { btn.disabled = false; }
};
document.getElementById('refreshProductionRanking').onclick = async event => {
 const button = event.currentTarget; button.disabled = true;
 try { await load(); message.textContent = ''; }
 catch(error) { App.status(error.message, true); }
 finally { button.disabled = false; }
};
