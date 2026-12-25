// Gantt timeline: rows per product/factory, stock curve, available-stock bar,
// shipment blocks in non-overlapping lanes, pointer + keyboard drag of ETAs.

import { HOUR_MS, STATUS } from './domain.js';
import { stockAtTime } from './simulation.js';
import * as f from './format.js';

const CURVE_H = 96;
const CURVE_Y = 22;
const BAR_Y = CURVE_Y + CURVE_H + 8;
const BAR_H = 20;
const LANE_Y = BAR_Y + BAR_H + 10;
const SIZES = {
  hourly: { bw: 178, bh: 80, snap: 15 * 60e3 },
  daily: { bw: 138, bh: 66, snap: HOUR_MS },
};

// Round an axis maximum up to a short step (1, 1.5, 2, 2.5 … × 10^n) so the gridline labels are clean.
function niceCeil(v) {
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => n <= k)) * p;
}

export function createGantt(root, handlers) {
  const scroll = root.querySelector('.g-scroll');
  const tip = root.querySelector('.g-tip');
  const guide = root.querySelector('.g-guide');
  let m = null;          // last model
  let geo = null;        // geometry
  let drag = null;
  let firstRender = true;

  const x = (t) => ((t - geo.start) / HOUR_MS) * geo.pph;
  const tAt = (px) => geo.start + (px / geo.pph) * HOUR_MS;

  function geometry(model) {
    const { now, view } = model;
    const start = Math.floor(now / HOUR_MS) * HOUR_MS - 2 * HOUR_MS;
    const end = Math.ceil((now + model.horizonH * HOUR_MS) / HOUR_MS) * HOUR_MS + 2 * HOUR_MS;
    const spanH = (end - start) / HOUR_MS;
    const labelW = root.querySelector('.g-corner')?.offsetWidth || 240;
    const avail = Math.max(320, scroll.clientWidth - labelW - 2);
    const pph = view === 'daily' ? Math.max(9, avail / spanH) : 46;
    return { start, end, spanH, pph, w: Math.round(spanH * pph), ...SIZES[view] };
  }

  // ---------- axis ----------
  function axisHTML() {
    const { start, end, pph } = geo;
    const parts = [];
    const step = geo.pph >= 30 ? 1 : geo.pph >= 14 ? 3 : 6;
    for (let t = start; t <= end; t += HOUR_MS) {
      const d = new Date(t);
      const h = d.getHours();
      if (h === 0) parts.push(`<div class="g-day" style="left:${x(t)}px">${f.dayLabel(t)}</div>`);
      if (h % step === 0) parts.push(`<div class="g-hr${h === 0 ? ' mid' : ''}" style="left:${x(t)}px">${String(h).padStart(2, '0')}${pph >= 40 ? ':00' : ''}</div>`);
    }
    parts.push(`<div class="g-nowtag" style="left:${x(m.now)}px">Şimdi ${f.time(m.now)}</div>`);
    parts.push(`<div class="g-horizon" style="left:${x(m.sim.to)}px" title="Simülasyon ufku: 72 saat">72 sa ufku</div>`);
    return parts.join('');
  }

  function gridBg() {
    const step = geo.pph >= 30 ? 1 : geo.pph >= 14 ? 3 : 6;
    const days = [];
    for (let t = geo.start; t <= geo.end; t += HOUR_MS) if (new Date(t).getHours() === 0) days.push(x(t));
    return { step: step * geo.pph, days };
  }

  // ---------- curve ----------
  function curveSVG(pos, res) {
    const w = geo.w;
    const pts = res.points.filter((p) => p.t <= m.sim.to);
    const peak = Math.max(pos.safetyStock * 1.6, ...pts.filter((p) => p.t >= geo.start).map((p) => p.s), 1);
    const maxS = niceCeil(peak);
    const yMax = maxS;
    const y = (s) => CURVE_Y + CURVE_H - (s / yMax) * CURVE_H;
    const first = Math.max(geo.start, pts[0].t);
    const seq = [{ t: first, s: stockAtTime(pts, first) }, ...pts.filter((p) => p.t > first)];
    const line = seq.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.s).toFixed(1)}`).join('');
    const lastX = x(seq[seq.length - 1].t).toFixed(1);
    const area = `${line}L${lastX},${y(0)}L${x(first).toFixed(1)},${y(0)}Z`;
    const band = (iv, cls) => `<rect class="${cls}" x="${x(iv.start)}" y="${CURVE_Y}" width="${Math.max(1, x(iv.end) - x(iv.start))}" height="${CURVE_H}"/>`;
    const ys = y(pos.safetyStock);
    const dots = res.arrivals
      .filter((a) => a.at >= geo.start && a.at <= m.sim.to && a.kind !== 'gate')
      .map((a) => `<circle class="c-arr ${a.kind}" cx="${x(a.at)}" cy="${y(stockAtTime(pts, a.at))}" r="3.5"><title>${f.esc(a.id)} · +${f.tons(a.tons)} · ${f.dateTime(a.at)}</title></circle>`)
      .join('');
    const so = res.firstStockoutAt;
    const half = maxS / 2;
    return `
      <line class="c-grid" x1="0" x2="${w}" y1="${y(maxS)}" y2="${y(maxS)}"/>
      <line class="c-grid" x1="0" x2="${w}" y1="${y(half)}" y2="${y(half)}"/>
      ${res.below.map((iv) => band(iv, 'c-crit')).join('')}
      ${res.stopped.map((iv) => band(iv, 'c-stop')).join('')}
      <rect class="c-beyond" x="${x(m.sim.to)}" y="${CURVE_Y}" width="${Math.max(0, w - x(m.sim.to))}" height="${CURVE_H}"/>
      <path class="c-area" d="${area}"/>
      <line class="c-safety" x1="0" x2="${w}" y1="${ys}" y2="${ys}"/>
      <line class="c-base" x1="0" x2="${w}" y1="${y(0)}" y2="${y(0)}"/>
      <path class="c-line" d="${line}"/>
      ${dots}
      ${so ? `<path class="c-x" d="M${x(so) - 5},${y(0) - 5}l10,10m0,-10l-10,10"/>` : ''}
      <text class="c-lab safety" x="${x(m.now) + 6}" y="${ys - 4}">Emniyet stoğu ${f.tons(pos.safetyStock)}</text>
      ${[maxS, half].filter((v) => Math.abs(y(v) - ys) > 12).map((v) => `<text class="c-lab" x="${x(m.now) + 6}" y="${y(v) - 3}">${f.tons(v)}</text>`).join('')}`;
  }

  // ---------- markers & label (dynamic parts, redrawn during drag) ----------
  function markersHTML(pos, res) {
    const so = res.firstStockoutAt;
    const crit = res.firstCriticalAt;
    let h = `<div class="g-now" style="left:${x(m.now)}px"></div>`;
    if (crit && !(so && so - crit < 2 * HOUR_MS)) h += `<div class="g-crit-tag" style="left:${x(crit)}px">Kritik ${f.time(crit)}</div>`;
    if (so) h += `<div class="g-stockout" style="left:${x(so)}px"><span>Stok tükenir · ${f.dateTime(so)}</span></div>`;
    return h;
  }

  function stockBarHTML(pos, res) {
    const end = Math.min(m.now + res.coverageHours * HOUR_MS, geo.end);
    const x0 = x(m.now);
    const wpx = Math.max(4, x(end) - x0);
    const gate = res.arrivals.filter((a) => a.kind === 'gate').reduce((s, a) => s + a.tons, 0);
    const txt = `Mevcut ${f.tons(res.onHand)}${gate ? ` (${f.tons(gate)} kapıda)` : ''} · ${f.hours(res.coverageHours)} yeter`;
    return `<div class="g-stock" style="left:${x0}px;width:${wpx}px;top:${BAR_Y}px;height:${BAR_H}px" title="${f.esc(txt)}"><span>${f.esc(txt)}</span></div>`;
  }

  function badge(res) {
    if (res.status === 'stop') return `<span class="badge red">Duruş riski · ${f.dateTime(res.firstStockoutAt)}</span>`;
    if (res.status === 'critical') return `<span class="badge amber">Kritik altı · ${f.dateTime(res.firstCriticalAt)}</span>`;
    return '<span class="badge green">72 sa güvende</span>';
  }

  function labelHTML(pos, res) {
    const gate = m.data.shipments.filter((s) => s.positionId === pos.id && s.status === STATUS.AT_GATE);
    const gv = gate.reduce((s, x) => s + x.vehicleCount, 0);
    const gt = gate.reduce((s, x) => s + x.tons, 0);
    const minTone = res.minStock <= 0 ? 'red' : res.minStock < pos.safetyStock ? 'amber' : '';
    return `
      <div class="l-f">${f.esc(pos.factoryName)}</div>
      ${badge(res)}
      <dl class="mgrid">
        <div title="Ölçüm ${f.dateTime(pos.measuredAt)}"><dt>Stok · ${f.time(pos.measuredAt)}</dt><dd>${f.tons(pos.stockTons)}</dd></div>
        <div><dt>Kapıda</dt><dd>${gv ? `${gv} araç · ${f.num(gt)} t` : '—'}</dd></div>
        <div title="${f.num(pos.dailyConsumption)} t/gün"><dt>Tüketim</dt><dd>${f.num(pos.hourlyConsumption, 1)} t/sa</dd></div>
        <div><dt>Emniyet</dt><dd>${f.tons(pos.safetyStock)}</dd></div>
        <div><dt>Kapasite</dt><dd>${pos.capacityPerHour != null ? `${f.num(pos.capacityPerHour, 1)} t/sa` : '—'}</dd></div>
        <div class="${minTone}"><dt>72 sa min.</dt><dd>${f.tons(res.minStock)}</dd></div>
      </dl>`;
  }

  // ---------- blocks ----------
  function laneLayout(items) {
    const lanes = [];
    for (const it of items.sort((a, b) => a.left - b.left)) {
      let i = lanes.findIndex((end) => end + 6 <= it.left);
      if (i === -1) { i = lanes.length; lanes.push(0); }
      lanes[i] = it.left + geo.bw;
      it.lane = i;
    }
    return Math.max(1, lanes.length);
  }

  function blockHTML(it) {
    const { s, eta } = it;
    const off = eta - s.etaAt;
    const moved = Math.abs(off) > 1000;
    const draggable = s.status === STATUS.IN_TRANSIT;
    const pos = m.posById.get(s.positionId);
    const beyond = eta > m.sim.to;
    const overdue = s.status === STATUS.IN_TRANSIT && eta < m.now;
    const cls = ['blk', s.status, moved && 'moved', beyond && 'beyond', overdue && 'overdue', s.status === STATUS.PLANNED && !m.state.includePlanned && 'excluded', m.selectedId === s.id && 'sel'].filter(Boolean).join(' ');
    const etaTxt = s.status === STATUS.PLANNED ? 'Plan. varış' : 'ETA';
    const sub = moved ? `<span class="dl">${f.delta(off / HOUR_MS)}</span> ` : '';
    const label = `${pos.productName}, ${s.vehicleCount} araç, ${f.tons(s.tons)}, ${etaTxt} ${f.dateTime(eta)}, ${s.supplier}${draggable ? '. Ok tuşlarıyla 1 saat, Shift ile 6 saat kaydırın.' : ''}`;
    return `<div class="${cls}" data-id="${f.esc(s.id)}" tabindex="0" role="button" aria-label="${f.esc(label)}"
      style="left:${it.left}px;top:${LANE_Y + it.lane * (geo.bh + 6)}px;width:${geo.bw}px;height:${geo.bh}px">
      <b>${f.esc(pos.productName)}</b>
      <div><strong>${s.vehicleCount} araç · ${f.tons(s.tons)}</strong> ${sub}</div>
      <div>${etaTxt} ${f.dateTime(eta)}${beyond ? ' · ufuk dışı' : ''}${overdue ? ' · ETA geçti' : ''}</div>
      <div>${f.esc(s.supplier)}</div>
      ${geo.bh >= 76 ? `<div class="id">${f.esc(s.id)}</div>` : ''}
    </div>`;
  }

  // ---------- render ----------
  function render(model) {
    const keepCenter = !firstRender && geo && geo.pph !== undefined ? tAt(scroll.scrollLeft + scroll.clientWidth / 2) : null;
    m = model;
    geo = geometry(model);
    root.style.setProperty('--tw', `${geo.w}px`);
    const g = gridBg();
    const gridStyle = `background-size:${g.step}px 100%`;
    const edges = [0, ...g.days, geo.w];
    const dayLines = g.days.map((d) => `<i class="g-dayline" style="left:${d}px"></i>`).join('')
      + edges.slice(0, -1).map((d, i) => (i % 2 ? `<i class="g-dayband" style="left:${d}px;width:${edges[i + 1] - d}px"></i>` : '')).join('');

    const groups = [];
    for (const pos of model.positions) {
      let grp = groups.find((x) => x.name === pos.productName);
      if (!grp) groups.push((grp = { name: pos.productName, items: [] }));
      grp.items.push(pos);
    }

    let rows = '';
    for (const grp of groups) {
      const st = grp.items.map((p) => model.sim.byPosition.get(p.id).status);
      const gs = st.includes('stop') ? 'red' : st.includes('critical') ? 'amber' : 'green';
      const gtxt = gs === 'red' ? 'Duruş riski' : gs === 'amber' ? 'Kritik stok' : 'Güvende';
      rows += `<div class="g-group"><div class="g-glabel"><i class="dot ${gs}" aria-hidden="true"></i>${f.esc(grp.name)}<small>${grp.items.length} fabrika · ${gtxt}</small></div><div class="g-gtrack"></div></div>`;
      for (const pos of grp.items) {
        const res = model.sim.byPosition.get(pos.id);
        const items = model.data.shipments
          .filter((s) => s.positionId === pos.id && (s.status === STATUS.IN_TRANSIT || s.status === STATUS.PLANNED))
          .map((s) => {
            const eta = model.sim.etas.get(s.id);
            return { s, eta, left: Math.min(Math.max(0, x(eta)), geo.w - geo.bw) };
          });
        const lanes = laneLayout(items);
        const h = LANE_Y + lanes * (geo.bh + 6) + 4;
        rows += `<div class="g-row" data-pos="${f.esc(pos.id)}">
          <div class="g-label"><div class="l-p">${f.esc(pos.productName)}</div><div class="l-dyn">${labelHTML(pos, res)}</div></div>
          <div class="g-track" style="height:${h}px;${gridStyle}">
            ${dayLines}
            <svg class="g-curve" width="${geo.w}" height="${CURVE_Y + CURVE_H + 2}" aria-label="${f.esc(pos.productName)} stok projeksiyonu">${curveSVG(pos, res)}</svg>
            <div class="g-dyn">${stockBarHTML(pos, res)}${markersHTML(pos, res)}</div>
            ${items.map(blockHTML).join('')}
          </div>
        </div>`;
      }
    }

    root.querySelector('.g-axis').innerHTML = axisHTML();
    root.querySelector('.g-body').innerHTML = rows || '<div class="g-empty">Bu filtre için kayıt yok.</div>';

    if (firstRender) {
      scroll.scrollLeft = Math.max(0, x(model.now) - 60);
      firstRender = false;
    } else if (keepCenter != null && model.reason === 'view') {
      scroll.scrollLeft = Math.max(0, x(keepCenter) - scroll.clientWidth / 2);
    }
    cornerDate();
  }

  // The day under the left edge of the timeline, so the date never scrolls out of view.
  function cornerDate() {
    const el = root.querySelector('#g-cdate');
    if (el && geo) el.textContent = f.dayLabel(tAt(scroll.scrollLeft + 4));
  }
  scroll.addEventListener('scroll', cornerDate, { passive: true });

  /** Redraw only what a dragged ETA changes; blocks stay put so the pointer capture survives. */
  function updateDynamic(model) {
    m = model;
    for (const row of root.querySelectorAll('.g-row')) {
      const pos = model.posById.get(row.dataset.pos);
      const res = model.sim.byPosition.get(pos.id);
      row.querySelector('.g-curve').innerHTML = curveSVG(pos, res);
      row.querySelector('.g-dyn').innerHTML = stockBarHTML(pos, res) + markersHTML(pos, res);
      row.querySelector('.l-dyn').innerHTML = labelHTML(pos, res);
    }
  }

  // ---------- interaction ----------
  const shipById = (id) => m.data.shipments.find((s) => s.id === id);
  const contentX = (clientX) => clientX - scroll.getBoundingClientRect().left + scroll.scrollLeft - (root.querySelector('.g-corner').offsetWidth);

  function showGuide(eta, orig) {
    guide.style.display = 'block';
    guide.style.left = `${root.querySelector('.g-corner').offsetWidth + x(eta) - scroll.scrollLeft}px`;
    guide.querySelector('span').textContent = `${f.dateTime(eta)} · ${f.delta((eta - orig) / HOUR_MS)}`;
  }

  function moveDrag(clientX, shift) {
    const d = drag;
    const dx = contentX(clientX) - d.startCX;
    if (!d.moved && Math.abs(dx) < 4) return;
    if (!d.moved) { d.moved = true; d.el.classList.add('drag'); root.classList.add('dragging'); }
    const snap = shift ? 60e3 : geo.snap;
    // Snap the shift (not the clock time) so "+12 sa" stays exact from any ETA.
    let eta = d.orig + Math.round(((dx / geo.pph) * HOUR_MS) / snap) * snap;
    eta = Math.min(Math.max(eta, Math.ceil(m.now / 60e3) * 60e3), geo.end - HOUR_MS);
    const left = Math.min(Math.max(0, x(eta)), geo.w - geo.bw);
    d.el.style.transform = `translateX(${left - d.baseLeft}px)`;
    showGuide(eta, d.ship.etaAt);
    if (eta !== d.eta) {
      d.eta = eta;
      cancelAnimationFrame(d.raf);
      d.raf = requestAnimationFrame(() => handlers.onPreview(d.ship, eta));
    }
  }

  scroll.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.blk');
    if (!el || e.button !== 0) return;
    const ship = shipById(el.dataset.id);
    if (ship.status !== STATUS.IN_TRANSIT) return; // click handles the rest
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    drag = { el, ship, orig: m.sim.etas.get(ship.id), eta: m.sim.etas.get(ship.id), startCX: contentX(e.clientX), baseLeft: parseFloat(el.style.left), moved: false, lastX: e.clientX, shift: e.shiftKey };
    el.focus({ preventScroll: true });
  });

  scroll.addEventListener('pointermove', (e) => {
    if (drag) { drag.lastX = e.clientX; drag.shift = e.shiftKey; moveDrag(e.clientX, e.shiftKey); return; }
    const svg = e.target.closest('.g-curve');
    if (!svg) { tip.hidden = true; return; }
    const row = svg.closest('.g-row');
    const res = m.sim.byPosition.get(row.dataset.pos);
    const t = tAt(contentX(e.clientX));
    if (t < res.points[0].t || t > m.sim.to) { tip.hidden = true; return; }
    const r = root.getBoundingClientRect();
    tip.hidden = false;
    tip.textContent = `${f.dateTime(t)} · ${f.tons(stockAtTime(res.points, t))}`;
    tip.style.left = `${e.clientX - r.left + 12}px`;
    tip.style.top = `${e.clientY - r.top - 30}px`;
  });
  scroll.addEventListener('pointerleave', () => { tip.hidden = true; });

  // Auto-scroll while dragging near the edges.
  (function edgeScroll() {
    if (drag?.moved) {
      const r = scroll.getBoundingClientRect();
      const lw = root.querySelector('.g-corner').offsetWidth;
      const v = drag.lastX > r.right - 28 ? 7 : drag.lastX < r.left + lw + 28 ? -7 : 0;
      if (v) { scroll.scrollLeft += v; moveDrag(drag.lastX, drag.shift); }
    }
    requestAnimationFrame(edgeScroll);
  })();

  const endDrag = (commit) => {
    const d = drag;
    drag = null;
    guide.style.display = 'none';
    root.classList.remove('dragging');
    cancelAnimationFrame(d.raf);
    if (!d.moved) { handlers.onSelect(d.ship); return; }
    if (commit && d.eta !== d.orig) handlers.onMove(d.ship, d.eta);
    else handlers.onPreview(null);
  };
  scroll.addEventListener('pointerup', (e) => { if (drag) endDrag(true); else { const el = e.target.closest('.blk'); if (el && e.button === 0) handlers.onSelect(shipById(el.dataset.id)); } });
  scroll.addEventListener('pointercancel', () => { if (drag) endDrag(false); });
  scroll.addEventListener('lostpointercapture', () => { if (drag) endDrag(true); });

  scroll.addEventListener('keydown', (e) => {
    const el = e.target.closest?.('.blk');
    if (!el) return;
    const ship = shipById(el.dataset.id);
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handlers.onSelect(ship); return; }
    if (drag && e.key === 'Escape') { drag.el.style.transform = ''; endDrag(false); return; }
    if (ship.status !== STATUS.IN_TRANSIT) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const step = (e.shiftKey ? 6 : 1) * HOUR_MS * (e.key === 'ArrowRight' ? 1 : -1);
      const eta = Math.max(m.sim.etas.get(ship.id) + step, m.now);
      handlers.onMove(ship, eta, { refocus: ship.id });
    }
  });

  return {
    render,
    updateDynamic,
    focusBlock(id) { root.querySelector(`.blk[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }); },
    scrollToTime(t) { scroll.scrollTo({ left: Math.max(0, x(t) - scroll.clientWidth / 3), behavior: 'smooth' }); },
    isDragging: () => !!drag,
  };
}
