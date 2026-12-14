import { App, roleLabels } from '/app.js';
import { getProductionRanking, productionInRange } from '/production-ranking.js?v=dates1';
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
 if (event.key === 'Escape') for (const menu of document.querySelectorAll('.user-actions-menu[open]')) {
  menu.open = false;
  menu.querySelector('.user-actions-trigger')?.focus({ preventScroll: true });
 }
});
function positionUserActionMenu(menu) {
 const trigger = menu.querySelector('.user-actions-trigger');
 const menuItems = menu.querySelector('.user-actions-popover');
 const rect = trigger.getBoundingClientRect();
 if (rect.bottom < 0 || rect.top > window.innerHeight) {
  menu.open = false;
  return;
 }
 const gutter = 8;
 const width = Math.min(300, window.innerWidth - gutter * 2);
 menuItems.style.width = `${width}px`;
 menuItems.style.maxHeight = `${Math.max(120, window.innerHeight - gutter * 2)}px`;
 const height = Math.min(menuItems.scrollHeight, window.innerHeight - gutter * 2);
 const below = window.innerHeight - rect.bottom - gutter;
 const above = rect.top - gutter;
 const top = below >= height + 8 || below >= above ? rect.bottom + 4 : Math.max(gutter, rect.top - height - 4);
 menuItems.style.left = `${Math.max(gutter, Math.min(rect.right - width, window.innerWidth - width - gutter))}px`;
 menuItems.style.top = `${top}px`;
}
function repositionOpenUserActionMenus(event) {
 if (event?.target?.closest?.('.user-actions-popover')) return;
 for (const menu of document.querySelectorAll('.user-actions-menu[open]')) positionUserActionMenu(menu);
}
window.addEventListener('resize', repositionOpenUserActionMenus);
document.addEventListener('scroll', repositionOpenUserActionMenus, true);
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
function renderProductionRanking(users, start, end, weekdaysOnly) {
 const { rows, total, leaders } = getProductionRanking(productionInRange(users, start, end, weekdaysOnly));
 const number = new Intl.NumberFormat('pt-BR');
 const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

 const teamGoal = 100000;
 const percent = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
 const goalProgress = (value, goal) => percent.format(value / goal * 100) + '%';
 const summary = document.getElementById('productionRankingSummary');
 summary.textContent = !rows.length ? 'Nenhum técnico de produção cadastrado.' : !start ? 'Ainda não há produção registrada.' : !total ? 'Não há valor de produção registrado neste período.' : leaders.length === 1 ? `Maior valor no período: ${leaders[0].name}, com ${currency.format(leaders[0].totalValue)}.` : `Empate no maior valor do período: ${leaders.map(user => user.name).join(', ')}, com ${currency.format(leaders[0].totalValue)} cada.`;
 const body = document.getElementById('productionRankingBody'); body.replaceChildren();
 for (const user of rows) {
  const row = document.createElement('tr');
  for (const value of [total ? `${user.position}º` : '—', `${user.name} (${user.username})${user.active ? '' : ' · Inativo'}`, currency.format(user.totalValue), number.format(user.total), '----']) {
   const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
  }
  body.append(row);
 }
 const footer = body.closest('table').createTFoot();
 footer.replaceChildren();
 const count = rows.reduce((sum, user) => sum + user.total, 0);
 const totals = footer.insertRow();
 totals.style.fontWeight = 'bold';
 const label = document.createElement('th');
 label.scope = 'row';
 label.colSpan = 2;
 label.textContent = '----';
 label.style.textAlign = 'center';
 label.setAttribute('aria-label', 'Total geral');
 totals.append(label);
 for (const value of [currency.format(total), number.format(count), goalProgress(total, teamGoal)]) {
  totals.insertCell().textContent = value;
 }
 document.getElementById('productionRankingTable').hidden = !rows.length || !start;
}
function updateProductionRanking(users) {
 const select = document.getElementById('productionRankingMonth');
 const previous = select.value;
 const months = [...new Set(users.filter(user => user.role === 'user').flatMap(user => (user.monthlyReports || []).map(report => report.key)).filter(key => /^\d{4}-(0[1-9]|1[0-2])$/.test(key)))].sort().reverse();
 select.replaceChildren();
 for (const key of months) {
  const option = document.createElement('option');
  option.value = key;
  option.textContent = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${key}-01T00:00:00Z`));
  select.append(option);
 }
 select.disabled = !months.length;
 if (months.includes(previous)) select.value = previous;
 const start = document.getElementById('rankingStart');
 const end = document.getElementById('rankingEnd');
 const weekdays = document.getElementById('rankingWeekdays');
 const reset = document.getElementById('rankingReset');
 const custom = new Option('Período personalizado', '');
 select.add(custom);
 for (const control of [start, end, weekdays, reset]) control.disabled = !months.length;
 function render() {
  let error = '';
  if (months.length) {
   if (!start.value || !end.value) error = 'Preencha as duas datas.';
   else if (start.value > end.value) error = 'A data final deve ser igual ou posterior à inicial.';
   else if (users.some(u => u.role === 'user' && !u.dailyReports)) error = 'Dados diários indisponíveis. Atualize o comparativo.';
  }
  if (error) {
   document.getElementById('productionRankingSummary').textContent = error;
   document.getElementById('productionRankingTable').hidden = true;
   return;
  }
  renderProductionRanking(users, start.value, end.value, weekdays.checked);
 }
 function fullMonth(key) {
  select.value = key;
  start.value = key ? key + '-01' : '';
  end.value = key ? new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5)), 0)).toISOString().slice(0, 10) : '';
  weekdays.checked = false;
  render();
 }
 function changeDates() {
  if (select.value) weekdays.checked = true;
  select.value = '';
  render();
 }
 start.oninput = end.oninput = changeDates;
 weekdays.onchange = () => { select.value = ''; render(); };
 select.onchange = () => {
  if (select.value) fullMonth(select.value);
  else { weekdays.checked = true; start.focus(); render(); }
 };
 reset.onclick = () => fullMonth(months.includes(start.value.slice(0, 7)) ? start.value.slice(0, 7) : months[0]);
 if (months.length && !previous && (start.value || end.value)) {
  select.value = '';
  render();
 } else fullMonth(select.value);
}
async function load() {
 const { users, monthlyBudgets } = await App.api('/api/users?monthlyBudgets=1');
 renderMonthlyBudgets(monthlyBudgets);
 updateProductionRanking(users);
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
  const trigger = document.createElement('summary'); trigger.className = 'user-actions-trigger'; trigger.setAttribute('aria-label', `Abrir ações de ${u.name}`); trigger.title = `Ações de ${u.name}`;
  const dots = document.createElement('span'); dots.setAttribute('aria-hidden', 'true'); dots.textContent = '⋯'; trigger.append(dots);
  const menuItems = document.createElement('div'); menuItems.className = 'user-actions-popover';
  const menuHeader = document.createElement('div'); menuHeader.className = 'user-actions-popover-header';
  const menuTitle = document.createElement('strong'); menuTitle.textContent = 'Ações da conta';
  const menuUser = document.createElement('span'); menuUser.textContent = u.name;
  menuHeader.append(menuTitle, menuUser); menuItems.append(menuHeader);
  const createGroup = label => {
   const group = document.createElement('section'); group.className = 'user-actions-group'; group.setAttribute('aria-label', label);
   const heading = document.createElement('h3'); heading.textContent = label; group.append(heading); menuItems.append(group); return group;
  };
  const addAction = (group, label, onclick, variant = '') => {
   const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
   if (variant) button.className = variant;
   button.onclick = onclick; group.append(button); return button;
  };
  menu.addEventListener('toggle', () => {
   if (!menu.open) return;
   for (const other of document.querySelectorAll('.user-actions-menu[open]')) if (other !== menu) other.open = false;
   positionUserActionMenu(menu);
   menuItems.querySelector('button')?.focus({ preventScroll: true });
  });
  menu.addEventListener('click', event => {
   if (!event.target.closest('button')) return;
   menu.open = false;
   trigger.focus({ preventScroll: true });
  }, true);
  const accessGroup = createGroup('Acesso');
  addAction(accessGroup, 'Redefinir senha', () => resetPassword(u));
  if (App.user?.role === 'admin' && u.role === 'user') {
   addAction(accessGroup, 'Editar login', () => editLogin(u));
  }
  if (App.user?.role === 'admin' && u.id !== App.user.id) {
   const profileGroup = createGroup('Perfil e situação');
   const roleActions = { user: 'Tornar técnico', admin: 'Tornar administrador', refused: 'Permitir cadastro de recusadas' };
   for (const [role, label] of Object.entries(roleActions)) {
    if (role === u.role) continue;
    addAction(profileGroup, label, () => { if (confirm(`Alterar o perfil de ${u.name} para ${roleLabels[role]}?`)) action(u, { role }); });
   }
   addAction(profileGroup, u.active ? 'Desativar acesso' : 'Reativar acesso', () => {
    if (confirm(`${u.active ? 'Desativar' : 'Reativar'} o acesso de ${u.name}? Os dados serão preservados.`)) action(u, { active: !u.active });
   });
   const criticalGroup = createGroup('Ação permanente');
   addAction(criticalGroup, u.role === 'user' ? 'Excluir técnico' : 'Excluir usuário', event => deleteUser(u, event.currentTarget), 'danger');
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
