import assert from 'node:assert/strict';
import test from 'node:test';
import { observeRestock, sanitizeAccountWatch, unreadCount, watchOf, withWatch } from '../src/restock.js';

const ready = (id, availableStock) => ({id, title: 'Peça ' + id, fulfillment: {mode: 'ready', stock: 5}, availableStock});
const made = id => ({id, title: 'Peça ' + id, fulfillment: {mode: 'made', productionDays: 5}, availableStock: null});
// A record as stored after an observation at time 1; `observe` takes its answer at the same time unless told otherwise.
const record = (seen, notifications = [], at = 1) => ({seen, notifications, at});
const start = record({});
const observe = (state, favorites, listings, now = 1, startedAt = now) => observeRestock(state, favorites, listings, now, startedAt);

test('só a transição de zero confirmado para saldo positivo avisa', () => {
  const first = observe(start, ['a'], [ready('a', 0)]);
  assert.deepEqual(first, record({a: 'out'}));
  assert.equal(observe(first, ['a'], [ready('a', 0)]), null);
  const back = observe(first, ['a'], [ready('a', 3)], 10);
  assert.deepEqual(back.seen, {a: 'in'});
  assert.deepEqual(back.notifications, [{id: 'a:10', type: 'restock', itemId: 'a', title: 'Peça a', at: 10, read: false}]);
  assert.equal(observe(back, ['a'], [ready('a', 8)], 10), null);
  const out = observe(back, ['a'], [ready('a', 0)], 11);
  const again = observe(out, ['a'], [ready('a', 1)], 20);
  assert.equal(unreadCount(again.notifications), 2);
});

test('peça já disponível na primeira consulta ou sem observação de zero não avisa', () => {
  assert.deepEqual(observe(start, ['a'], [ready('a', 4)]), record({a: 'in'}));
  assert.equal(observe(record({a: 'in'}), ['a'], [ready('a', 9)]), null);
});

test('peça ausente do catálogo confirmado não vira zero nem avisa', () => {
  const out = record({a: 'out'});
  assert.equal(observe(out, ['a'], []), null);
  assert.equal(observe(out, ['a'], [ready('b', 1)]), null);
  const back = observe(out, ['a'], [ready('a', 2)]);
  assert.equal(back.notifications.length, 1);
  assert.equal(observe(record({a: 'in'}), ['a'], []), null);
});

test('peça sob encomenda nunca avisa e perde a observação anterior', () => {
  assert.equal(observe(start, ['m'], [made('m')]), null);
  assert.deepEqual(observe(record({m: 'out'}), ['m'], [made('m')]), record({}));
});

test('reposição em modo férias espera a loja voltar a aceitar compras', () => {
  const out = record({a: 'out'});
  const vacation = observe(out, ['a'], [{...ready('a', 2), shopVacation: true}], 2);
  assert.deepEqual(vacation, record({a: 'out'}, [], 2));
  const available = observe(vacation, ['a'], [ready('a', 2)], 3);
  assert.equal(available.seen.a, 'in');
  assert.equal(unreadCount(available.notifications), 1);
});

test('peça que deixou de ser favorita encerra o monitoramento', () => {
  const out = record({a: 'out'});
  assert.deepEqual(observe(out, [], [ready('a', 5)]), record({}));
  assert.deepEqual(observe(out, ['b'], [ready('a', 5), ready('b', 0)]), record({b: 'out'}));
});

test('mantém só os 20 avisos mais recentes', () => {
  const old = Array.from({length: 20}, (_, index) => ({id: 'x' + index, type: 'restock', itemId: 'x', title: 'x', at: index, read: true}));
  const next = observe(record({a: 'out'}, old), ['a'], [ready('a', 1)], 99);
  assert.equal(next.notifications.length, 20);
  assert.equal(next.notifications[0].id, 'a:99');
});

test('resposta mais antiga que a já registrada é ignorada e não desfaz a reposição', () => {
  const out = observe(start, ['a'], [ready('a', 0)], 5);
  const back = observe(out, ['a'], [ready('a', 2)], 30, 20);
  assert.equal(unreadCount(back.notifications), 1);
  assert.equal(back.at, 20);
  // Pedido iniciado em 10 (estoque 0) só chega agora, depois da resposta de 20: não volta para 'out'.
  assert.equal(observe(back, ['a'], [ready('a', 0)], 31, 10), null);
  // A consulta seguinte (estoque positivo) não cria um segundo aviso.
  const next = observe(back, ['a'], [ready('a', 2)], 40, 35);
  assert.deepEqual(next.seen, {a: 'in'});
  assert.equal(next.notifications.length, 1);
});

test('duas respostas válidas da mesma versão de estoque geram um só aviso', () => {
  const out = observe(start, ['a'], [ready('a', 0)], 5);
  const first = observe(out, ['a'], [ready('a', 2)], 30, 20);
  // A segunda aba decide sobre o registro que a primeira já gravou (leitura fresca): sem novo aviso.
  const second = observe(first, ['a'], [ready('a', 2)], 31, 21);
  assert.equal(second.notifications.length, 1);
  assert.equal(second.notifications[0].id, 'a:30');
});

test('observação mais nova do mesmo estado só avança o carimbo; do mesmo instante não grava', () => {
  const out = observe(start, ['a'], [ready('a', 0)], 5);
  assert.deepEqual(observe(out, ['a'], [ready('a', 0)], 9, 8), record({a: 'out'}, [], 8));
  assert.equal(observe(out, ['a'], [ready('a', 0)], 9, 5), null);
});

test('o registro de cada conta fica separado do registro de visitante', () => {
  const demo = {stockSeen: {g: 'out'}, stockSeenAt: 7, notifications: [], accountWatch: {}};
  const notice = {id: 'a:1', type: 'restock', itemId: 'a', title: 'Peça a', at: 1, read: false};
  const next = {...demo, ...withWatch(demo, 'conta-a', {seen: {a: 'in'}, notifications: [notice], at: 3})};
  assert.deepEqual(watchOf(next, 'conta-a'), {seen: {a: 'in'}, notifications: [notice], at: 3});
  assert.deepEqual(watchOf(next, 'conta-b'), {seen: {}, notifications: [], at: 0});
  assert.deepEqual(watchOf(next, null), {seen: {g: 'out'}, notifications: [], at: 7});
  const guest = {...next, ...withWatch(next, null, {seen: {}, notifications: [], at: 0})};
  assert.deepEqual(watchOf(guest, 'conta-a').notifications, [notice]);
});

test('registros de conta guardados no navegador são validados ao carregar', () => {
  const notice = {id: 'a:1', type: 'restock', itemId: 'a', title: 'Peça a', at: 1};
  const watches = sanitizeAccountWatch(JSON.parse('{"x":{"seen":{"a":"in","b":"?"},"at":12,"notifications":[' + JSON.stringify(notice) + ',{"id":1}]},"y":null,"z":{"at":"x"},"__proto__":{"seen":{}}}'));
  assert.deepEqual(watches, {
    x: {seen: {a: 'in'}, notifications: [{...notice, read: false}], at: 12},
    y: {seen: {}, notifications: [], at: 0},
    z: {seen: {}, notifications: [], at: 0},
  });
  assert.deepEqual(sanitizeAccountWatch([1]), {});
  assert.deepEqual(sanitizeAccountWatch('texto'), {});
});
