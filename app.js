export const roleLabels = { admin: 'Administrador', user: 'Técnico', refused: 'Cadastro de recusadas' };
export const refusalReportHash = '#recusadas';

export const App = {
  sessionKey: 'producao-tab-session',
  user: null,
  revision: 0,
  conflicted: false,
  dirty: false,
  editGeneration: 0,
  backupWarning: null,
  async api(url, options = {}) {
    let sessionToken = null;
    try { sessionToken = sessionStorage.getItem(this.sessionKey); } catch {}
    const response = await fetch(url, { credentials: 'same-origin', ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(sessionToken ? { 'X-Production-Session': sessionToken } : {}), ...options.headers } });
    if (response.ok && options.raw) return response;
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 401 && !location.pathname.includes('login')) { this.clearSession(); location.replace('/login.html'); }
      if (response.status === 409 && url.startsWith('/api/data')) this.conflicted = true;
      throw Object.assign(new Error(data.error || 'Não foi possível concluir.'), { status: response.status, code: data.code, matches: data.matches });
    }
    if (data.sessionToken) sessionStorage.setItem(this.sessionKey, data.sessionToken);
    if (data.backup) this.backupWarning = data.backup.ok ? null : data.backup.error;
    return data;
  },
  clearSession() { try { sessionStorage.removeItem(this.sessionKey); } catch {} },
  scope(key) { return `${key}:${this.user.id}`; },
  storeDraft(data) {
    this.dirty = true;
    this.editGeneration++;
    try { localStorage.setItem(this.scope('producao-draft'), JSON.stringify({ ...data, revision: this.revision })); } catch {}
    this.status('Alterações pendentes de envio à nuvem.');
  },
  status(message, error = false) {
    if (this.backupWarning && !error) { message += ' ' + this.backupWarning; error = true; }
    let el = document.getElementById('cloudStatus');
    if (!el) {
      el = document.createElement('div'); el.id = 'cloudStatus'; el.className = 'cloud-status'; el.setAttribute('role', 'status');
      const bar = document.querySelector('.account-bar');
      if (bar) bar.after(el);
      else document.body.prepend(el);
    }
    el.textContent = message; el.dataset.state = error ? 'error' : 'ok';
  },
  async ready() {
    this.user = (await this.api('/api/auth/me')).user;
    if (this.user.role !== 'user' && location.pathname === '/controle-producao.html') {
      location.replace('/painel.html');
      throw new Error('O cadastro de O.S é exclusivo dos técnicos de produção.');
    }
    if (this.user.role !== 'refused' && location.pathname === '/os-recusadas.html') {
      location.replace('/painel.html');
      throw new Error('O cadastro de recusadas exige um perfil próprio.');
    }
    document.querySelectorAll('[data-production-only]').forEach(el => { el.hidden = this.user.role !== 'user'; });
    document.querySelectorAll('[data-admin-only]').forEach(el => { el.hidden = this.user.role !== 'admin'; });
    document.querySelectorAll('[data-refused-only]').forEach(el => { el.hidden = this.user.role !== 'refused'; });
    const bar = document.createElement('nav'); bar.className = 'account-bar'; bar.setAttribute('aria-label', 'Conta e navegação');
    const name = document.createElement('strong'); name.textContent = `${this.user.name} · ${roleLabels[this.user.role]}`; bar.append(name);
    const links = [['Início', '/painel.html']];
    if (this.user.role === 'admin') links.push(['Cadastros', '/usuarios.html#cadastros']);
    if (this.user.role === 'refused') links.push(['Cadastrar recusada', '/os-recusadas.html'], ['Relatório', '/relatorio-producao.html' + refusalReportHash]);
    for (const [label, href] of links) {
      const a = document.createElement('a'); a.textContent = label; a.href = href;
      if (href.startsWith('/usuarios.html#')) a.dataset.adminView = href.split('#')[1];
      else if (href.split('#')[0] === location.pathname) a.setAttribute('aria-current', 'page');
      bar.append(a);
    }
    const logout = document.createElement('button'); logout.textContent = 'Sair'; logout.type = 'button'; logout.onclick = async () => {
      if (this.pendingSave && !await this.pendingSave()) return;
      try { await this.api('/api/auth/logout', { method: 'POST', body: '{}' }); this.clearSession(); for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k.endsWith(':' + this.user.id)) localStorage.removeItem(k); } location.replace('/login.html'); } catch (e) { this.status(e.message, true); }
    }; bar.append(logout); document.body.prepend(bar);
    const connectionMessages = {
      admin: 'Conectado à nuvem. Administração e consulta da produção da equipe.',
      user: 'Conectado à nuvem. Produção vinculada à sua conta.',
      refused: 'Conectado à nuvem. Cadastro de O.S. recusadas.'
    };
    this.status(connectionMessages[this.user.role]);
    window.addEventListener('beforeunload', e => { if (this.dirty) { e.preventDefault(); e.returnValue = ''; } });
    window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
    if (location.pathname === '/relatorio-producao.html' && location.hash !== refusalReportHash) await this.reportScope();
    return this.user;
  },
  dataUrl() {
    const target = new URLSearchParams(location.search).get('userId') || (this.user?.role === 'admin' ? 'all' : '');
    return '/api/data' + (target ? '?userId=' + encodeURIComponent(target) : '');
  },
  async loadData() {
    if (this.user?.role === 'admin' && this.hasReportTechnicians === false) return { records: [], archivedRecords: [], monthlyReports: [], tecnico: '', owner: { id: '', name: 'Nenhum técnico cadastrado' }, revision: 0 };
    const data = await this.api(this.dataUrl()); this.revision = data.revision; return data;
  },
  async reportScope() {
    if (this.user.role !== 'admin') return;
    const { users } = await this.api('/api/users');
    const technicians = users.filter(user => user.role === 'user');
    this.hasReportTechnicians = technicians.length > 0;
    const box = document.createElement('div'); box.className = 'scope-control';
    const label = document.createElement('label'); label.textContent = 'Produção de'; label.htmlFor = 'productionOwner';
    const select = document.createElement('select'); select.id = 'productionOwner';
    for (const u of technicians) { const opt = document.createElement('option'); opt.value = u.id; opt.textContent = u.name + (u.active ? '' : ' (inativo)'); select.append(opt); }
    if (!technicians.length) {
      const empty = document.createElement('option'); empty.value = ''; empty.textContent = 'Nenhum técnico cadastrado'; empty.disabled = true; select.append(empty); select.disabled = true;
    }
    const params = new URLSearchParams(location.search), requested = params.get('userId') || '';
    select.value = technicians.some(user => user.id === requested) ? requested : (technicians.find(user => user.active) || technicians[0])?.id || '';
    if (requested !== select.value) {
      if (select.value) params.set('userId', select.value);
      else params.delete('userId');
      history.replaceState(null, '', location.pathname + (params.size ? '?' + params.toString() : '') + location.hash);
    }
    select.onchange = () => { location.href = '/relatorio-producao.html?userId=' + encodeURIComponent(select.value); };
    box.append(label, select);
    const toolbar = document.getElementById('reportToolbar');
    if (toolbar) { box.className = 'report-owner'; toolbar.prepend(box); }
    else document.getElementById('cloudStatus').after(box);
    this.status('Consulta: ' + select.selectedOptions[0]?.textContent);
  },
  changePassword() {
    const dialog = document.createElement('dialog');
    dialog.innerHTML = '<form><h2>Trocar minha senha</h2><label class="field">Senha atual<input name="currentPassword" type="password" autocomplete="current-password" maxlength="200" required></label><label class="field">Nova senha<input name="password" type="password" autocomplete="new-password" maxlength="8" required></label><p class="muted">Use até 8 caracteres.</p><div class="message error" role="status"></div><div class="dialog-actions"><button type="button" class="secondary">Cancelar</button><button type="submit">Salvar senha</button></div></form>';
    dialog.querySelector('[type=button]').onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    dialog.querySelector('form').onsubmit = async e => { e.preventDefault(); const submit = dialog.querySelector('[type=submit]'); submit.disabled = true; try { await this.api('/api/auth/password', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.target))) }); dialog.close(); this.status('Senha atualizada. As outras sessões foram encerradas.'); } catch (error) { dialog.querySelector('.message').textContent = error.message; } finally { submit.disabled = false; } };
    document.body.append(dialog); dialog.showModal();
  }
};
