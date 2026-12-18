// Plan state with undo/redo. The source data is never mutated: the user's
// alternative plan is stored as ETA offsets (ms) per shipment on top of the
// source ETAs, so a live data refresh keeps the user's edits meaningful.

import { HOUR_MS, STATUS } from './domain.js';
import { SCENARIOS } from './simulation.js';

const clone = (o) => JSON.parse(JSON.stringify(o));

export function createStore(initial = {}) {
  let state = {
    scenarioId: 'base',
    manualOffsets: {},
    includePlanned: true,
    view: 'hourly',
    factory: 'all',
    ...initial,
  };
  const past = [];
  const future = [];
  const subs = new Set();
  const emit = (why) => subs.forEach((fn) => fn(state, why));

  const planOf = (s) => ({ scenarioId: s.scenarioId, manualOffsets: clone(s.manualOffsets) });
  const commit = (next, why) => {
    past.push(planOf(state));
    if (past.length > 200) past.shift();
    future.length = 0;
    state = { ...state, ...next };
    emit(why);
  };

  return {
    get: () => state,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    isDirty: () => state.scenarioId !== 'base' || Object.values(state.manualOffsets).some((v) => v !== 0),

    /** View-only settings: not part of the undo history. */
    setView(patch) { state = { ...state, ...patch }; emit('view'); },

    setScenario(scenarioId) {
      if (scenarioId === state.scenarioId) return;
      commit({ scenarioId }, 'scenario');
    },

    /**
     * Move one shipment to an absolute ETA. If a delay scenario is active the
     * manual plan is seeded from it, so what the user sees is what they edit.
     */
    moveShipment(shipment, newEta) {
      let offsets = state.manualOffsets;
      if (state.scenarioId !== 'manual') {
        const sc = SCENARIOS.find((x) => x.id === state.scenarioId);
        offsets = {};
        if (sc.delayH) for (const s of this.shipments ?? []) {
          if (s.status === STATUS.IN_TRANSIT || s.status === STATUS.PLANNED) offsets[s.id] = sc.delayH * HOUR_MS;
        }
      }
      offsets = { ...offsets, [shipment.id]: newEta - shipment.etaAt };
      commit({ scenarioId: 'manual', manualOffsets: offsets }, 'move');
    },

    resetShipment(shipment) {
      if (!(shipment.id in state.manualOffsets)) return;
      const offsets = { ...state.manualOffsets };
      delete offsets[shipment.id];
      commit({ scenarioId: 'manual', manualOffsets: offsets }, 'move');
    },

    resetAll() {
      if (!this.isDirty()) return;
      commit({ scenarioId: 'base', manualOffsets: {} }, 'reset');
    },

    undo() {
      if (!past.length) return;
      future.push(planOf(state));
      state = { ...state, ...past.pop() };
      emit('undo');
    },
    redo() {
      if (!future.length) return;
      past.push(planOf(state));
      state = { ...state, ...future.pop() };
      emit('redo');
    },

    /** Called after a live data refresh: drop edits of shipments that arrived or vanished. */
    reconcile(shipments) {
      this.shipments = shipments;
      const keep = new Set(shipments.filter((s) => s.status === STATUS.IN_TRANSIT || s.status === STATUS.PLANNED).map((s) => s.id));
      const offsets = Object.fromEntries(Object.entries(state.manualOffsets).filter(([id]) => keep.has(id)));
      state = { ...state, manualOffsets: offsets };
    },
  };
}
