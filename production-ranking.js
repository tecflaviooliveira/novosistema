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

export function productionInRange(users, start, end, weekdaysOnly) {
  return users.map(user => {
    let total = 0, totalValue = 0;
    for (const [date, report] of Object.entries(user.dailyReports || {})) {
      if (date < start || date > end) continue;
      if (weekdaysOnly && [0, 6].includes(new Date(date).getUTCDay())) continue;
      total += report.total;
      totalValue += report.taxaTotal + report.aprovadaTotal;
    }
    return { ...user, total, totalValue };
  });
}
