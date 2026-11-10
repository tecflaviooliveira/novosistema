export function getProductionRanking(users) {
  const producers = users.filter(user => user.role === 'user')
    .map(user => ({ ...user, total: Number(user.total) || 0, valueCents: Math.round((Number(user.totalValue) || 0) * 100) }))
    .sort((a, b) => b.valueCents - a.valueCents || a.name.localeCompare(b.name, 'pt-BR') || a.username.localeCompare(b.username, 'pt-BR'));
  const totalCents = producers.reduce((sum, user) => sum + user.valueCents, 0);
  let position = 0;
  const rows = producers.map((user, index) => {
    if (index === 0 || user.valueCents !== producers[index - 1].valueCents) position = index + 1;
    return { ...user, totalValue: user.valueCents / 100, position, share: totalCents ? user.valueCents / totalCents * 100 : 0 };
  });
  return { rows, total: totalCents / 100, leaders: totalCents ? rows.filter(user => user.position === 1) : [] };
}
