// Domain model: the contract between any data source (ERP, TMS/logistics, DEMO)
// and the simulation/UI. Every source must produce records in this shape.

export const HOUR_MS = 3_600_000;

export const STATUS = Object.freeze({
  PLANNED: 'PLANNED',       // Zirai ekip onayı var, araç organizasyonu sürüyor (gri)
  IN_TRANSIT: 'IN_TRANSIT', // Yolda (mavi, sürüklenebilir)
  AT_GATE: 'AT_GATE',       // Fabrika önünde / kantarda bekliyor, kullanılabilir stok
  UNLOADED: 'UNLOADED',     // Boşaltıldı: stok ölçümüne zaten dahil
  CANCELLED: 'CANCELLED',
});

export const STATUS_LABEL = {
  PLANNED: 'Planlandı (zirai onay, araç organizasyonu)',
  IN_TRANSIT: 'Yolda',
  AT_GATE: 'Fabrika önünde',
  UNLOADED: 'Boşaltıldı',
  CANCELLED: 'İptal',
};

const toMs = (v, field, errors, { required = false } = {}) => {
  if (v === null || v === undefined || v === '') {
    if (required) errors.push(`${field} zorunlu`);
    return null;
  }
  const ms = typeof v === 'number' ? v : Date.parse(v);
  if (!Number.isFinite(ms)) { errors.push(`${field} geçersiz tarih: ${v}`); return null; }
  return ms;
};

const toNum = (v, field, errors, { min = 0 } = {}) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min) { errors.push(`${field} geçersiz sayı: ${v}`); return 0; }
  return n;
};

export const positionId = (productId, factoryId) => `${productId}@${factoryId}`;

/**
 * Stock position = one product group at one factory.
 * Accepts camelCase fields (see README for the ERP mapping).
 */
export function normalizePosition(raw) {
  const errors = [];
  const hourly = raw.hourlyConsumptionTons ?? (raw.dailyConsumptionTons != null ? raw.dailyConsumptionTons / 24 : undefined);
  const p = {
    id: positionId(raw.productId, raw.factoryId),
    productId: String(raw.productId ?? ''),
    productName: String(raw.productName ?? raw.productId ?? ''),
    factoryId: String(raw.factoryId ?? ''),
    factoryName: String(raw.factoryName ?? raw.factoryId ?? ''),
    stockTons: toNum(raw.stockTons, 'stockTons', errors),
    hourlyConsumption: toNum(hourly, 'hourlyConsumptionTons', errors),
    dailyConsumption: 0,
    safetyStock: toNum(raw.safetyStockTons, 'safetyStockTons', errors),
    capacityPerHour: raw.productionCapacityTonsPerHour != null ? toNum(raw.productionCapacityTonsPerHour, 'productionCapacityTonsPerHour', errors) : null,
    measuredAt: toMs(raw.stockMeasuredAt, 'stockMeasuredAt', errors, { required: true }),
  };
  p.dailyConsumption = raw.dailyConsumptionTons != null ? Number(raw.dailyConsumptionTons) : p.hourlyConsumption * 24;
  if (!p.productId) errors.push('productId zorunlu');
  if (!p.factoryId) errors.push('factoryId zorunlu');
  return { value: p, errors };
}

export function normalizeShipment(raw) {
  const errors = [];
  const status = String(raw.status ?? '').toUpperCase();
  if (!STATUS[status]) errors.push(`status bilinmiyor: ${raw.status}`);
  const s = {
    id: String(raw.shipmentId ?? ''),
    productId: String(raw.productId ?? ''),
    factoryId: String(raw.factoryId ?? ''),
    positionId: positionId(raw.productId, raw.factoryId),
    supplier: String(raw.supplier ?? '—'),
    plates: Array.isArray(raw.vehiclePlates) ? raw.vehiclePlates.map(String) : raw.vehiclePlates ? [String(raw.vehiclePlates)] : [],
    vehicleCount: Math.round(toNum(raw.vehicleCount ?? 1, 'vehicleCount', errors, { min: 1 })),
    tons: toNum(raw.tons, 'tons', errors),
    departureAt: toMs(raw.departureAt, 'departureAt', errors),
    plannedLoadingAt: toMs(raw.plannedLoadingAt, 'plannedLoadingAt', errors),
    etaAt: toMs(raw.etaAt, 'etaAt', errors, { required: status !== 'UNLOADED' && status !== 'CANCELLED' }),
    actualArrivalAt: toMs(raw.actualArrivalAt, 'actualArrivalAt', errors),
    status: STATUS[status] ?? STATUS.PLANNED,
  };
  if (!s.id) errors.push('shipmentId zorunlu');
  if (s.status === STATUS.AT_GATE && s.actualArrivalAt == null) s.actualArrivalAt = s.etaAt;
  return { value: s, errors };
}

/** Normalizes a full payload; invalid records are dropped and reported, never guessed. */
export function normalizeDataset(payload, meta) {
  const issues = [];
  const positions = [];
  const shipments = [];
  for (const raw of payload.stockPositions ?? []) {
    const { value, errors } = normalizePosition(raw);
    if (errors.length) issues.push(`Stok ${value.id}: ${errors.join(', ')}`); else positions.push(value);
  }
  const known = new Set(positions.map((p) => p.id));
  for (const raw of payload.shipments ?? []) {
    const { value, errors } = normalizeShipment(raw);
    if (!errors.length && !known.has(value.positionId)) errors.push(`stok kaydı olmayan ürün/fabrika: ${value.positionId}`);
    if (errors.length) issues.push(`Sevkiyat ${value.id || '?'}: ${errors.join(', ')}`); else shipments.push(value);
  }
  return { meta, positions, shipments, issues };
}
