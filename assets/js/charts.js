// Small SVG chart kit: one y-axis, thin marks, hover + keyboard tooltips, legends for 2+ series.
import { esc, fmtMonth } from './data.js';

const NS = 'http://www.w3.org/2000/svg';
export const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s7)', 'var(--s8)'];

function niceStep(range, target = 5) {
  const raw = range / Math.max(1, target);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return step * mag;
}
export function niceTicks(min, max, target = 5) {
  if (!isFinite(min) || !isFinite(max)) return [0, 1];
  if (min === max) { const pad = Math.abs(min) * 0.1 || 1; min -= pad; max += pad; }
  const step = niceStep(max - min, target);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.abs(v) < step / 1e6 ? 0 : v);
  return ticks;
}

function legendHTML(series) {
  if (series.length < 2) return '';
  return `<div class="legend">${series.map(s => `<span><i class="${s.dashed ? 'dashed' : ''}" style="--c:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>`;
}

function mount(el, html) {
  el.innerHTML = html;
  el.classList.add('chart');
}

function observe(el, draw) {
  let width = 0;
  const run = () => {
    const w = Math.round(el.getBoundingClientRect().width);
    if (w && w !== width) { width = w; draw(w); }
  };
  if (el._ro) el._ro.disconnect();
  el._ro = new ResizeObserver(() => requestAnimationFrame(run));
  el._ro.observe(el);
  run();
}

function placeTip(tip, el, x, y) {
  const box = el.getBoundingClientRect();
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  let left = x + 14, top = y - th - 10;
  if (left + tw > box.width) left = x - tw - 14;
  if (left < 0) left = 0;
  if (top < 0) top = y + 14;
  tip.style.left = left + 'px';
  tip.style.top = top + 'px';
}

/**
 * Line chart over months.
 * series: [{name, values, color?, dashed?}]  values align with months (null = gap)
 * fmt: value -> string (axis + tooltip); zero: force 0 into the domain
 */
export function lineChart(el, { months, series, height = 260, fmt = v => String(v), axisFmt, zero = false, label = '' }) {
  series = series.map((s, i) => ({ color: SERIES[i % 8], ...s }));
  const all = series.flatMap(s => s.values.filter(v => v != null && isFinite(v)));
  if (!all.length) { el.innerHTML = '<div class="empty">표시할 관측값이 없습니다.</div>'; return; }
  mount(el, legendHTML(series) + '<div class="plot"></div><div class="tip" hidden></div>');
  const plot = el.querySelector('.plot'), tip = el.querySelector('.tip');
  let lo = Math.min(...all), hi = Math.max(...all);
  if (zero || (lo < 0 && hi > 0)) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  const ticks = niceTicks(lo, hi);
  const y0 = ticks[0], y1 = ticks[ticks.length - 1];
  const af = axisFmt || fmt;
  let current = -1, geom = null;

  function draw(W) {
    const H = height, m = { l: Math.min(70, 14 + 7.2 * Math.max(...ticks.map(t => af(t).length))), r: 14, t: 10, b: 26 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const x = i => m.l + (months.length < 2 ? iw / 2 : (i / (months.length - 1)) * iw);
    const y = v => m.t + ih - ((v - y0) / (y1 - y0 || 1)) * ih;
    geom = { x, y, m, iw, ih, W, H };
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('aria-hidden', 'true');
    let s = '';
    for (const t of ticks) {
      s += `<line class="${t === 0 && y0 < 0 ? 'zero-line' : 'grid-line'}" x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}"/>`;
      s += `<text x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end">${esc(af(t))}</text>`;
    }
    const nLabels = Math.max(2, Math.min(7, Math.floor(iw / 78)));
    const step = Math.max(1, Math.round((months.length - 1) / (nLabels - 1)));
    for (let i = 0; i < months.length; i += step) {
      const anchor = i === 0 ? 'start' : 'middle';
      s += `<text x="${x(i)}" y="${H - 6}" text-anchor="${anchor}">${fmtMonth(months[i])}</text>`;
    }
    s += `<line class="axis-line" x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih}" y2="${m.t + ih}"/>`;
    for (const se of series) {
      let d = '', pen = false;
      se.values.forEach((v, i) => {
        if (v == null || !isFinite(v)) { pen = false; return; }
        d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
        pen = true;
      });
      s += `<path class="series ${se.dashed ? 'dashed' : ''}" d="${d}" style="stroke:${se.color}"/>`;
      const li = se.values.length - 1 - [...se.values].reverse().findIndex(v => v != null && isFinite(v));
      if (li >= 0 && li < se.values.length) s += `<circle class="end-dot" cx="${x(li)}" cy="${y(se.values[li])}" r="4" style="fill:${se.color}"/>`;
    }
    s += '<g class="hover"></g>';
    s += `<rect x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent" class="hit"/>`;
    svg.innerHTML = s;
    plot.replaceChildren(svg);
    const hit = svg.querySelector('.hit');
    hit.addEventListener('mousemove', e => {
      const r = svg.getBoundingClientRect();
      const px = (e.clientX - r.left) * (W / r.width);
      show(Math.round(((px - m.l) / iw) * (months.length - 1)), e.clientX - el.getBoundingClientRect().left, e.clientY - el.getBoundingClientRect().top);
    });
    hit.addEventListener('mouseleave', hide);
    if (current >= 0) show(current);
  }

  function show(i, cx, cy) {
    if (!geom) return;
    i = Math.max(0, Math.min(months.length - 1, i));
    current = i;
    const { x, y, m, ih, W } = geom;
    const g = el.querySelector('.hover');
    let s = `<line class="crosshair" x1="${x(i)}" x2="${x(i)}" y1="${m.t}" y2="${m.t + ih}"/>`;
    const rows = [];
    for (const se of series) {
      const v = se.values[i];
      if (v != null && isFinite(v)) s += `<circle class="end-dot" cx="${x(i)}" cy="${y(v)}" r="4.5" style="fill:${se.color}"/>`;
      rows.push(`<div class="row"><span><i style="--c:${se.color}"></i>${esc(se.name)}</span><span class="num">${v == null ? '—' : esc(fmt(v))}</span></div>`);
    }
    g.innerHTML = s;
    tip.innerHTML = `<b>${fmtMonth(months[i])}</b>${rows.join('')}`;
    tip.hidden = false;
    const scale = el.querySelector('svg').getBoundingClientRect().width / W;
    placeTip(tip, el, cx ?? x(i) * scale, cy ?? (m.t + 20) * scale);
  }
  function hide() { current = -1; const g = el.querySelector('.hover'); if (g) g.innerHTML = ''; tip.hidden = true; }

  el.tabIndex = 0;
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', label || series.map(s => s.name).join(', '));
  el.onkeydown = e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      show((current < 0 ? months.length - 1 : current) + (e.key === 'ArrowLeft' ? -1 : 1));
    } else if (e.key === 'Escape') hide();
  };
  el.onfocus = () => { if (current < 0) show(months.length - 1); };
  el.onblur = hide;
  observe(plot, draw);
}

/** Column chart for one series over months (values may be negative). */
export function columnChart(el, { months, values, height = 220, fmt = v => String(v), axisFmt, color = SERIES[0], label = '', highlight = -1 }) {
  const all = values.filter(v => v != null && isFinite(v));
  if (!all.length) { el.innerHTML = '<div class="empty">표시할 관측값이 없습니다.</div>'; return; }
  mount(el, '<div class="plot"></div><div class="tip" hidden></div>');
  const plot = el.querySelector('.plot'), tip = el.querySelector('.tip');
  const ticks = niceTicks(Math.min(0, ...all), Math.max(0, ...all));
  const y0 = ticks[0], y1 = ticks[ticks.length - 1];
  const af = axisFmt || fmt;
  let current = -1, geom;
  function draw(W) {
    const H = height, m = { l: Math.min(70, 14 + 7.2 * Math.max(...ticks.map(t => af(t).length))), r: 10, t: 10, b: 26 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b, band = iw / months.length;
    const bw = Math.max(2, Math.min(24, band * 0.62));
    const y = v => m.t + ih - ((v - y0) / (y1 - y0 || 1)) * ih;
    const cx = i => m.l + band * (i + 0.5);
    geom = { cx, y, m, ih, W, band };
    let s = '';
    for (const t of ticks) {
      s += `<line class="${t === 0 ? 'axis-line' : 'grid-line'}" x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}"/>`;
      s += `<text x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end">${esc(af(t))}</text>`;
    }
    const nLabels = Math.max(2, Math.min(8, Math.floor(iw / 70)));
    const step = Math.max(1, Math.ceil(months.length / nLabels));
    for (let i = months.length - 1; i >= 0; i -= step) s += `<text x="${cx(i)}" y="${H - 6}" text-anchor="middle">${fmtMonth(months[i])}</text>`;
    values.forEach((v, i) => {
      if (v == null || !isFinite(v)) return;
      const top = y(Math.max(v, 0)), bot = y(Math.min(v, 0)), h = Math.max(1, bot - top), r = Math.min(4, h / 2, bw / 2);
      const x0 = cx(i) - bw / 2, x1 = cx(i) + bw / 2;
      const d = v >= 0
        ? `M${x0},${bot}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x1 - r}Q${x1},${top} ${x1},${top + r}V${bot}Z`
        : `M${x0},${top}V${bot - r}Q${x0},${bot} ${x0 + r},${bot}H${x1 - r}Q${x1},${bot} ${x1},${bot - r}V${top}Z`;
      const fill = typeof color === 'function' ? color(v, i) : color;
      s += `<path d="${d}" style="fill:${fill};opacity:${highlight >= 0 && i !== highlight ? .55 : 1}"/>`;
    });
    s += '<g class="hover"></g>';
    s += `<rect x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent" class="hit"/>`;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = s;
    plot.replaceChildren(svg);
    const hit = svg.querySelector('.hit');
    hit.addEventListener('mousemove', e => {
      const r = svg.getBoundingClientRect();
      const px = (e.clientX - r.left) * (W / r.width);
      const box = el.getBoundingClientRect();
      show(Math.floor((px - m.l) / band), e.clientX - box.left, e.clientY - box.top);
    });
    hit.addEventListener('mouseleave', hide);
  }
  function show(i, px, py) {
    if (!geom) return;
    i = Math.max(0, Math.min(months.length - 1, i));
    current = i;
    const { cx, m, ih, band, W } = geom;
    el.querySelector('.hover').innerHTML = `<rect x="${cx(i) - band / 2}" y="${m.t}" width="${band}" height="${ih}" style="fill:var(--text);opacity:.06"/>`;
    tip.innerHTML = `<b>${fmtMonth(months[i])}</b><div class="row"><span>${esc(label)}</span><span class="num">${values[i] == null ? '—' : esc(fmt(values[i]))}</span></div>`;
    tip.hidden = false;
    const scale = el.querySelector('svg').getBoundingClientRect().width / W;
    placeTip(tip, el, px ?? cx(i) * scale, py ?? (m.t + 20) * scale);
  }
  function hide() { current = -1; const g = el.querySelector('.hover'); if (g) g.innerHTML = ''; tip.hidden = true; }
  el.tabIndex = 0;
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', label);
  el.onkeydown = e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); show((current < 0 ? months.length - 1 : current) + (e.key === 'ArrowLeft' ? -1 : 1)); }
    else if (e.key === 'Escape') hide();
  };
  el.onfocus = () => { if (current < 0) show(months.length - 1); };
  el.onblur = hide;
  observe(plot, draw);
}

/** Horizontal bars (rankings, shares). rows: [{name, sub?, value, label, color?, title?}] */
export function barList(el, rows, { color = SERIES[0], diverging = false } = {}) {
  if (!rows.length) { el.innerHTML = '<div class="empty">표시할 항목이 없습니다.</div>'; return; }
  const vals = rows.map(r => r.value).filter(v => v != null && isFinite(v));
  const maxPos = Math.max(0, ...vals), maxNeg = Math.max(0, ...vals.map(v => -v));
  const span = diverging ? maxPos + maxNeg || 1 : maxPos || 1;
  const zero = diverging ? (maxNeg / span) * 100 : 0;
  el.innerHTML = `<div class="bars" role="list">${rows.map(r => {
    const v = r.value ?? 0;
    const w = (Math.abs(v) / span) * 100;
    const left = v >= 0 ? zero : zero - w;
    const c = r.color || (typeof color === 'function' ? color(v) : color);
    return `<div class="bar-row" role="listitem" tabindex="0" title="${esc(r.title || `${r.name}: ${r.label}`)}">
      <span class="name">${esc(r.name)}${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span>
      <span class="bar-track">${diverging ? `<span class="bar-zero" style="left:${zero}%"></span>` : ''}<span class="bar-fill ${v < 0 ? 'neg' : ''}" style="left:${left}%;width:${Math.max(w, v ? 0.6 : 0)}%;--c:${c}"></span></span>
      <span class="val">${r.labelHTML || esc(r.label)}</span></div>`;
  }).join('')}</div>`;
}

/** Diverging cell color for growth rates (Korean convention: rises red, falls blue). */
export function growthColor(x, cap = 1) {
  if (x == null || !isFinite(x)) return { bg: 'transparent', ink: '' };
  const t = Math.min(1, Math.abs(x) / cap);
  const step = t < 0.04 ? 0 : t < 0.2 ? 1 : t < 0.4 ? 2 : t < 0.65 ? 3 : t < 0.9 ? 4 : 5;
  if (step === 0) return { bg: 'var(--mid)', ink: 'light-ink' };
  const side = x > 0 ? 'pos' : 'neg';
  return { bg: `var(--${side}-${step})`, ink: step >= 4 ? 'dark-ink' : 'light-ink' };
}
export function growthScaleHTML(cap = 1) {
  const steps = [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5];
  const pct = Math.round(cap * 100);
  return `<div class="scale"><b style="margin-right:6px">전년 대비</b>-${pct}% 이하 ${steps.map(s => `<span style="background:var(--${s === 0 ? 'mid' : (s > 0 ? 'pos-' + s : 'neg-' + -s)})"></span>`).join('')} +${pct}% 이상</div>`;
}

/** Squarified treemap. items: [{name, value, color, title}] */
export function treemap(el, items, { height = 380 } = {}) {
  items = items.filter(d => d.value > 0).sort((a, b) => b.value - a.value);
  if (!items.length) { el.innerHTML = '<div class="empty">표시할 항목이 없습니다.</div>'; return; }
  el.classList.add('treemap');
  el.innerHTML = '<div class="plot"></div><div class="tip" hidden></div>';
  const plot = el.querySelector('.plot'), tip = el.querySelector('.tip');
  function layout(W, H) {
    const total = items.reduce((t, d) => t + d.value, 0);
    const scale = (W * H) / total;
    const nodes = items.map(d => ({ ...d, area: d.value * scale }));
    const out = [];
    let x = 0, y = 0, w = W, h = H, row = [];
    const worst = (row, side) => {
      const s = row.reduce((t, d) => t + d.area, 0);
      const mx = Math.max(...row.map(d => d.area)), mn = Math.min(...row.map(d => d.area));
      return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
    };
    const flush = () => {
      const s = row.reduce((t, d) => t + d.area, 0);
      if (w >= h) {
        const cw = s / h; let cy = y;
        for (const d of row) { const ch = d.area / cw; out.push({ ...d, x, y: cy, w: cw, h: ch }); cy += ch; }
        x += cw; w -= cw;
      } else {
        const rh = s / w; let cx = x;
        for (const d of row) { const cw = d.area / rh; out.push({ ...d, x: cx, y, w: cw, h: rh }); cx += cw; }
        y += rh; h -= rh;
      }
      row = [];
    };
    for (const n of nodes) {
      const side = Math.min(w, h);
      if (!row.length || worst([...row, n], side) <= worst(row, side)) row.push(n);
      else { flush(); row.push(n); }
    }
    if (row.length) flush();
    return out;
  }
  function draw(W) {
    const rects = layout(W, height);
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${height}`);
    svg.setAttribute('role', 'img');
    svg.innerHTML = rects.map((r, i) => {
      const fits = r.w > Math.min(140, r.name.length * 13 + 12) && r.h > 34;
      return `<g data-i="${i}"><rect x="${r.x}" y="${r.y}" width="${Math.max(0, r.w)}" height="${Math.max(0, r.h)}" rx="3" style="fill:${r.color}"/>${fits
        ? `<text x="${r.x + 7}" y="${r.y + 17}" class="${r.ink || ''}">${esc(r.name)}</text><text x="${r.x + 7}" y="${r.y + 33}" class="${r.ink || ''}" style="font-weight:700">${esc(r.label || '')}</text>` : ''}</g>`;
    }).join('');
    plot.replaceChildren(svg);
    svg.querySelectorAll('g').forEach(g => {
      const r = rects[+g.dataset.i];
      g.addEventListener('mousemove', e => {
        tip.innerHTML = r.title;
        tip.hidden = false;
        const box = el.getBoundingClientRect();
        placeTip(tip, el, e.clientX - box.left, e.clientY - box.top);
      });
      g.addEventListener('mouseleave', () => { tip.hidden = true; });
    });
  }
  observe(plot, W => draw(W));
}

/** Inline sparkline for tables. */
export function sparkline(values, { width = 90, height = 22, color = 'var(--s1)' } = {}) {
  const v = values.map(x => (x == null || !isFinite(x) ? null : x));
  const pts = v.filter(x => x != null);
  if (pts.length < 2) return '';
  const lo = Math.min(...pts), hi = Math.max(...pts);
  const x = i => (i / (v.length - 1)) * (width - 4) + 2;
  const y = val => height - 3 - ((val - lo) / (hi - lo || 1)) * (height - 6);
  let d = '', pen = false;
  v.forEach((val, i) => { if (val == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(val).toFixed(1)}`; pen = true; });
  const li = v.length - 1 - [...v].reverse().findIndex(t => t != null);
  return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true" style="vertical-align:middle"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round"/><circle cx="${x(li)}" cy="${y(v[li])}" r="2.6" fill="${color}"/></svg>`;
}
