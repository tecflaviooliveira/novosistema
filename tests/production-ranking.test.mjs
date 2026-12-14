import test from 'node:test';
import assert from 'node:assert/strict';
import { getProductionRanking, productionInRange } from '../public/production-ranking.js';

const user = (name, totalValue, extra = {}) => ({ name, username: name.toLowerCase(), role: 'user', active: true, total: 1, totalValue, ...extra });

test('compares production users by reais even when the leader has fewer O.S', () => {
  const users = [user('Bruno', 200, { total: 20 }), user('Admin', 10000, { role: 'admin' }), user('Ana', 600, { total: 2 }), user('Carlos', 0)];
  const ranking = getProductionRanking(users);
  assert.deepEqual(ranking.rows.map(row => [row.name, row.position, row.share]), [['Ana', 1, 75], ['Bruno', 2, 25], ['Carlos', 3, 0]]);
  assert.equal(ranking.total, 800);
  assert.deepEqual(ranking.leaders.map(row => row.name), ['Ana']);
  assert.equal(users[0].name, 'Bruno');
});

test('equal production shares a position and keeps historical production of inactive users', () => {
  const ranking = getProductionRanking([user('Bruno', 4), user('Carlos', 1), user('Ana', 4, { active: false })]);
  assert.deepEqual(ranking.rows.map(row => [row.name, row.position]), [['Ana', 1], ['Bruno', 1], ['Carlos', 3]]);
  assert.deepEqual(ranking.leaders.map(row => row.name), ['Ana', 'Bruno']);
  assert.equal(ranking.total, 9);
});

test('empty or zero production has no leader and no invalid percentage', () => {
  assert.deepEqual(getProductionRanking([user('Admin', 50, { role: 'admin' })]), { rows: [], total: 0, leaders: [] });
  const ranking = getProductionRanking([user('Ana', 0), user('Bruno', 0)]);
  assert.equal(ranking.total, 0);
  assert.deepEqual(ranking.leaders, []);
  assert.ok(ranking.rows.every(row => row.share === 0));
});

test('currency ties and participation use cents, avoiding floating point differences', () => {
  const ranking = getProductionRanking([user('Bruno', 0.1 + 0.2), user('Ana', 0.3), user('Carlos', 0.4)]);
  assert.deepEqual(ranking.rows.map(row => [row.name, row.position, row.share]), [['Carlos', 1, 40], ['Ana', 2, 30], ['Bruno', 2, 30]]);
  assert.equal(ranking.total, 1);
});

test('inclusive date ranges support one day, month boundaries and optional weekend exclusion', () => {
 const entry = { total: 1, taxaTotal: 10, aprovadaTotal: 15 };
 const users = [user('Ana', 500, { dailyReports: {
  '2026-10-30': entry, '2026-10-31': entry, '2026-11-01': entry, '2026-11-02': entry
 } })];
 const range = (start, end, weekdays) => productionInRange(users, start, end, weekdays)[0];
 assert.equal(range('2026-10-30', '2026-11-02', true).totalValue, 50);
 assert.equal(range('2026-10-30', '2026-11-02', false).total, 4);
 assert.equal(range('2026-11-02', '2026-11-02', true).totalValue, 25);
 assert.equal(range('2026-11-03', '2026-11-04', true).total, 0);
});
