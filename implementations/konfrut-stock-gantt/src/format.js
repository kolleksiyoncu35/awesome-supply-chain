// Turkish formatting (Konfrut standard: 1.234,5 · DD.MM · "-" for negatives).
const n0 = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });
const n1 = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });
const pad = (v) => String(v).padStart(2, '0');
const DAYS = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];

export const num = (v, d = 0) => (d ? n1 : n0).format(v).replace('−', '-');
export const tons = (v) => `${num(v)} t`;
export const hours = (h) => {
  if (h == null || !Number.isFinite(h)) return '—';
  if (h >= 48) return `${num(h / 24, 1)} gün`;
  return `${num(h, 1)} sa`;
};
export const hoursAndDays = (h) => (Number.isFinite(h) ? `${num(h, 1)} sa · ${num(h / 24, 1)} gün` : '—');
export const time = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const date = (ms) => { const d = new Date(ms); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}`; };
export const dateTime = (ms) => (ms == null ? '—' : `${date(ms)} ${time(ms)}`);
export const dayLabel = (ms) => { const d = new Date(ms); return `${DAYS[d.getDay()]} ${date(ms)}.${d.getFullYear()}`; };
export const delta = (h) => (Math.abs(h) < 0.01 ? '±0 sa' : `${h > 0 ? '+' : '-'}${num(Math.abs(h), 1)} sa`);
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Value for <input type="datetime-local"> in local time. */
export const localInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
