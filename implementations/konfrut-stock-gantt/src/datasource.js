// Data sources. The UI only talks to this interface:
//   load()            -> Promise<{ meta, positions, shipments, issues }>
//   subscribe(onData) -> unsubscribe()   (real-time push or polling)
// Demo data and real data never mix: each dataset carries meta.isDemo.

import { normalizeDataset } from './domain.js';
import { buildDemoPayload } from './demo-data.js';

export class DemoDataSource {
  constructor() { this.kind = 'demo'; }
  async load() {
    const now = Date.now();
    return normalizeDataset(buildDemoPayload(now), {
      isDemo: true,
      sourceLabel: 'DEMO verisi (sentetik)',
      loadedAt: now,
    });
  }
  // Demo has no live feed. Return a no-op so the app wiring stays identical.
  subscribe() { return () => {}; }
}

/**
 * Real ERP / TMS adapter. Expects two JSON endpoints that return the raw
 * contract documented in README.md:
 *   GET {baseUrl}/stock-positions  -> [ StockPosition ]
 *   GET {baseUrl}/shipments?from=ISO&to=ISO -> [ Shipment ]
 * Optional: {streamUrl} Server-Sent Events; any message triggers a reload.
 * Without a stream it polls every pollMs.
 */
export class RestDataSource {
  constructor({ baseUrl, streamUrl = null, pollMs = 60_000, headers = {} }) {
    this.kind = 'rest';
    Object.assign(this, { baseUrl, streamUrl, pollMs, headers });
  }
  async load() {
    const now = Date.now();
    const from = new Date(now - 24 * 3600e3).toISOString();
    const to = new Date(now + 96 * 3600e3).toISOString();
    const get = async (path) => {
      const res = await fetch(`${this.baseUrl}${path}`, { headers: this.headers });
      if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
      return res.json();
    };
    const [stockPositions, shipments] = await Promise.all([
      get('/stock-positions'),
      get(`/shipments?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
    ]);
    return normalizeDataset({ stockPositions, shipments }, { isDemo: false, sourceLabel: `ERP/TMS · ${this.baseUrl}`, loadedAt: now });
  }
  subscribe(onData, onError = () => {}) {
    const reload = () => this.load().then(onData, onError);
    if (this.streamUrl && typeof EventSource !== 'undefined') {
      const es = new EventSource(this.streamUrl);
      es.onmessage = reload;
      es.onerror = () => onError(new Error('Canlı akış bağlantısı kesildi'));
      return () => es.close();
    }
    const id = setInterval(reload, this.pollMs);
    return () => clearInterval(id);
  }
}

/** User-pasted JSON in the same contract (for trying real extracts offline). */
export class JsonDataSource {
  constructor(payload, label = 'Yapıştırılan JSON') { this.kind = 'json'; this.payload = payload; this.label = label; }
  async load() {
    return normalizeDataset(this.payload, { isDemo: false, sourceLabel: this.label, loadedAt: Date.now() });
  }
  subscribe() { return () => {}; }
}

/** Config: window.KONFRUT_GANTT_CONFIG = { source: 'rest', baseUrl, streamUrl, pollMs } */
export function createDataSource(config = {}) {
  if (config.source === 'rest' && config.baseUrl) return new RestDataSource(config);
  return new DemoDataSource();
}
