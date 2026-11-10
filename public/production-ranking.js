export function getProductionRanking(users) {
  const producers = users.filter(user => user.role === 'user')
    .map(user => ({ ...user, total: Number(user.total) || 0 }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'pt-BR') || a.username.localeCompare(b.username, 'pt-BR'));
  const total = producers.reduce((sum, user) => sum + user.total, 0);
  let position = 0;
  const rows = producers.map((user, index) => {
    if (index === 0 || user.total !== producers[index - 1].total) position = index + 1;
    return { ...user, position, share: total ? user.total / total * 100 : 0 };
  });
  return { rows, total, leaders: total ? rows.filter(user => user.position === 1) : [] };
}
