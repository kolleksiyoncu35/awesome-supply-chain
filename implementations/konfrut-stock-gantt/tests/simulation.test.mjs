import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOUR_MS, normalizeDataset } from '../src/domain.js';
import { projectStock, simulate, summarize, scenarioEtas, stockAtTime } from '../src/simulation.js';
import { buildDemoPayload } from '../src/demo-data.js';
import { createStore } from '../src/store.js';

const H = HOUR_MS;
const NOW = Date.UTC(2026, 11, 18, 12, 0);
const pos = (o = {}) => ({ id: 'X@F', stockTons: 100, hourlyConsumption: 5, safetyStock: 30, measuredAt: NOW, ...o });
const win = { from: NOW, to: NOW + 72 * H };

test('stock declines with consumption and stops at zero', () => {
  const r = projectStock(pos(), [], win);
  assert.equal(r.firstCriticalAt, NOW + 14 * H);   // 100 -> 30 at 5 t/h
  assert.equal(r.firstStockoutAt, NOW + 20 * H);
  assert.equal(r.stoppedHours, 52);
  assert.equal(r.lostTons, 260);
  assert.equal(r.status, 'stop');
  assert.equal(stockAtTime(r.points, NOW + 10 * H), 50);
  assert.equal(stockAtTime(r.points, NOW + 30 * H), 0);
});

test('a shipment only adds stock at its arrival time', () => {
  const r = projectStock(pos(), [{ id: 'S', at: NOW + 10 * H, tons: 60 }], win);
  assert.ok(Math.abs(stockAtTime(r.points, NOW + 10 * H - 1) - 50) < 1e-3, 'before arrival: no contribution');
  assert.equal(stockAtTime(r.points, NOW + 10 * H), 110, 'at arrival: +60 t');
  assert.equal(r.firstStockoutAt, NOW + 32 * H);
});

test('multiple arrivals accumulate and can end a stoppage', () => {
  const arr = [{ id: 'A', at: NOW + 25 * H, tons: 50 }, { id: 'B', at: NOW + 30 * H, tons: 100 }];
  const r = projectStock(pos(), arr, win);
  // zero at 20h, stopped 20-25h; 50 t lasts to 35h but B arrives at 30h: 25 + 100 = 125
  assert.equal(r.stopped.length, 2);
  assert.equal(r.stopped[0].start, NOW + 20 * H);
  assert.equal(r.stopped[0].end, NOW + 25 * H);
  assert.equal(stockAtTime(r.points, NOW + 30 * H), 125);
  // 125 t at 30h -> 0 at 55h: second stop 55-72h
  assert.equal(r.stoppedHours, 5 + 17);
});

test('ETA scenarios shift in-transit and planned shipments, not those at the gate', () => {
  const ships = [
    { id: 'T', status: 'IN_TRANSIT', etaAt: NOW + 5 * H },
    { id: 'P', status: 'PLANNED', etaAt: NOW + 40 * H },
    { id: 'G', status: 'AT_GATE', etaAt: NOW - H, actualArrivalAt: NOW - H },
  ];
  const e = scenarioEtas(ships, 'd12');
  assert.equal(e.get('T'), NOW + 17 * H);
  assert.equal(e.get('P'), NOW + 52 * H);
  assert.equal(e.get('G'), NOW - H);
  const m = scenarioEtas(ships, 'manual', { T: -2 * H });
  assert.equal(m.get('T'), NOW + 3 * H);
  assert.equal(m.get('P'), NOW + 40 * H);
});

const demo = () => normalizeDataset(buildDemoPayload(NOW), { isDemo: true });

test('demo dataset normalizes without issues', () => {
  const d = demo();
  assert.deepEqual(d.issues, []);
  assert.equal(d.positions.length, 5);
  assert.ok(d.shipments.every((s) => s.id.startsWith('DEMO-')));
});

test('ACCEPTANCE: dragging Çilek shipment +12 h changes projection, critical warning and stop risk', () => {
  const d = demo();
  const opts = { scenarioId: 'base', manualOffsets: {}, includePlanned: true, now: NOW };
  const base = simulate(d, opts);
  const cilek = base.byPosition.get('CILEK@DEMO-FA');
  assert.equal(cilek.status, 'ok', 'base plan keeps Çilek/Fabrika A above safety stock');

  const store = createStore();
  store.reconcile(d.shipments);
  const ship = d.shipments.find((s) => s.id === 'DEMO-SH-1001');
  store.moveShipment(ship, ship.etaAt + 12 * H);
  const moved = simulate(d, { ...opts, ...store.get() });
  const r = moved.byPosition.get('CILEK@DEMO-FA');
  assert.equal(store.get().scenarioId, 'manual');
  assert.notEqual(r.firstCriticalAt, null, 'critical warning appears');
  assert.notEqual(r.firstStockoutAt, null, 'stockout appears');
  assert.ok(r.stoppedHours > 2 && r.stoppedHours < 4, `stop hours ${r.stoppedHours}`);
  assert.equal(summarize(moved, d.positions).level, 'high');

  store.undo();
  assert.equal(store.get().scenarioId, 'base');
  assert.deepEqual(store.get().manualOffsets, {});
  store.redo();
  assert.equal(store.get().manualOffsets['DEMO-SH-1001'], 12 * H);
  store.resetAll();
  const back = simulate(d, { ...opts, ...store.get() }).byPosition.get('CILEK@DEMO-FA');
  assert.equal(back.status, 'ok', 'reset returns to the initial plan');
});

test('delay scenarios worsen risk monotonically on demo data', () => {
  const d = demo();
  const hours = ['base', 'd6', 'd12', 'd24'].map((id) =>
    summarize(simulate(d, { scenarioId: id, manualOffsets: {}, includePlanned: true, now: NOW }), d.positions));
  for (let i = 1; i < hours.length; i++) {
    assert.ok(hours[i].stoppedHours >= hours[i - 1].stoppedHours);
    assert.ok(hours[i].belowHours >= hours[i - 1].belowHours);
  }
  assert.equal(hours[0].level, 'medium');
  assert.equal(hours[3].level, 'high');
});

test('dragging inside a delay scenario seeds the manual plan from that scenario', () => {
  const d = demo();
  const store = createStore();
  store.reconcile(d.shipments);
  store.setScenario('d6');
  const ship = d.shipments.find((s) => s.id === 'DEMO-SH-1010');
  store.moveShipment(ship, ship.etaAt);
  const off = store.get().manualOffsets;
  assert.equal(off['DEMO-SH-1010'], 0);
  assert.equal(off['DEMO-SH-1001'], 6 * H);
});

test('invalid records are rejected and reported, not guessed', () => {
  const d = normalizeDataset({
    stockPositions: [{ productId: 'A', factoryId: 'F', stockTons: 10, hourlyConsumptionTons: 1, safetyStockTons: 2, stockMeasuredAt: '2026-12-18T10:00:00Z' }],
    shipments: [
      { shipmentId: 'S1', productId: 'A', factoryId: 'F', tons: 5, etaAt: 'yarın', status: 'IN_TRANSIT' },
      { shipmentId: 'S2', productId: 'B', factoryId: 'F', tons: 5, etaAt: '2026-12-18T12:00:00Z', status: 'IN_TRANSIT' },
    ],
  }, {});
  assert.equal(d.shipments.length, 0);
  assert.equal(d.issues.length, 2);
});
