import assert from 'node:assert/strict';
import test from 'node:test';
import { observeRestock, unreadCount } from '../src/restock.js';

const ready = (id, availableStock) => ({id, title: 'Peça ' + id, fulfillment: {mode: 'ready', stock: 5}, availableStock});
const made = id => ({id, title: 'Peça ' + id, fulfillment: {mode: 'made', productionDays: 5}, availableStock: null});
const start = {seen: {}, notifications: []};
const observe = (state, favorites, listings, now = 1) => observeRestock(state, favorites, listings, now);

test('só a transição de zero confirmado para saldo positivo avisa', () => {
  const first = observe(start, ['a'], [ready('a', 0)]);
  assert.deepEqual(first, {seen: {a: 'out'}, notifications: []});
  assert.equal(observe(first, ['a'], [ready('a', 0)]), null);
  const back = observe(first, ['a'], [ready('a', 3)], 10);
  assert.deepEqual(back.seen, {a: 'in'});
  assert.deepEqual(back.notifications, [{id: 'a:10', type: 'restock', itemId: 'a', title: 'Peça a', at: 10, read: false}]);
  assert.equal(observe(back, ['a'], [ready('a', 8)]), null);
  const again = observe(observe(back, ['a'], [ready('a', 0)]), ['a'], [ready('a', 1)], 20);
  assert.equal(unreadCount(again.notifications), 2);
});

test('peça já disponível na primeira consulta ou sem observação de zero não avisa', () => {
  assert.deepEqual(observe(start, ['a'], [ready('a', 4)]), {seen: {a: 'in'}, notifications: []});
  assert.equal(observe({seen: {a: 'in'}, notifications: []}, ['a'], [ready('a', 9)]), null);
});

test('peça ausente do catálogo confirmado não vira zero nem avisa', () => {
  const out = {seen: {a: 'out'}, notifications: []};
  assert.equal(observe(out, ['a'], []), null);
  assert.equal(observe(out, ['a'], [ready('b', 1)]), null);
  const back = observe(out, ['a'], [ready('a', 2)]);
  assert.equal(back.notifications.length, 1);
  assert.equal(observe({seen: {a: 'in'}, notifications: []}, ['a'], []), null);
});

test('peça sob encomenda nunca avisa e perde a observação anterior', () => {
  assert.equal(observe(start, ['m'], [made('m')]), null);
  assert.deepEqual(observe({seen: {m: 'out'}, notifications: []}, ['m'], [made('m')]), {seen: {}, notifications: []});
});

test('peça que deixou de ser favorita encerra o monitoramento', () => {
  const out = {seen: {a: 'out'}, notifications: []};
  assert.deepEqual(observe(out, [], [ready('a', 5)]), {seen: {}, notifications: []});
  assert.deepEqual(observe(out, ['b'], [ready('a', 5), ready('b', 0)]), {seen: {b: 'out'}, notifications: []});
});

test('mantém só os 20 avisos mais recentes', () => {
  const old = Array.from({length: 20}, (_, index) => ({id: 'x' + index, type: 'restock', itemId: 'x', title: 'x', at: index, read: true}));
  const next = observe({seen: {a: 'out'}, notifications: old}, ['a'], [ready('a', 1)], 99);
  assert.equal(next.notifications.length, 20);
  assert.equal(next.notifications[0].id, 'a:99');
});
