import test from 'node:test';
import assert from 'node:assert/strict';
import { getProductionRanking } from '../public/production-ranking.js';

const user = (name, total, extra = {}) => ({ name, username: name.toLowerCase(), role: 'user', active: true, total, ...extra });

test('compares only production users and orders them by total O.S', () => {
  const users = [user('Bruno', 2), user('Admin', 100, { role: 'admin' }), user('Ana', 6), user('Carlos', 0)];
  const ranking = getProductionRanking(users);
  assert.deepEqual(ranking.rows.map(row => [row.name, row.position, row.share]), [['Ana', 1, 75], ['Bruno', 2, 25], ['Carlos', 3, 0]]);
  assert.equal(ranking.total, 8);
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
