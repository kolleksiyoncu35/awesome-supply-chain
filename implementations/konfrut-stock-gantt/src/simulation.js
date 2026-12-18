// Stock & production continuity simulation. Pure functions, no DOM.
// Stock is piecewise linear: it falls at the hourly consumption rate, never
// below zero (production stops), and jumps up by a shipment's tonnage at the
// moment it arrives. Shipments that have not arrived never count as stock.

import { HOUR_MS, STATUS } from './domain.js';

export const SCENARIOS = [
  { id: 'base', label: 'Mevcut plan', short: 'Mevcut', delayH: 0 },
  { id: 'd6', label: '+6 sa gecikme', short: '+6 sa', delayH: 6 },
  { id: 'd12', label: '+12 sa gecikme', short: '+12 sa', delayH: 12 },
  { id: 'd24', label: '+24 sa gecikme', short: '+24 sa', delayH: 24 },
  { id: 'manual', label: 'Manuel plan', short: 'Manuel', delayH: null },
];

const movable = (s) => s.status === STATUS.IN_TRANSIT || s.status === STATUS.PLANNED;

/** ETA of every shipment under a scenario. manualOffsets: { [shipmentId]: ms shift vs source ETA } */
export function scenarioEtas(shipments, scenarioId, manualOffsets = {}, override = null) {
  const sc = SCENARIOS.find((x) => x.id === scenarioId) ?? SCENARIOS[0];
  const etas = new Map();
  for (const s of shipments) {
    let eta = s.etaAt;
    if (movable(s)) {
      if (sc.id === 'manual') eta = s.etaAt + (manualOffsets[s.id] ?? 0);
      else eta = s.etaAt + sc.delayH * HOUR_MS;
    } else if (s.actualArrivalAt != null) eta = s.actualArrivalAt;
    etas.set(s.id, eta);
  }
  if (override) etas.set(override.id, override.eta);
  return etas;
}

/** Arrival events (stock additions) for one position. */
export function arrivalsFor(position, shipments, etas, { now, includePlanned }) {
  const out = [];
  for (const s of shipments) {
    if (s.positionId !== position.id) continue;
    if (s.status === STATUS.AT_GATE) {
      // Already at the factory: usable stock from its arrival (or measurement) time.
      out.push({ id: s.id, at: Math.max(s.actualArrivalAt ?? now, position.measuredAt), tons: s.tons, kind: 'gate' });
    } else if (s.status === STATUS.IN_TRANSIT) {
      // A truck whose ETA has passed but is not at the gate cannot arrive before "now".
      out.push({ id: s.id, at: Math.max(etas.get(s.id), now), tons: s.tons, kind: 'transit', overdue: etas.get(s.id) < now });
    } else if (s.status === STATUS.PLANNED && includePlanned) {
      out.push({ id: s.id, at: Math.max(etas.get(s.id), now), tons: s.tons, kind: 'planned' });
    }
    // UNLOADED is already inside the stock measurement; CANCELLED never arrives.
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * Projects one position's stock from its measurement time to `to`.
 * Returns the curve and metrics clipped to [from, to].
 */
export function projectStock(position, arrivals, { from, to }) {
  const rate = position.hourlyConsumption / HOUR_MS; // t per ms
  const safety = position.safetyStock;
  const t0 = Math.min(position.measuredAt, from);
  let t = t0;
  let s = Math.max(0, position.stockTons);
  const points = [{ t, s }];
  const below = [];
  const stopped = [];
  let belowStart = s < safety ? t : null;
  let stopStart = s <= 0 && rate > 0 ? t : null;

  const advance = (te) => {
    if (te <= t) return;
    if (s > 0 && rate > 0) {
      if (belowStart == null && safety > 0) {
        const tc = t + (s - safety) / rate;
        if (tc < te) { belowStart = tc; if (tc > t) points.push({ t: tc, s: safety }); }
      }
      const tz = t + s / rate;
      if (tz <= te) { points.push({ t: tz, s: 0 }); s = 0; stopStart = tz; } else s -= rate * (te - t);
    }
    t = te;
    points.push({ t, s });
  };

  for (const ev of arrivals) {
    if (ev.at > to) break;
    advance(Math.max(ev.at, t0));
    s += ev.tons;
    if (stopStart != null && s > 0) { if (t > stopStart) stopped.push({ start: stopStart, end: t }); stopStart = null; }
    if (belowStart != null && s >= safety) { if (t > belowStart) below.push({ start: belowStart, end: t }); belowStart = null; }
    points.push({ t, s, arrival: ev.id });
  }
  advance(to);
  if (stopStart != null && to > stopStart) stopped.push({ start: stopStart, end: to, open: true });
  if (belowStart != null && to > belowStart) below.push({ start: belowStart, end: to, open: true });

  const clip = (list) => list
    .map((iv) => ({ ...iv, start: Math.max(iv.start, from), end: Math.min(iv.end, to) }))
    .filter((iv) => iv.end > iv.start);
  const belowC = clip(below);
  const stoppedC = clip(stopped);
  const hours = (list) => list.reduce((h, iv) => h + (iv.end - iv.start), 0) / HOUR_MS;

  const stockAt = (time) => stockAtTime(points, time);
  const inWindow = points.filter((p) => p.t >= from && p.t <= to).map((p) => p.s);
  const minStock = Math.min(stockAt(from), ...inWindow);
  const stoppedHours = hours(stoppedC);
  const belowHours = hours(belowC);

  return {
    positionId: position.id,
    points,
    below: belowC,
    stopped: stoppedC,
    stockNow: stockAt(from),
    stockEnd: stockAt(to),
    minStock,
    firstCriticalAt: belowC[0]?.start ?? null,
    firstStockoutAt: stoppedC[0]?.start ?? null,
    belowHours,
    stoppedHours,
    lostTons: stoppedHours * position.hourlyConsumption,
    arrivedTons: arrivals.filter((a) => a.at >= from && a.at <= to).reduce((x, a) => x + a.tons, 0),
    status: stoppedHours > 0 ? 'stop' : belowHours > 0 ? 'critical' : 'ok',
  };
}

/** Stock at a time from a piecewise-linear point list (last point wins at equal times). */
export function stockAtTime(points, time) {
  if (time <= points[0].t) return points[0].s;
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i];
    if (p.t <= time) {
      const n = points[i + 1];
      if (!n || n.t === p.t) return p.s;
      // Between p and n the curve only ever declines linearly (arrivals are vertical jumps).
      return p.s + ((n.s - p.s) * (time - p.t)) / (n.t - p.t);
    }
  }
  return points[0].s;
}

/** On-hand stock (measurement + trucks at gate, minus consumption since measurement) at `now`. */
export function onHandAt(position, shipments, now) {
  const consumed = (position.hourlyConsumption * Math.max(0, now - position.measuredAt)) / HOUR_MS;
  const gate = shipments
    .filter((s) => s.positionId === position.id && s.status === STATUS.AT_GATE)
    .reduce((x, s) => x + s.tons, 0);
  return Math.max(0, position.stockTons - consumed) + gate;
}

/** Runs the whole simulation for a scenario. */
export function simulate(data, { scenarioId, manualOffsets, includePlanned, now, horizonH = 72, override = null }) {
  const from = now;
  const to = now + horizonH * HOUR_MS;
  const etas = scenarioEtas(data.shipments, scenarioId, manualOffsets, override);
  const byPosition = new Map();
  for (const p of data.positions) {
    const arr = arrivalsFor(p, data.shipments, etas, { now, includePlanned });
    const res = projectStock(p, arr, { from, to });
    const onHand = onHandAt(p, data.shipments, now);
    res.onHand = onHand;
    res.coverageHours = p.hourlyConsumption > 0 ? onHand / p.hourlyConsumption : Infinity;
    res.arrivals = arr;
    byPosition.set(p.id, res);
  }
  return { etas, byPosition, from, to, scenarioId };
}

/** Aggregates per-position results into scenario-level indicators. */
export function summarize(sim, positions) {
  let stoppedHours = 0; let belowHours = 0; let lostTons = 0;
  let firstStockout = null; let firstCritical = null;
  const riskProducts = new Map();
  for (const p of positions) {
    const r = sim.byPosition.get(p.id);
    if (!r) continue;
    stoppedHours += r.stoppedHours; belowHours += r.belowHours; lostTons += r.lostTons;
    if (r.firstStockoutAt != null && (!firstStockout || r.firstStockoutAt < firstStockout.at)) firstStockout = { at: r.firstStockoutAt, position: p };
    if (r.firstCriticalAt != null && (!firstCritical || r.firstCriticalAt < firstCritical.at)) firstCritical = { at: r.firstCriticalAt, position: p };
    if (r.status !== 'ok') {
      const prev = riskProducts.get(p.productName);
      if (!prev || r.status === 'stop') riskProducts.set(p.productName, r.status);
    }
  }
  const level = stoppedHours > 0 ? 'high' : belowHours > 0 ? 'medium' : 'low';
  return { stoppedHours, belowHours, lostTons, firstStockout, firstCritical, riskProducts, level };
}

export const RISK_LABEL = { high: 'Yüksek', medium: 'Orta', low: 'Düşük' };
