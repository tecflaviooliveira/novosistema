const artifactEscape = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const artifactSlug = value => String(value).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^\.+|\.+$/g, '') || 'usuario';
const artifactStatus = { orcamento: 'Orçamento', aprovada: 'Aprovada', garantia: 'Garantia', remoto: 'Acesso remoto' };
function artifactCsv(value) {
  let text = String(value ?? '');
  if (/^[\s]*[=+\-@]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function buildUserBackupFiles(users, userData, backupId, createdAt, day) {
  const files = [];
  for (const user of users) {
    const data = userData.find(row => row.user_id === user.id)?.payload || { records: [], archivedRecords: [] };
    const map = new Map();
    for (const record of [...(data.archivedRecords || []), ...(data.records || [])]) map.set(String(record.os || '').trim().toUpperCase() + '|' + (record.status || 'orcamento'), record);
    const records = [...map.values()].sort((a, b) => String(a.data || '').localeCompare(String(b.data || '')) || String(a.os || '').localeCompare(String(b.os || '')));
    const refused = data.refusedOrders || [];
    const showRefused = refused.length > 0 || user.role === 'refused';
    const refusalDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short' });
    const folder = `backups/usuarios/${artifactSlug(user.username)}-${artifactSlug(user.id)}/${day}`;
    const header = ['Número da O.S', 'Modelo', 'Número de série', 'Data de entrada', 'Data da O.S', 'Tipo', 'Taxa', 'Valor'];
    const lines = [header, ...records.map(r => [r.os, r.modelo, r.serie, r.dataEntrada, r.data, artifactStatus[r.status] || r.status, r.taxa, Number(r.valor || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })])];
    if (showRefused) {
      header.push('Motivo da recusa', 'Situações da recusa');
      for (const row of lines.slice(1)) row.push('', '');
      for (const r of refused) lines.push([r.os, r.modelo, r.serie, '', refusalDate.format(new Date(r.createdAt)), 'Recusada', '', '', r.motivo, r.situations.join(', ')]);
    }
    const csv = '\uFEFF' + lines.map(row => row.map(artifactCsv).join(';')).join('\r\n') + '\r\n';
    const months = new Map(), models = new Map();
    for (const record of records) {
      const month = /^\d{4}-\d{2}/.test(record.data || '') ? record.data.slice(0, 7) : 'Sem data';
      if (!months.has(month)) months.set(month, { total: 0, orcamento: 0, aprovada: 0, garantia: 0, remoto: 0 });
      const item = months.get(month); item.total++; if (record.status in item) item[record.status]++;
      if (record.modelo) models.set(record.modelo, (models.get(record.modelo) || 0) + 1);
    }
    const monthRows = [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, m]) => `<tr><td>${artifactEscape(month)}</td><td>${m.orcamento}</td><td>${m.aprovada}</td><td>${m.garantia}</td><td>${m.remoto}</td><td>${m.total}</td></tr>`).join('') || '<tr><td colspan="6">Sem O.S registradas.</td></tr>';
    const modelRows = [...models].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, quantity]) => `<tr><td>${artifactEscape(name)}</td><td>${quantity}</td></tr>`).join('') || '<tr><td colspan="2">Sem modelos registrados.</td></tr>';
    const printedAt = new Date(createdAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const title = user.role === 'refused' && !records.length ? 'Relatório de O.S. recusadas' : 'Relatório de produção';
    const production = user.role === 'refused' && !records.length ? '' : `<p><strong>Total de O.S:</strong> ${records.length}</p><h2>Resumo por mês</h2><table><thead><tr><th>Mês</th><th>Orçamento</th><th>Aprovada</th><th>Garantia</th><th>Acesso remoto</th><th>Total</th></tr></thead><tbody>${monthRows}</tbody></table><h2>Modelos mais frequentes</h2><table><thead><tr><th>Modelo</th><th>Quantidade</th></tr></thead><tbody>${modelRows}</tbody></table>`;
    const refusedRows = refused.map(r => `<tr>${[refusalDate.format(new Date(r.createdAt)), r.os, r.modelo, r.serie, r.situations.join(', '), r.motivo].map(value => `<td>${artifactEscape(value)}</td>`).join('')}</tr>`).join('') || '<tr><td colspan="6">Sem O.S. recusadas no histórico.</td></tr>';
    const refusals = showRefused ? `<h2>O.S. recusadas</h2><p>Total de O.S. recusadas: ${refused.length}</p><table class="refusals"><thead><tr><th>Cadastro</th><th>O.S.</th><th>Modelo</th><th>Número de série</th><th>Situações</th><th>Motivo</th></tr></thead><tbody>${refusedRows}</tbody></table>` : '';
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} — ${artifactEscape(user.name)}</title><style>body{font:14px Arial,sans-serif;color:#1f2937;margin:36px;line-height:1.5}h1{font-size:24px}h2{font-size:17px;margin-top:28px}p{color:#526173}table{border-collapse:collapse;width:100%;margin:14px 0 26px}th,td{padding:9px 12px;text-align:left;border-bottom:1px solid #d8dee8;overflow-wrap:anywhere}th{background:#f1f5f9}table:not(.refusals) :is(th,td):last-child{text-align:right}.refusals{table-layout:fixed}.refusals td{vertical-align:top;white-space:pre-wrap}@media print{@page{size:A4;margin:16mm}body{margin:0}thead{display:table-header-group}tr{break-inside:avoid}}</style></head><body><h1>${title}</h1><p><strong>Usuário:</strong> ${artifactEscape(user.name)} (${artifactEscape(user.username)})<br><strong>Cópia de segurança:</strong> ${artifactEscape(printedAt)} — horário de Brasília</p>${production}${refusals}<p>A planilha CSV desta pasta contém todas as O.S e o histórico desta conta. Este relatório pode ser impresso ou salvo como PDF pelo navegador.</p></body></html>`;
    for (const [category, content, suffix] of [['planilha', csv, 'csv'], ['relatorio', html, 'html']]) {
      files.push({ id: crypto.randomUUID(), userId: user.id, username: user.username, displayName: user.name, category, objectKey: `${folder}/${category === 'planilha' ? 'planilhas' : 'relatorios'}/${backupId}.${suffix}`, filename: `${category}-${artifactSlug(user.username)}-${day}-${backupId.slice(0, 8)}.${suffix}`, content });
    }
  }
  return files;
}
