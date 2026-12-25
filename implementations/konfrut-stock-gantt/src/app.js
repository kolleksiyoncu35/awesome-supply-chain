import { HOUR_MS, STATUS, STATUS_LABEL } from './domain.js';
import { SCENARIOS, RISK_LABEL, simulate, summarize } from './simulation.js';
import { createDataSource, JsonDataSource } from './datasource.js';
import { createStore } from './store.js';
import { createGantt } from './gantt.js';
import * as f from './format.js';

const HORIZON_H = 72;
const $ = (id) => document.getElementById(id);

const store = createStore();
let source = createDataSource(window.KONFRUT_GANTT_CONFIG);
let unsubscribe = () => {};
let data = null;
let preview = null;       // { id, eta } while dragging
let selectedId = null;
let lastToast = null;
let now = Date.now();

const gantt = createGantt($('gantt'), {
  onPreview(ship, eta) { preview = ship ? { id: ship.id, eta } : null; update('preview'); },
  onMove(ship, eta, opts = {}) {
    preview = null;
    const before = simulateWith(store.get());
    store.moveShipment(ship, eta);
    toastMove(ship, eta, before);
    if (opts.refocus) requestAnimationFrame(() => gantt.focusBlock(opts.refocus));
  },
  onSelect(ship) { selectedId = ship.id; update('select'); openDrawer(); },
});

// ---------------------------------------------------------------- data
async function loadFrom(src) {
  unsubscribe();
  source = src;
  $('src-error').hidden = true;
  try {
    const d = await src.load();
    applyData(d);
    unsubscribe = src.subscribe?.((nd) => applyData(nd), (err) => showSourceError(err)) ?? (() => {});
  } catch (err) {
    showSourceError(err);
  }
}

function applyData(d) {
  data = d;
  data.posById = new Map(d.positions.map((p) => [p.id, p]));
  store.reconcile(d.shipments);
  const factories = [...new Map(d.positions.map((p) => [p.factoryId, p.factoryName])).entries()];
  const sel = $('factory');
  const cur = store.get().factory;
  sel.innerHTML = `<option value="all">Tüm fabrikalar</option>${factories.map(([id, n]) => `<option value="${f.esc(id)}">${f.esc(n)}</option>`).join('')}`;
  sel.value = factories.some(([id]) => id === cur) ? cur : 'all';
  if (sel.value !== cur) store.setView({ factory: sel.value });
  renderSourceBadge();
  update('data');
}

function showSourceError(err) {
  $('src-error').hidden = false;
  $('src-error').textContent = `Veri kaynağına ulaşılamadı: ${err.message}. Ekrandaki veriler güncel olmayabilir; demo veriye otomatik geçilmez.`;
}

function renderSourceBadge() {
  const b = $('src-badge');
  b.textContent = data.meta.isDemo ? 'DEMO VERİ — gerçek ERP/lojistik verisi değildir' : `Kaynak: ${data.meta.sourceLabel}`;
  b.className = data.meta.isDemo ? 'demo' : 'live';
  $('src-meta').textContent = `${data.meta.sourceLabel} · yüklendi ${f.dateTime(data.meta.loadedAt)}${data.issues.length ? ` · ${data.issues.length} kayıt reddedildi` : ''}`;
  $('issues').hidden = !data.issues.length;
  $('issues').innerHTML = data.issues.length ? `<b>Reddedilen kayıtlar (veri sözleşmesine uymuyor):</b><ul>${data.issues.map((i) => `<li>${f.esc(i)}</li>`).join('')}</ul>` : '';
}

// ---------------------------------------------------------------- simulation
const visiblePositions = (st) => data.positions.filter((p) => st.factory === 'all' || p.factoryId === st.factory);
const visibleShipments = (st) => data.shipments.filter((s) => st.factory === 'all' || s.factoryId === st.factory);
const simulateWith = (st, scenarioId = st.scenarioId, override = null) =>
  simulate(data, { scenarioId, manualOffsets: st.manualOffsets, includePlanned: st.includePlanned, now, horizonH: HORIZON_H, override });

// ---------------------------------------------------------------- render
function update(reason) {
  if (!data) return;
  const st = store.get();
  const sim = simulateWith(st, st.scenarioId, preview);
  const positions = visiblePositions(st);
  const sum = summarize(sim, positions);
  const baseSim = simulateWith(st, 'base');
  const baseSum = summarize(baseSim, positions);
  const model = { data: { ...data, posById: data.posById }, posById: data.posById, sim, state: st, now, view: st.view, horizonH: HORIZON_H, positions, selectedId, reason };

  renderKpis(st, sim, sum, positions);
  renderAlerts(sim, sum, baseSim, positions, st);
  renderToolbar(st);
  if (reason === 'preview') gantt.updateDynamic(model); else gantt.render(model);
  if (reason !== 'preview') renderCompare(st, positions);
  if (selectedId) renderDrawer(sim, baseSim);
  const scLabel = SCENARIOS.find((s) => s.id === st.scenarioId).label + (preview ? ' (sürükleniyor…)' : '');
  $('scn-now').textContent = scLabel;
  $('scn-head').textContent = scLabel;
  void baseSum;
}

function kpi(id, value, unit, sub, tone = '') {
  const el = $(id);
  el.className = `kpi${el.classList.contains('big') ? ' big' : ''} ${tone}`;
  el.querySelector('.v').innerHTML = `${f.esc(value)}${unit ? `<span class="u">${f.esc(unit)}</span>` : ''}`;
  el.querySelector('.s').textContent = sub;
}

const TONE = { high: 'red', medium: 'amber', low: 'ok' };

function renderKpis(st, sim, sum, positions) {
  const ships = visibleShipments(st);
  const by = (status) => ships.filter((s) => s.status === status);
  const vc = (l) => l.reduce((a, s) => a + s.vehicleCount, 0);
  const tc = (l) => l.reduce((a, s) => a + s.tons, 0);
  const gate = by(STATUS.AT_GATE); const transit = by(STATUS.IN_TRANSIT); const planned = by(STATUS.PLANNED);
  kpi('k-gate', String(vc(gate)), 'araç', `${gate.length} sevkiyat · ${f.tons(tc(gate))}`);
  kpi('k-transit', String(vc(transit)), 'araç', `${transit.length} sevkiyat · ${planned.length} planlanan (gri)`);
  const onHand = positions.reduce((a, p) => a + sim.byPosition.get(p.id).onHand, 0);
  kpi('k-onhand', f.num(onHand), 't', 'Ölçülen stok − tüketim + kapıdaki araçlar');
  kpi('k-transit-t', f.num(tc(transit)), 't', `+ ${f.tons(tc(planned))} planlanan (gri)`);

  let min = null;
  for (const p of positions) { const r = sim.byPosition.get(p.id); if (!min || r.coverageHours < min.h) min = { h: r.coverageHours, p }; }
  if (min) kpi('k-cover', f.num(min.h, 1), `sa · ${f.num(min.h / 24, 1)} gün`, `En kısa: ${min.p.productName} · ${min.p.factoryName}, yeni araç gelmezse`, min.h < 12 ? 'red' : min.h < 24 ? 'amber' : '');
  else kpi('k-cover', '—', '', '');

  const rp = [...sum.riskProducts.entries()];
  const groups = new Set(positions.map((p) => p.productName)).size;
  kpi('k-risk', `${rp.length} / ${groups}`, 'ürün grubu', rp.length ? rp.map(([n, s]) => `${n} (${s === 'stop' ? 'duruş' : 'kritik'})`).join(', ') : 'Önümüzdeki 72 saatte risk yok', rp.some(([, s]) => s === 'stop') ? 'red' : rp.length ? 'amber' : '');

  const lvl = sum.level;
  kpi('k-stop', RISK_LABEL[lvl], lvl === 'high' ? `· ${f.hours(sum.stoppedHours)} duruş` : '',
    sum.firstStockout ? `İlk duruş ${f.dateTime(sum.firstStockout.at)} · ${sum.firstStockout.position.productName}, ~${f.tons(sum.lostTons)} kayıp üretim`
      : sum.firstCritical ? `Duruş yok; ilk kritik stok ${f.dateTime(sum.firstCritical.at)} · ${sum.firstCritical.position.productName}` : 'Tüm ürünler emniyet stoğu üzerinde',
    TONE[lvl]);

  // Headline = the finding of the selected scenario.
  const where = (x) => `${x.position.productName} · ${x.position.factoryName.replace(' (DEMO)', '')}`;
  $('headline').textContent = sum.firstStockout
    ? `Üretim duruşu riski: ${where(sum.firstStockout)} stoğu ${f.dateTime(sum.firstStockout.at)}'de tükeniyor`
    : sum.firstCritical
      ? `Duruş yok; ${where(sum.firstCritical)} ${f.dateTime(sum.firstCritical.at)}'de kritik seviyeye iniyor`
      : 'Önümüzdeki 72 saatte tüm ürünler emniyet stoğunun üzerinde';
  const chip = $('risk-chip');
  chip.className = `chip ${TONE[lvl]}`;
  chip.textContent = `Risk: ${RISK_LABEL[lvl]} · duruş ${f.hours(sum.stoppedHours)} · kritik altı ${f.num(sum.belowHours, 1)} ürün-sa`;
}

function renderAlerts(sim, sum, baseSim, positions, st) {
  const out = [];
  for (const p of positions) {
    const r = sim.byPosition.get(p.id);
    const b = baseSim.byPosition.get(p.id);
    const name = `${p.productName} · ${p.factoryName}`;
    const diff = st.scenarioId !== 'base' || preview ? diffText(r, b) : '';
    if (r.status === 'stop') out.push(['red', `<b>${f.esc(name)}:</b> stok ${f.dateTime(r.firstStockoutAt)}'de tükeniyor → ${f.hours(r.stoppedHours)} üretim duruşu, ~${f.tons(r.lostTons)} kayıp üretim. Kritik seviyeye ${f.dateTime(r.firstCriticalAt)}'de iniyor.${diff}`]);
    else if (r.status === 'critical') out.push(['amber', `<b>${f.esc(name)}:</b> ${f.dateTime(r.firstCriticalAt)}'de emniyet stoğunun (${f.tons(p.safetyStock)}) altına iniyor; toplam ${f.hours(r.belowHours)} kritik altında, en düşük ${f.tons(r.minStock)}.${diff}`]);
    else if (diff) out.push(['green', `<b>${f.esc(name)}:</b> güvende.${diff}`]);
    for (const a of r.arrivals.filter((a) => a.overdue)) out.push(['amber', `<b>${f.esc(a.id)}</b> (${f.esc(name)}): ETA geçti, araç fabrikaya ulaşmadı. Projeksiyonda varış "şimdi" kabul edildi; teyit edin.`]);
  }
  if (!out.length) out.push(['green', 'Seçili senaryoda 72 saat boyunca tüm ürün grupları emniyet stoğunun üzerinde.']);
  $('alerts').innerHTML = out.map(([t, h]) => `<div class="al ${t}">${h}</div>`).join('');
}

function diffText(r, b) {
  const ds = r.stoppedHours - b.stoppedHours;
  const dc = r.belowHours - b.belowHours;
  if (Math.abs(ds) < 0.05 && Math.abs(dc) < 0.05) return '';
  return ` <span class="diff">Başlangıç planına göre: duruş ${f.delta(ds)}, kritik altı ${f.delta(dc)}.</span>`;
}

function renderToolbar(st) {
  for (const b of document.querySelectorAll('[data-scn]')) {
    b.classList.toggle('on', b.dataset.scn === st.scenarioId);
    b.setAttribute('aria-pressed', b.dataset.scn === st.scenarioId);
  }
  for (const b of document.querySelectorAll('[data-view]')) {
    b.classList.toggle('on', b.dataset.view === st.view);
    b.setAttribute('aria-pressed', b.dataset.view === st.view);
  }
  $('undo').disabled = !store.canUndo();
  $('redo').disabled = !store.canRedo();
  $('reset').disabled = !store.isDirty();
  $('planned').checked = st.includePlanned;
  const n = Object.values(st.manualOffsets).filter((v) => v !== 0).length;
  $('manual-n').textContent = n ? ` (${n})` : '';
}

function renderCompare(st, positions) {
  const sims = SCENARIOS.map((sc) => {
    const sim = simulateWith(st, sc.id);
    return { sc, sim, sum: summarize(sim, positions) };
  });
  const maxStop = Math.max(1, ...sims.map((x) => x.sum.stoppedHours));
  const maxCrit = Math.max(1, ...sims.map((x) => x.sum.belowHours));
  const th = sims.map(({ sc }) => `<th class="${sc.id === st.scenarioId ? 'on' : ''}"><button data-scn="${sc.id}" class="th-btn">${sc.label}${sc.id === 'manual' && !Object.keys(st.manualOffsets).length ? '<small>değişiklik yok</small>' : ''}</button></th>`).join('');
  const row = (label, cell) => `<tr><th scope="row">${label}</th>${sims.map((x) => `<td class="${x.sc.id === st.scenarioId ? 'on' : ''}">${cell(x)}</td>`).join('')}</tr>`;
  const bar = (v, max, cls) => `<span class="mbar"><i class="${cls}" style="width:${(v / max) * 100}%"></i></span>`;
  const tone = { high: 'red', medium: 'amber', low: 'green' };
  let body = '';
  body += row('Üretim duruş riski', ({ sum }) => `<span class="badge ${tone[sum.level]}">${RISK_LABEL[sum.level]}</span>`);
  body += row('İlk stok tükenme', ({ sum }) => (sum.firstStockout ? `${f.dateTime(sum.firstStockout.at)}<small>${f.esc(sum.firstStockout.position.productName)} · ${f.esc(sum.firstStockout.position.factoryName)}</small>` : '—'));
  body += row('Toplam duruş süresi', ({ sum }) => `${f.hours(sum.stoppedHours)}${bar(sum.stoppedHours, maxStop, 'r')}`);
  body += row('Tahmini kayıp üretim', ({ sum }) => f.tons(sum.lostTons));
  body += row('Kritik stok altındaki süre', ({ sum }) => `${f.num(sum.belowHours, 1)} ürün-sa${bar(sum.belowHours, maxCrit, 'a')}`);
  body += row('Riskli ürün grupları', ({ sum }) => (sum.riskProducts.size ? [...sum.riskProducts.keys()].map(f.esc).join(', ') : '—'));
  for (const p of positions) {
    body += row(`<span class="sub">${f.esc(p.productName)} · ${f.esc(p.factoryName)}</span>`, ({ sim }) => {
      const r = sim.byPosition.get(p.id);
      const t = r.status === 'stop' ? `<i class="dot red"></i>Tükenme ${f.dateTime(r.firstStockoutAt)} · ${f.hours(r.stoppedHours)} duruş`
        : r.status === 'critical' ? `<i class="dot amber"></i>Kritik ${f.dateTime(r.firstCriticalAt)} · min ${f.tons(r.minStock)}`
          : `<i class="dot green"></i>Min ${f.tons(r.minStock)}`;
      return `<span class="cell-s">${t}</span>`;
    });
  }
  $('compare').innerHTML = `<table><thead><tr><th>Gösterge (72 sa)</th>${th}</tr></thead><tbody>${body}</tbody></table>`;
}

// ---------------------------------------------------------------- drawer
function openDrawer() { $('drawer').hidden = false; $('drawer').querySelector('.close').focus(); }
function closeDrawer() {
  const id = selectedId;
  selectedId = null;
  $('drawer').hidden = true;
  update('select');
  if (id) gantt.focusBlock(id);
}

function renderDrawer(sim, baseSim) {
  const s = data.shipments.find((x) => x.id === selectedId);
  if (!s) { closeDrawer(); return; }
  const p = data.posById.get(s.positionId);
  const eta = sim.etas.get(s.id);
  const off = (eta - s.etaAt) / HOUR_MS;
  const r = sim.byPosition.get(p.id);
  const b = baseSim.byPosition.get(p.id);
  const editable = s.status === STATUS.IN_TRANSIT;
  const impact = (x) => (x.status === 'stop' ? `Duruş ${f.dateTime(x.firstStockoutAt)} · ${f.hours(x.stoppedHours)}` : x.status === 'critical' ? `Kritik ${f.dateTime(x.firstCriticalAt)} · ${f.hours(x.belowHours)}` : `Güvende · min ${f.tons(x.minStock)}`);
  const rows = [
    ['Shipment ID', s.id], ['Ürün', p.productName], ['Fabrika', p.factoryName], ['Tedarikçi / tüccar', s.supplier],
    ['Araç plakası', s.plates.join(', ') || '—'], ['Araç sayısı', `${s.vehicleCount}`], ['Tonaj', f.tons(s.tons)],
    [s.status === STATUS.PLANNED ? 'Planlanan yükleme' : 'Çıkış zamanı', f.dateTime(s.departureAt ?? s.plannedLoadingAt)],
    ['ETA (kaynak sistem)', f.dateTime(s.etaAt)], ['ETA (aktif senaryo)', `${f.dateTime(eta)} (${f.delta(off)})`],
    ['Gerçek varış', f.dateTime(s.actualArrivalAt)], ['Sevkiyat durumu', STATUS_LABEL[s.status]], ['Veri kaynağı', data.meta.sourceLabel],
  ];
  $('drawer-body').innerHTML = `
    <h2>${f.esc(s.id)}</h2>
    <p class="muted">${f.esc(p.productName)} · ${s.vehicleCount} araç · ${f.tons(s.tons)}${data.meta.isDemo ? ' · <b>DEMO</b>' : ''}</p>
    <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${f.esc(v)}</dd>`).join('')}</dl>
    <h3>${f.esc(p.productName)} · ${f.esc(p.factoryName)} etkisi</h3>
    <dl class="impact"><dt>Başlangıç planı</dt><dd>${impact(b)}</dd><dt>Aktif senaryo</dt><dd>${impact(r)}</dd></dl>
    ${editable ? `
      <h3>ETA'yı değiştir</h3>
      <div class="eta-edit">
        <input type="datetime-local" id="eta-input" value="${f.localInput(eta)}" step="900" aria-label="Yeni ETA">
        <button id="eta-apply">Uygula</button>
      </div>
      <div class="nudges">${[-6, -1, 1, 6, 12].map((h) => `<button data-nudge="${h}">${h > 0 ? '+' : ''}${h} sa</button>`).join('')}</div>
      <button id="eta-reset" ${Math.abs(off) < 0.01 ? 'disabled' : ''}>Kaynak ETA'ya döndür</button>`
    : `<p class="muted">${s.status === STATUS.PLANNED ? 'Gri bloklar zirai onaylı, araç organizasyonu süren sevkiyatlardır; ETA sürüklemesi yalnızca yoldaki (mavi) araçlar için açıktır. Gecikme senaryoları bu sevkiyatları da kaydırır.' : ''}</p>`}`;
}

$('drawer').addEventListener('click', (e) => {
  const s = data.shipments.find((x) => x.id === selectedId);
  if (e.target.closest('.close')) return closeDrawer();
  if (!s) return;
  const cur = simulateWith(store.get()).etas.get(s.id);
  const n = e.target.closest('[data-nudge]');
  if (n) return gantt.isDragging() || moveTo(s, Math.max(now, cur + Number(n.dataset.nudge) * HOUR_MS));
  if (e.target.id === 'eta-apply') {
    const v = Date.parse($('eta-input').value);
    if (Number.isFinite(v)) moveTo(s, Math.max(now, v));
  }
  if (e.target.id === 'eta-reset') { store.resetShipment(s); }
});
function moveTo(s, eta) { const before = simulateWith(store.get()); store.moveShipment(s, eta); toastMove(s, eta, before); }

// ---------------------------------------------------------------- toast
function toastMove(ship, eta, before) {
  const after = simulateWith(store.get());
  const p = data.posById.get(ship.positionId);
  const a = after.byPosition.get(p.id); const b = before.byPosition.get(p.id);
  const off = (eta - ship.etaAt) / HOUR_MS;
  const eff = a.status === 'stop' ? `duruş ${f.hours(a.stoppedHours)} (${f.dateTime(a.firstStockoutAt)})` : a.status === 'critical' ? `kritik altı ${f.hours(a.belowHours)}` : 'güvende';
  const was = b.status === 'stop' ? `duruş ${f.hours(b.stoppedHours)}` : b.status === 'critical' ? `kritik altı ${f.hours(b.belowHours)}` : 'güvende';
  $('toast-msg').innerHTML = `<b>${f.esc(ship.id)}</b> ETA ${f.dateTime(eta)} (kaynağa göre ${f.delta(off)}). ${f.esc(p.productName)} · ${f.esc(p.factoryName)}: ${was} → <b>${eff}</b>.`;
  $('toast').hidden = false;
  clearTimeout(lastToast);
  lastToast = setTimeout(() => { $('toast').hidden = true; }, 9000);
}

// ---------------------------------------------------------------- controls
document.addEventListener('click', (e) => {
  const scn = e.target.closest('[data-scn]');
  if (scn) store.setScenario(scn.dataset.scn);
  const v = e.target.closest('[data-view]');
  if (v) store.setView({ view: v.dataset.view });
});
$('undo').onclick = () => store.undo();
$('redo').onclick = () => store.redo();
$('reset').onclick = () => store.resetAll();
$('toast-undo').onclick = () => { store.undo(); $('toast').hidden = true; };
$('planned').onchange = (e) => store.setView({ includePlanned: e.target.checked });
$('factory').onchange = (e) => store.setView({ factory: e.target.value });
document.addEventListener('keydown', (e) => {
  if (e.target.matches('input,textarea,select')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) { e.preventDefault(); store.undo(); }
  else if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); store.redo(); }
  else if (e.key === 'Escape' && !$('drawer').hidden && !gantt.isDragging()) closeDrawer();
});

$('json-load').onclick = () => {
  const out = $('json-msg');
  try {
    const payload = JSON.parse($('json-in').value);
    loadFrom(new JsonDataSource(payload)).then(() => { out.textContent = `${data.positions.length} stok kaydı, ${data.shipments.length} sevkiyat yüklendi${data.issues.length ? `; ${data.issues.length} kayıt reddedildi` : ''}.`; });
    store.resetAll();
  } catch (err) { out.textContent = `JSON okunamadı: ${err.message}`; }
};
$('json-demo').onclick = () => { loadFrom(createDataSource({})); $('json-msg').textContent = 'DEMO veriye dönüldü.'; };

store.subscribe((_, why) => { update(why); });
let resizeT;
const ro = new ResizeObserver(() => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (store.get().view === 'daily') update('resize'); }, 120); });
ro.observe($('gantt'));

// Clock: the "now" line and consumption advance every minute (real-time ready).
setInterval(() => { if (!gantt.isDragging()) { now = Date.now(); update('tick'); } }, 60_000);

// Keep the user's plan across page reloads in the Claude viewer.
window.claude?.hot?.snapshot?.(() => { const s = store.get(); return { scenarioId: s.scenarioId, manualOffsets: s.manualOffsets, includePlanned: s.includePlanned, view: s.view, factory: s.factory }; });
const boot = (saved = {}) => {
  if (saved && saved.manualOffsets) {
    store.setView({ includePlanned: saved.includePlanned ?? true, view: saved.view ?? 'hourly', factory: saved.factory ?? 'all' });
    if (Object.keys(saved.manualOffsets).length || saved.scenarioId !== 'base') {
      store.setView({ manualOffsets: saved.manualOffsets, scenarioId: saved.scenarioId });
    }
  }
  loadFrom(source);
};
if (window.claude?.hot?.ready) window.claude.hot.ready(boot); else boot(window.claude?.hot?.data ?? {});

window.__kfGantt = { store, get data() { return data; }, simulateWith };
