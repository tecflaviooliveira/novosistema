import { App } from '/app.js';

const form = document.getElementById('refusalForm');
const menu = document.getElementById('refusalMenu');
const summary = menu.querySelector('summary');
const selection = document.getElementById('refusalSelection');
const options = document.getElementById('refusalOptions');
const otherReason = document.getElementById('otherReason');
const message = document.getElementById('refusalMessage');

function updateSelection() {
  const selected = [...options.querySelectorAll('input:checked')].map(input => input.value);
  selection.textContent = selected.length ? `${selected.length} ${selected.length === 1 ? 'selecionada' : 'selecionadas'}` : 'Nenhuma selecionada';
  otherReason.hidden = !selected.includes('Outro');
  form.elements.motivo.disabled = otherReason.hidden;
}

async function init() {
  await App.ready();
  const { situations } = await App.api('/api/refused-orders?options=1');
  for (const situation of situations) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = 'situations';
    input.value = situation;
    label.append(input, situation);
    options.append(label);
  }
  document.getElementById('refusalWorkspace').hidden = false;
}

options.addEventListener('change', updateSelection);
menu.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !menu.open) return;
  menu.open = false;
  summary.focus();
});
document.addEventListener('click', event => {
  if (menu.open && !menu.contains(event.target)) menu.open = false;
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = form.querySelector('button[type="submit"]');
  if (submit.disabled) return;
  const fields = new FormData(form);
  const situations = fields.getAll('situations');
  if (!situations.length) {
    message.className = 'message error';
    message.textContent = 'Marque pelo menos uma situação da recusa.';
    menu.open = true;
    options.querySelector('input').focus();
    return;
  }
  submit.disabled = true;
  message.textContent = '';
  try {
    const body = { ...Object.fromEntries(fields), situations };
    const result = await App.api('/api/refused-orders', { method: 'POST', body: JSON.stringify(body) });
    form.reset();
    updateSelection();
    menu.open = false;
    message.className = result.backup?.ok === false ? 'message error' : 'message success';
    message.textContent = result.backup?.error || `O.S. ${body.os.trim().toUpperCase()} registrada como recusada.`;
    form.elements.os.focus();
  } catch (error) {
    message.className = 'message error';
    message.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

init().catch(error => App.status(error.message, true));
