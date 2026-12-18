// DEMO DATASET — synthetic numbers for the prototype. NOT real Konfrut, ERP or
// logistics data. Every factory, supplier, plate and shipment ID is marked DEMO.
// Times are generated relative to "now" so the 72-hour window always has content.
// The payload uses the same raw format a real ERP/TMS adapter must deliver
// (see README "Veri sözleşmesi"), so it goes through the same normalizer.

import { HOUR_MS } from './domain.js';

const F = {
  A: { factoryId: 'DEMO-FA', factoryName: 'Fabrika A (DEMO)' },
  B: { factoryId: 'DEMO-FB', factoryName: 'Fabrika B (DEMO)' },
  C: { factoryId: 'DEMO-FC', factoryName: 'Fabrika C (DEMO)' },
};
const P = {
  cilek: { productId: 'CILEK', productName: 'Çilek' },
  nar: { productId: 'NAR', productName: 'Nar' },
  havuc: { productId: 'SIYAH-HAVUC', productName: 'Siyah havuç' },
  diger: { productId: 'DIGER', productName: 'Diğer tarımsal hammaddeler' },
};

// [product, factory, stock t, t/hour, safety t, capacity t/h, measured h ago]
const POSITIONS = [
  [P.cilek, F.A, 106, 5.5, 45, 6.5, 0.5],
  [P.cilek, F.B, 70, 2.5, 25, 3, 0.5],
  [P.nar, F.B, 240, 4, 60, 5, 0.5],
  [P.havuc, F.A, 62, 3, 30, 4, 0.5],
  [P.diger, F.C, 85, 2, 20, 3, 0.5],
];

// [id, product, factory, supplier, vehicles, tons, departure h, ETA h, status]
// (hours relative to now; negative = past)
const SHIPMENTS = [
  ['0990', P.cilek, F.A, 'Tüccar A (DEMO)', 1, 25, -9, -1, 'AT_GATE'],
  ['1001', P.cilek, F.A, 'Tüccar A (DEMO)', 3, 66, -6, 14, 'IN_TRANSIT'],
  ['1002', P.cilek, F.A, 'Kooperatif B (DEMO)', 3, 72, -3, 26, 'IN_TRANSIT'],
  ['1005', P.cilek, F.A, 'Tüccar D (DEMO)', 3, 66, -1, 39, 'IN_TRANSIT'],
  ['1007', P.cilek, F.A, 'Kooperatif B (DEMO)', 3, 66, 30, 51, 'PLANNED'],
  ['1008', P.cilek, F.A, 'Tüccar A (DEMO)', 4, 88, 40, 62, 'PLANNED'],
  ['1010', P.cilek, F.B, 'Üretici Birliği C (DEMO)', 2, 44, -4, 20, 'IN_TRANSIT'],
  ['1011', P.cilek, F.B, 'Tüccar D (DEMO)', 2, 40, -2, 40, 'IN_TRANSIT'],
  ['1012', P.cilek, F.B, 'Üretici Birliği C (DEMO)', 2, 44, 36, 58, 'PLANNED'],
  ['1020', P.nar, F.B, 'Tüccar E (DEMO)', 4, 92, -10, 36, 'IN_TRANSIT'],
  ['1021', P.nar, F.B, 'Tüccar E (DEMO)', 3, 69, 40, 60, 'PLANNED'],
  ['1030', P.havuc, F.A, 'Kooperatif F (DEMO)', 2, 36, -7, -2, 'AT_GATE'],
  ['1031', P.havuc, F.A, 'Kooperatif F (DEMO)', 2, 38, -2, 10, 'IN_TRANSIT'],
  ['1032', P.havuc, F.A, 'Tüccar G (DEMO)', 3, 57, -1, 30, 'IN_TRANSIT'],
  ['1033', P.havuc, F.A, 'Kooperatif F (DEMO)', 2, 38, 34, 50, 'PLANNED'],
  ['1034', P.havuc, F.A, 'Tüccar G (DEMO)', 2, 38, 46, 64, 'PLANNED'],
  ['1040', P.diger, F.C, 'Tüccar H (DEMO)', 1, 22, -5, 18, 'IN_TRANSIT'],
  ['1041', P.diger, F.C, 'Tüccar H (DEMO)', 2, 40, -1, 40, 'IN_TRANSIT'],
  ['1042', P.diger, F.C, 'Üretici Birliği C (DEMO)', 1, 22, 44, 60, 'PLANNED'],
];

export function buildDemoPayload(now = Date.now()) {
  const at = (h) => new Date(now + h * HOUR_MS).toISOString();
  let plate = 0;
  return {
    stockPositions: POSITIONS.map(([p, f, stock, rate, safety, cap, ago]) => ({
      ...p, ...f,
      stockTons: stock,
      hourlyConsumptionTons: rate,
      dailyConsumptionTons: rate * 24,
      safetyStockTons: safety,
      productionCapacityTonsPerHour: cap,
      stockMeasuredAt: at(-ago),
    })),
    shipments: SHIPMENTS.map(([id, p, f, supplier, vehicles, tons, dep, eta, status]) => ({
      shipmentId: `DEMO-SH-${id}`,
      productId: p.productId,
      factoryId: f.factoryId,
      supplier,
      vehiclePlates: Array.from({ length: vehicles }, () => `DEMO-PLK-${String(++plate).padStart(3, '0')}`),
      vehicleCount: vehicles,
      tons,
      departureAt: status === 'PLANNED' ? null : at(dep),
      plannedLoadingAt: status === 'PLANNED' ? at(dep) : undefined,
      etaAt: at(eta),
      actualArrivalAt: status === 'AT_GATE' ? at(eta) : null,
      status,
    })),
  };
}
