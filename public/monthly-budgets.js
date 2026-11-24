const number = new Intl.NumberFormat('pt-BR');
const date = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function renderMonthlyBudgets(monthlyBudgets, emptyMessage = 'Nenhum orçamento cadastrado pela equipe.') {
  const body = document.getElementById('monthlyBudgetsBody');
  body.replaceChildren();
  for (const { month, budgets, approved } of monthlyBudgets) {
    const row = body.insertRow();
    const monthCell = document.createElement('th');
    monthCell.scope = 'row';
    monthCell.textContent = date.format(new Date(`${month}-01T00:00:00Z`));
    row.append(monthCell);
    row.insertCell().textContent = number.format(budgets);
    row.insertCell().textContent = number.format(approved);
  }
  document.getElementById('monthlyBudgetsTable').hidden = !monthlyBudgets.length;
  const status = document.getElementById('monthlyBudgetsStatus');
  status.textContent = monthlyBudgets.length ? '' : emptyMessage;
  status.hidden = monthlyBudgets.length > 0;
}
