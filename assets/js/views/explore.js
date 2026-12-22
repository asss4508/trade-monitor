// 글로벌 무역 탐색: 24 reporters x 50 HS4 headings from UN Comtrade, eight ways of reading them.
import { loadProduct, loadReporter, monthsFrom, fmtMonth, fmtNum, fmtPct, deltaHTML, esc, growth, mom, movingAvg,
  threeOnThree, sumWindow, lastIndex, pairedSums, UNITS, FLOW_LABEL } from '../data.js';
import { lineChart, barList, treemap, growthColor, growthScaleHTML, SERIES } from '../charts.js';
import { exportButtons } from '../export.js';

const MODES = [
  ['trend', '추이'], ['compare', 'A/B 비교'], ['surge', '증가율 순위'], ['partners', '상대국·점유율'],
  ['heatmap', '성장률 히트맵'], ['treemap', '품목 구성'], ['korea', '한국 점유율'], ['coverage', '자료 범위'],
];
const RANGES = [['12', '최근 12개월'], ['24', '최근 24개월'], ['36', '최근 36개월'], ['60', '최근 60개월'], ['all', '전체 기간']];
const METRICS = [['value', '금액'], ['yoy', '전년 동월 대비'], ['mom', '전월 대비'], ['ma3', '3개월 평균'], ['uv', '단가(달러/kg)']];
const GROUP_COLOR = { ai: 0, power: 1, cooling: 2, materials: 3, battery: 4, auto: 5, heavy: 6, consumer: 7 };

function opts(list, value) {
  return list.map(([v, label]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(label)}</option>`).join('');
}

export async function render(root, params, ctx) {
  const { meta } = ctx;
  if (!meta.comtrade) { root.innerHTML = '<div class="empty">UN Comtrade 자료를 아직 수집하지 못했습니다.</div>'; return; }
  const P = {
    mode: MODES.some(m => m[0] === params.get('mode')) ? params.get('mode') : 'trend',
    r: params.get('r') || '842', f: params.get('f') === 'X' ? 'X' : 'M', hs: params.get('hs') || '8542',
    p: params.get('p') || '0', range: params.get('range') || '24', metric: params.get('metric') || 'value',
    unit: params.get('unit') === 'mil' ? 'mil' : 'eok',
    r2: params.get('r2') || '392', f2: params.get('f2') === 'X' ? 'X' : (params.get('f2') || params.get('f') || 'M'), hs2: params.get('hs2') || params.get('hs') || '8542', p2: params.get('p2') || '0',
    idx: params.get('idx') === '1',
  };
  const reporters = meta.countries.reporters, partners = meta.countries.partners;
  const products = meta.products.items, groups = meta.products.groups;
  const rName = Object.fromEntries(reporters.map(r => [String(r.code), r.ko]));
  const pName = Object.fromEntries(partners.map(p => [String(p.code), p.ko]));
  const hsName = Object.fromEntries(products.map(p => [p.hs, p.ko]));
  const productOptions = sel => groups.map(g => `<optgroup label="${esc(g.ko)}">${products.filter(p => p.group === g.id).map(p => `<option value="${p.hs}" ${p.hs === sel ? 'selected' : ''}>${p.hs} · ${esc(p.ko)}</option>`).join('')}</optgroup>`).join('');
  const uses = {
    hs: !['surge', 'heatmap', 'treemap'].includes(P.mode),
    p: ['trend', 'compare'].includes(P.mode),
    r: !['korea', 'coverage'].includes(P.mode),
  };

  root.innerHTML = `
    <div class="page-head"><div><h1>글로벌 무역 탐색</h1>
      <p>24개 보고국의 월간 HS4 수출입을 UN Comtrade 원자료로 비교합니다. 나라마다 공표 시차와 상대국 범위가 다릅니다. 금액은 각국 신고 기준(수입 CIF·수출 FOB가 대부분)의 미 달러입니다.</p></div>
      <div class="actions"><button class="btn" type="button" id="copy">현재 보기 링크 복사</button></div></div>
    <div class="filters">
      <label class="field">보고국<select id="r" ${uses.r ? '' : 'disabled'}>${opts(reporters.map(r => [r.code, r.ko]), P.r)}</select></label>
      <label class="field">흐름<select id="f">${opts([['M', '수입'], ['X', '수출']], P.f)}</select></label>
      <label class="field grow">HS 품목<select id="hs" ${uses.hs ? '' : 'disabled'}>${productOptions(P.hs)}</select></label>
      <label class="field">상대국<select id="p" ${uses.p ? '' : 'disabled'}>${opts(partners.map(p => [p.code, p.ko]), P.p)}</select></label>
      <label class="field">기간<select id="range">${opts(RANGES, P.range)}</select></label>
    </div>
    <div class="modes seg" role="group" aria-label="분석 방식">${MODES.map(([k, l]) => `<button type="button" data-mode="${k}" aria-pressed="${k === P.mode}">${l}</button>`).join('')}</div>
    <div id="body"></div>`;
  root.querySelector('#copy').onclick = ctx.copyLink;
  for (const id of ['r', 'f', 'hs', 'p', 'range']) root.querySelector('#' + id).onchange = e => ctx.navigate({ [id]: e.target.value });
  root.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => ctx.navigate({ mode: b.dataset.mode }));

  const body = root.querySelector('#body');
  const env = { P, meta, ctx, rName, pName, hsName, products, groups, reporters, partners };
  const views = { trend, compare, surge, partnersView, heatmap, treemapView, koreaShare, coverage };
  const fn = { partners: partnersView, treemap: treemapView, korea: koreaShare }[P.mode] || views[P.mode];
  await fn(body, env);
}

function windowStart(n, range, last) {
  if (range === 'all') return 0;
  return Math.max(0, (last ?? n - 1) - Number(range) + 1);
}
const money = (v, unit) => (v == null ? null : v / UNITS[unit].div);
const sourceLine = (P, meta, extra = '') => {
  const basis = meta.comtrade.valuation?.[P.r]?.[P.f];
  return `<p class="chart-note">출처: <a href="https://comtradeplus.un.org/" target="_blank" rel="noopener">UN Comtrade</a> 공개 API · 월간 · HS(보고국 신고 분류) · 금액 미 달러${basis ? ' · 평가 ' + basis : ''}${extra}</p>`;
};

async function trend(body, { P, meta, ctx, rName, pName, hsName }) {
  const store = await loadProduct(P.hs);
  const series = store?.v[P.r]?.[P.f]?.[P.p];
  body.innerHTML = `<div class="filters" style="margin-top:-2px">
      <label class="field">표시 지표<select id="metric">${opts(METRICS, P.metric)}</select></label>
      <label class="field">금액 단위<select id="unit">${opts([['eok', '억 달러'], ['mil', '백만 달러']], P.unit)}</select></label></div>
    <div class="kpis" id="kpis"></div>
    <section class="card"><div class="card-head"><div><h2 id="title"></h2><p id="sub"></p></div></div><div id="chart"></div><div id="src"></div></section>
    <section class="card section-gap"><div class="card-head"><div><h2>월별 원자료와 계산값</h2></div><span id="x"></span></div><div class="table-wrap" id="table"></div></section>`;
  body.querySelector('#metric').onchange = e => ctx.navigate({ metric: e.target.value });
  body.querySelector('#unit').onchange = e => ctx.navigate({ unit: e.target.value });
  const title = `${rName[P.r]} ${FLOW_LABEL[P.f]} · ${P.hs} ${hsName[P.hs]} · ${pName[P.p]}`;
  body.querySelector('#title').textContent = title;
  if (!series || lastIndex(series) < 0) {
    body.querySelector('#chart').innerHTML = '<div class="empty">이 조합의 관측값이 아직 없습니다. 상대국 자료는 최근 달부터 차례로 수집됩니다.</div>';
    return;
  }
  const months = monthsFrom(store.start, store.n);
  const last = lastIndex(series);
  const from = windowStart(store.n, P.range, last);
  const weight = P.p === '0' ? store.w?.[P.r]?.[P.f] : null;
  const uv = series.map((v, i) => (v != null && weight?.[i] ? v / weight[i] : null));
  const u = UNITS[P.unit];
  body.querySelector('#sub').textContent = `${fmtMonth(months[from])}–${fmtMonth(months[last])} · 마지막 관측 ${fmtMonth(months[last])}`;
  body.querySelector('#kpis').innerHTML = `
    <div class="tile"><div class="label">최신 ${FLOW_LABEL[P.f]}액</div><div class="value">${fmtNum(money(series[last], P.unit), u.digits)}<small>${u.label}</small></div><div class="note">${fmtMonth(months[last])}</div></div>
    <div class="tile"><div class="label">전년 동월 대비</div><div class="value">${deltaHTML(growth(series, last))}</div><div class="note">같은 품목·상대국</div></div>
    <div class="tile"><div class="label">전월 대비</div><div class="value">${deltaHTML(mom(series, last))}</div><div class="note">계절조정 전</div></div>
    <div class="tile"><div class="label">최근 3개월 / 이전 3개월</div><div class="value">${deltaHTML(threeOnThree(series, last))}</div><div class="note">각 3개월이 모두 있을 때</div></div>`;
  const idx = Array.from({ length: last - from + 1 }, (_, k) => from + k);
  const win = idx.map(i => months[i]);
  let chartSeries, fmt, axisFmt;
  if (P.metric === 'yoy' || P.metric === 'mom') {
    chartSeries = [{ name: P.metric === 'yoy' ? '전년 동월 대비' : '전월 대비', values: idx.map(i => (P.metric === 'yoy' ? growth(series, i) : mom(series, i))) }];
    fmt = v => fmtPct(v); axisFmt = v => fmtPct(v, { digits: 0 });
  } else if (P.metric === 'uv') {
    chartSeries = [{ name: '단가(달러/kg)', values: idx.map(i => uv[i]) }];
    fmt = v => fmtNum(v, v >= 100 ? 0 : 2) + ' 달러/kg'; axisFmt = v => fmtNum(v, v >= 100 ? 0 : 1);
  } else {
    chartSeries = [
      { name: `${FLOW_LABEL[P.f]}액`, values: idx.map(i => money(series[i], P.unit)) },
      { name: '3개월 평균', dashed: true, values: idx.map(i => money(movingAvg(series, i), P.unit)) },
    ];
    if (P.metric === 'ma3') chartSeries = [chartSeries[1]];
    fmt = v => fmtNum(v, u.digits) + ' ' + u.short; axisFmt = v => fmtNum(v, v >= 100 ? 0 : u.digits);
  }
  lineChart(body.querySelector('#chart'), { months: win, series: chartSeries, fmt, axisFmt, height: 300, label: title });
  body.querySelector('#src').innerHTML = sourceLine(P, meta, P.metric === 'uv' ? ' · 단가는 순중량이 실제 신고된 달만 계산' : '');
  const rows = idx.slice().reverse().map(i => [months[i], series[i], growth(series, i), mom(series, i), movingAvg(series, i), uv[i]]);
  const fetched = new Set(P.p === '0' ? meta.comtrade.world_fetched || [] : meta.comtrade.partner_fetched || []);
  const state = (m, v) => (v != null ? '관측' : fetched.has(m) ? '<span class="muted">미보고</span>' : '<span class="muted">수집 대기</span>');
  body.querySelector('#table').innerHTML = `<table><thead><tr><th>월</th><th class="num">${u.label}</th><th class="num">전년 동월</th><th class="num">전월</th><th class="num">3개월 평균</th><th class="num">단가(달러/kg)</th><th>자료 상태</th></tr></thead><tbody>${
    rows.map(([m, v, y, mm, a, w]) => `<tr><td>${fmtMonth(m)}</td><td class="num">${fmtNum(money(v, P.unit), u.digits)}</td><td class="num">${deltaHTML(y)}</td><td class="num">${deltaHTML(mm)}</td><td class="num">${fmtNum(money(a, P.unit), u.digits)}</td><td class="num">${w == null ? '—' : fmtNum(w, w >= 100 ? 0 : 2)}</td><td>${state(m, v)}</td></tr>`).join('')}</tbody></table>`;
  body.querySelector('#x').append(exportButtons(() => ({
    headers: ['월', '금액(천달러)', '전년동월(%)', '전월(%)', '3개월평균(천달러)', '단가(달러/kg)'],
    rows: rows.map(([m, v, y, mm, a, w]) => [m, v, y == null ? '' : +(y * 100).toFixed(2), mm == null ? '' : +(mm * 100).toFixed(2), a == null ? '' : Math.round(a), w == null ? '' : +w.toFixed(3)]),
    filename: `comtrade_${P.r}_${P.f}_${P.hs}_${P.p}`,
  })));
}

async function compare(body, { P, meta, ctx, rName, pName, hsName, reporters, partners, products, groups }) {
  const productOptions = sel => groups.map(g => `<optgroup label="${esc(g.ko)}">${products.filter(p => p.group === g.id).map(p => `<option value="${p.hs}" ${p.hs === sel ? 'selected' : ''}>${p.hs} · ${esc(p.ko)}</option>`).join('')}</optgroup>`).join('');
  body.innerHTML = `<div class="filters" style="margin-top:-2px"><span class="label" style="align-self:center">B 계열</span>
      <label class="field">보고국<select id="r2">${opts(reporters.map(r => [r.code, r.ko]), P.r2)}</select></label>
      <label class="field">흐름<select id="f2">${opts([['M', '수입'], ['X', '수출']], P.f2)}</select></label>
      <label class="field grow">HS 품목<select id="hs2">${productOptions(P.hs2)}</select></label>
      <label class="field">상대국<select id="p2">${opts(partners.map(p => [p.code, p.ko]), P.p2)}</select></label>
      <label class="field">표시<select id="idx">${opts([['0', '금액(억 달러)'], ['1', '지수(시작월=100)']], P.idx ? '1' : '0')}</select></label></div>
    <section class="card"><div class="card-head"><div><h2>A/B 비교</h2><p id="sub"></p></div><span id="x"></span></div><div id="chart"></div>${sourceLine(P, meta)}</section>`;
  for (const id of ['r2', 'f2', 'hs2', 'p2', 'idx']) body.querySelector('#' + id).onchange = e => ctx.navigate({ [id]: e.target.value });
  const [sa, sb] = await Promise.all([loadProduct(P.hs), loadProduct(P.hs2)]);
  const a = sa?.v[P.r]?.[P.f]?.[P.p], b = sb?.v[P.r2]?.[P.f2]?.[P.p2];
  if (!a || !b) { body.querySelector('#chart').innerHTML = '<div class="empty">두 계열 중 관측값이 없는 쪽이 있습니다.</div>'; return; }
  const months = monthsFrom(sa.start, Math.max(sa.n, sb.n));
  const last = Math.max(lastIndex(a), lastIndex(b));
  const from = windowStart(months.length, P.range, last);
  const idx = Array.from({ length: last - from + 1 }, (_, k) => from + k);
  const base = s => { const i = idx.find(k => s[k] != null); return i == null ? null : s[i]; };
  const val = (s, i) => (s[i] == null ? null : P.idx ? (s[i] / base(s)) * 100 : s[i] / 1e5);
  const nameA = `A · ${rName[P.r]} ${FLOW_LABEL[P.f]} ${P.hs}${P.p !== '0' ? ' ← ' + pName[P.p] : ''}`;
  const nameB = `B · ${rName[P.r2]} ${FLOW_LABEL[P.f2]} ${P.hs2}${P.p2 !== '0' ? ' ← ' + pName[P.p2] : ''}`;
  body.querySelector('#sub').textContent = `${hsName[P.hs]} vs ${hsName[P.hs2]} · ${P.idx ? '각 계열의 첫 관측월을 100으로 맞춘 지수' : '억 달러'}`;
  lineChart(body.querySelector('#chart'), {
    months: idx.map(i => months[i]), height: 320, label: 'A/B 비교',
    series: [{ name: nameA, values: idx.map(i => val(a, i)) }, { name: nameB, values: idx.map(i => val(b, i)) }],
    fmt: v => fmtNum(v, 1) + (P.idx ? '' : '억'), axisFmt: v => fmtNum(v, 0),
  });
  body.querySelector('#x').append(exportButtons(() => ({
    headers: ['월', nameA + '(천달러)', nameB + '(천달러)'], rows: idx.map(i => [months[i], a[i], b[i]]), filename: 'comtrade_compare',
  })));
}

async function surge(body, { P, meta, ctx, rName, hsName }) {
  const store = await loadReporter(P.r);
  const flows = store?.v || {};
  const n = store?.n || 0;
  const last = Math.max(-1, ...Object.values(flows).map(f => lastIndex(f[P.f])));
  body.innerHTML = `<section class="card"><div class="card-head"><div><h2>${esc(rName[P.r])} ${FLOW_LABEL[P.f]} · 품목별 증가율 순위</h2><p id="sub"></p></div><span id="x"></span></div>
    <div class="grid g2"><div><h3>최근 3개월 · 전년 대비</h3><div id="b1"></div></div><div><h3>최신월 · 전년 동월 대비</h3><div id="b2"></div></div></div>${sourceLine(P, meta, ' · 상대국 전 세계')}</section>`;
  if (last < 0) { body.querySelector('#b1').innerHTML = '<div class="empty">관측값이 없습니다.</div>'; return; }
  const months = monthsFrom(store.start, n);
  body.querySelector('#sub').textContent = `${fmtMonth(months[last])} 기준 · 3개월 합계 1억 달러 미만 품목 제외`;
  const rows = Object.entries(flows).map(([hs, f]) => {
    const s = f[P.f];
    if (!s) return null;
    const v3 = sumWindow(s, last, 3);
    return { hs, g3: growth(s, last, 3), g1: growth(s, last), v3, v1: s[last] };
  }).filter(r => r && r.v3 >= 100000);
  const bars = (key, el) => barList(body.querySelector(el), rows.filter(r => r[key] != null).sort((a, b) => b[key] - a[key]).map(r => ({
    name: hsName[r.hs], sub: r.hs, value: r[key], label: fmtPct(r[key]),
    title: `${r.hs} ${hsName[r.hs]}: ${fmtPct(r[key])} (최근 3개월 ${fmtNum(r.v3 / 1e5, 1)}억 달러)`,
  })), { diverging: true, color: v => (v >= 0 ? 'var(--pos-4)' : 'var(--neg-4)') });
  bars('g3', '#b1');
  bars('g1', '#b2');
  body.querySelectorAll('.bar-row').forEach(row => {
    row.style.cursor = 'pointer';
    row.addEventListener('click', () => ctx.navigate({ mode: 'trend', hs: row.querySelector('small')?.textContent, p: '0' }));
  });
  body.querySelector('#x').append(exportButtons(() => ({
    headers: ['HS', '품목', '최신월(천달러)', '전년동월(%)', '최근3개월(천달러)', '3개월 전년대비(%)'],
    rows: rows.map(r => [r.hs, hsName[r.hs], r.v1, r.g1 == null ? '' : +(r.g1 * 100).toFixed(1), r.v3, r.g3 == null ? '' : +(r.g3 * 100).toFixed(1)]),
    filename: `comtrade_surge_${P.r}_${P.f}`,
  })));
}

async function partnersView(body, { P, meta, rName, pName, hsName, partners }) {
  const store = await loadProduct(P.hs);
  const flows = store?.v[P.r]?.[P.f] || {};
  const world = flows['0'];
  body.innerHTML = `<section class="card"><div class="card-head"><div><h2>${esc(rName[P.r])} ${FLOW_LABEL[P.f]} · ${P.hs} ${esc(hsName[P.hs])} · 상대국</h2><p id="sub"></p></div><span id="x"></span></div>
    <div class="grid g2"><div><h3>최근 12개월 금액과 비중</h3><div id="bars"></div></div><div><h3>비중 추이(상위 3개 + 한국)</h3><div id="lines"></div></div></div>${sourceLine(P, meta)}</section>`;
  if (!world || lastIndex(world) < 0) { body.querySelector('#bars').innerHTML = '<div class="empty">관측값이 없습니다.</div>'; return; }
  const months = monthsFrom(store.start, store.n);
  // Only months whose partner detail has been collected count, so shares are never diluted.
  const partnerCodes = partners.filter(p => p.code !== 0).map(p => String(p.code));
  const fetched = t => partnerCodes.some(c => flows[c]?.[t] != null);
  let last = lastIndex(world);
  while (last >= 0 && !fetched(last)) last--;
  if (last < 0) { body.querySelector('#bars').innerHTML = '<div class="empty">상대국별 자료를 아직 수집하지 못했습니다.</div>'; return; }
  const span = Array.from({ length: 12 }, (_, k) => last - k).filter(t => t >= 0 && fetched(t) && world[t] != null);
  const w12 = span.reduce((t, k) => t + world[k], 0);
  const rows = partners.filter(p => p.code !== 0 && String(p.code) !== P.r).map(p => {
    const s = flows[String(p.code)];
    const v = s ? span.reduce((t, k) => t + (s[k] || 0), 0) : 0;
    return { code: String(p.code), v, share: w12 ? v / w12 : null, g: s ? growth(s, last, 12) : null };
  }).sort((a, b) => b.v - a.v);
  const other = Math.max(0, w12 - rows.reduce((t, r) => t + r.v, 0));
  body.querySelector('#sub').textContent = `${fmtMonth(months[last])}까지 ${span.length}개월 · 전 세계 ${fmtNum(w12 / 1e5, 1)}억 달러${span.length < 12 ? ' · 상대국별 자료를 받은 달만 합산' : ''}`;
  barList(body.querySelector('#bars'), [...rows, { code: 'other', v: other, share: w12 ? other / w12 : null }].map(r => ({
    name: r.code === 'other' ? '그 밖의 나라' : pName[r.code], value: r.v,
    label: `${fmtNum(r.v / 1e5, 1)}억 · ${fmtPct(r.share, { sign: false })}`,
    title: `${r.code === 'other' ? '그 밖의 나라' : pName[r.code]}: ${fmtNum(r.v / 1e5, 1)}억 달러, 비중 ${fmtPct(r.share, { sign: false })}${r.g != null ? `, 전년 대비 ${fmtPct(r.g)}` : ''}`,
    color: r.code === '410' ? 'var(--s2)' : 'var(--s1)',
  })));
  const pick = rows.filter(r => r.v > 0).slice(0, 3).map(r => r.code);
  if (!pick.includes('410') && flows['410'] && P.r !== '410') pick.push('410');
  const from = windowStart(store.n, P.range, last);
  const idx = Array.from({ length: last - from + 1 }, (_, k) => from + k);
  const colorOf = code => SERIES[partners.findIndex(p => String(p.code) === code) % 8];
  lineChart(body.querySelector('#lines'), {
    months: idx.map(i => months[i]), height: 260, label: '상대국 비중 추이',
    series: pick.map(code => ({ name: pName[code], color: colorOf(code), values: idx.map(i => (flows[code]?.[i] != null && world[i] ? flows[code][i] / world[i] : null)) })),
    fmt: v => fmtPct(v, { sign: false }), axisFmt: v => fmtPct(v, { sign: false, digits: 0 }),
  });
  body.querySelector('#x').append(exportButtons(() => ({
    headers: ['월', '전 세계(천달러)', ...partners.filter(p => p.code !== 0).map(p => p.ko + '(천달러)')],
    rows: idx.map(i => [months[i], world[i], ...partners.filter(p => p.code !== 0).map(p => flows[String(p.code)]?.[i] ?? '')]),
    filename: `comtrade_partners_${P.r}_${P.f}_${P.hs}`,
  })));
}

async function heatmap(body, { P, meta, ctx, rName, products, groups }) {
  const store = await loadReporter(P.r);
  body.innerHTML = `<section class="card"><div class="card-head"><div><h2>${esc(rName[P.r])} ${FLOW_LABEL[P.f]} · 품목별 전년 동월 대비 증가율</h2><p>칸을 누르면 그 품목의 추이로 이동합니다. 빈칸은 미보고 또는 전년 자료 없음.</p></div><span id="x"></span></div><div class="table-wrap" id="grid"></div>${growthScaleHTML(1)}${sourceLine(P, meta, ' · 상대국 전 세계')}</section>`;
  if (!store) { body.querySelector('#grid').innerHTML = '<div class="empty">관측값이 없습니다.</div>'; return; }
  const months = monthsFrom(store.start, store.n);
  const last = Math.max(...Object.values(store.v).map(f => lastIndex(f[P.f])));
  const span = P.range === '12' ? 12 : 24;
  const idx = Array.from({ length: span }, (_, k) => last - span + 1 + k).filter(i => i >= 0);
  const head = `<tr><th class="rowh">품목</th>${idx.map(i => `<th>${months[i].slice(2).replace('-', '.')}</th>`).join('')}</tr>`;
  const body2 = groups.map(g => {
    const rows = products.filter(p => p.group === g.id && store.v[p.hs]?.[P.f]);
    if (!rows.length) return '';
    return `<tr><td class="rowh" colspan="${idx.length + 1}" style="background:var(--surface-2);font-weight:700">${esc(g.ko)}</td></tr>` + rows.map(p => {
      const s = store.v[p.hs][P.f];
      return `<tr data-hs="${p.hs}" style="cursor:pointer"><td class="rowh">${p.hs} ${esc(p.ko)}</td>${idx.map(i => {
        const g2 = growth(s, i);
        const c = growthColor(g2, 1);
        return `<td class="${c.ink}" style="background:${c.bg}" title="${esc(p.ko)} ${fmtMonth(months[i])}: ${g2 == null ? '자료 없음' : fmtPct(g2)}">${g2 == null ? '' : Math.round(g2 * 100)}</td>`;
      }).join('')}</tr>`;
    }).join('');
  }).join('');
  body.querySelector('#grid').innerHTML = `<table class="heat"><thead>${head}</thead><tbody>${body2}</tbody></table>`;
  body.querySelectorAll('tr[data-hs]').forEach(tr => tr.addEventListener('click', () => ctx.navigate({ mode: 'trend', hs: tr.dataset.hs, p: '0' })));
  body.querySelector('#x').append(exportButtons(() => ({
    headers: ['HS', '품목', ...idx.map(i => months[i])],
    rows: products.filter(p => store.v[p.hs]?.[P.f]).map(p => [p.hs, p.ko, ...idx.map(i => { const g2 = growth(store.v[p.hs][P.f], i); return g2 == null ? '' : +(g2 * 100).toFixed(1); })]),
    filename: `comtrade_heatmap_${P.r}_${P.f}`,
  })));
}

async function treemapView(body, { P, meta, rName, products, groups }) {
  const store = await loadReporter(P.r);
  body.innerHTML = `<section class="card"><div class="card-head"><div><h2>${esc(rName[P.r])} ${FLOW_LABEL[P.f]} · 품목 구성</h2><p id="sub"></p></div><span id="x"></span></div>
    <div class="legend">${groups.map(g => `<span><i class="box" style="--c:${SERIES[GROUP_COLOR[g.id]]}"></i>${esc(g.ko)}</span>`).join('')}</div>
    <div id="tm"></div><p class="chart-note">추적 중인 50개 HS4 품목 안에서의 구성입니다. 그 나라 전체 교역에서의 비중이 아닙니다.</p></section>`;
  if (!store) { body.querySelector('#tm').innerHTML = '<div class="empty">관측값이 없습니다.</div>'; return; }
  const months = monthsFrom(store.start, store.n);
  const last = Math.max(...Object.values(store.v).map(f => lastIndex(f[P.f])));
  const rows = products.map(p => {
    const s = store.v[p.hs]?.[P.f];
    const v = s ? s.slice(Math.max(0, last - 11), last + 1).reduce((t, x) => t + (x || 0), 0) : 0;
    return { ...p, v, g: s ? growth(s, last, 12) : null };
  }).filter(r => r.v > 0);
  const total = rows.reduce((t, r) => t + r.v, 0);
  body.querySelector('#sub').textContent = `최근 12개월(${fmtMonth(months[Math.max(0, last - 11)])}–${fmtMonth(months[last])}) 합계 · 총 ${fmtNum(total / 1e5, 0)}억 달러`;
  treemap(body.querySelector('#tm'), rows.map(r => ({
    name: r.ko, value: r.v, color: SERIES[GROUP_COLOR[r.group] ?? 0], ink: r.group === 'cooling' || r.group === 'materials' ? 'ink-dark' : '',
    label: `${fmtPct(r.v / total, { sign: false })}`,
    title: `<b>${r.hs} ${esc(r.ko)}</b><div class="row"><span>12개월</span><span>${fmtNum(r.v / 1e5, 1)}억 달러</span></div><div class="row"><span>비중</span><span>${fmtPct(r.v / total, { sign: false })}</span></div><div class="row"><span>전년 대비</span><span>${fmtPct(r.g)}</span></div>`,
  })), { height: 420 });
  body.querySelector('#x').append(exportButtons(() => ({
    headers: ['HS', '품목', '그룹', '최근12개월(천달러)', '비중(%)', '전년대비(%)'],
    rows: rows.sort((a, b) => b.v - a.v).map(r => [r.hs, r.ko, groups.find(g => g.id === r.group)?.ko, r.v, +(r.v / total * 100).toFixed(2), r.g == null ? '' : +(r.g * 100).toFixed(1)]),
    filename: `comtrade_composition_${P.r}_${P.f}`,
  })));
}

async function koreaShare(body, { P, meta, ctx, rName, hsName, reporters }) {
  const store = await loadProduct(P.hs);
  const verb = P.f === 'M' ? '수입 중 한국산' : '수출 중 한국행';
  body.innerHTML = `<section class="card"><div class="card-head"><div><h2>${P.hs} ${esc(hsName[P.hs])} · 각국 ${verb} 비중</h2><p id="sub"></p></div><span id="x"></span></div>
    <div class="grid g2"><div><h3>최근 12개월 비중</h3><div id="bars"></div></div><div><h3>비중 추이(상위 4개국)</h3><div id="lines"></div></div></div>${sourceLine(P, meta, ' · 미러 통계')}</section>`;
  if (!store) { body.querySelector('#bars').innerHTML = '<div class="empty">관측값이 없습니다.</div>'; return; }
  const months = monthsFrom(store.start, store.n);
  const rows = reporters.filter(r => r.code !== 410).map(r => {
    const f = store.v[String(r.code)]?.[P.f] || {};
    const kr = f['410'], world = f['0'];
    if (!kr || !world) return null;
    const i = lastIndex(kr);
    if (i < 0) return null;
    const pair = pairedSums(kr, world, i, 12);
    return { r, i, k12: pair.part, n: pair.months, share: pair.share, kr, world, g: growth(kr, i, 12) };
  }).filter(x => x && x.share != null).sort((a, b) => b.share - a.share);
  body.querySelector('#sub').textContent = '보고국마다 최신 관측월이 다릅니다. 작은 글씨는 마지막 관측월이며, 상대국별 자료가 12개월 미만이면 사용한 개월 수를 함께 적었습니다.';
  barList(body.querySelector('#bars'), rows.map(x => ({
    name: x.r.ko, sub: x.n < 12 ? `${fmtMonth(months[x.i])} · ${x.n}개월` : fmtMonth(months[x.i]), value: x.share, label: fmtPct(x.share, { sign: false }),
    title: `${x.r.ko}: 한국 관련 ${fmtNum(x.k12 / 1e5, 1)}억 달러(${x.n}개월), 비중 ${fmtPct(x.share, { sign: false })}, 금액 전년 대비 ${fmtPct(x.g)}`,
  })), { color: 'var(--s2)' });
  const top = rows.slice().sort((a, b) => b.k12 - a.k12).slice(0, 4);
  const last = Math.max(...top.map(x => x.i));
  const from = windowStart(store.n, P.range, last);
  const idx = Array.from({ length: last - from + 1 }, (_, k) => from + k);
  lineChart(body.querySelector('#lines'), {
    months: idx.map(i => months[i]), height: 260, label: '한국 비중 추이',
    series: top.map((x, k) => ({ name: x.r.ko, color: SERIES[k], values: idx.map(i => (x.kr[i] != null && x.world[i] ? x.kr[i] / x.world[i] : null)) })),
    fmt: v => fmtPct(v, { sign: false }), axisFmt: v => fmtPct(v, { sign: false, digits: 0 }),
  });
  body.querySelector('#x').append(exportButtons(() => ({
    headers: ['보고국', '마지막 관측월', '한국 관련 12개월(천달러)', '비중(%)', '금액 전년대비(%)'],
    rows: rows.map(x => [x.r.ko, months[x.i], x.k12, +(x.share * 100).toFixed(2), x.g == null ? '' : +(x.g * 100).toFixed(1)]),
    filename: `comtrade_korea_share_${P.hs}_${P.f}`,
  })));
}

async function coverage(body, { P, meta, hsName, reporters }) {
  const store = await loadProduct(P.hs);
  body.innerHTML = `<section class="card"><div class="card-head"><div><h2>자료 범위 · ${P.hs} ${esc(hsName[P.hs])} · ${FLOW_LABEL[P.f]}</h2>
    <p>칸이 채워진 달은 상대국 '전 세계' 값이 관측된 달입니다. 한국·중국처럼 UN Comtrade 반영이 늦은 나라는 국내 통계(한국 수출 속보·섹터 트래커)로 보완하세요.</p></div></div><div class="table-wrap" id="grid"></div></section>`;
  if (!store) { body.querySelector('#grid').innerHTML = '<div class="empty">관측값이 없습니다.</div>'; return; }
  const months = monthsFrom(store.start, store.n);
  const idx = Array.from({ length: Math.min(24, store.n) }, (_, k) => store.n - Math.min(24, store.n) + k);
  const latest = meta.comtrade.latest || {};
  body.querySelector('#grid').innerHTML = `<table class="cov"><thead><tr><th class="rowh">보고국</th><th>최신월</th><th>평가</th>${idx.map(i => `<th>${months[i].slice(2).replace('-', '.')}</th>`).join('')}</tr></thead><tbody>${
    reporters.map(r => {
      const s = store.v[String(r.code)]?.[P.f]?.['0'];
      return `<tr><td class="rowh">${esc(r.ko)}</td><td>${fmtMonth(latest[String(r.code)]?.[P.f])}</td><td>${esc(meta.comtrade.valuation?.[String(r.code)]?.[P.f] || '—')}</td>${idx.map(i => `<td class="${s?.[i] != null ? 'on' : ''}" title="${esc(r.ko)} ${fmtMonth(months[i])}: ${s?.[i] != null ? '관측' : '없음'}">${s?.[i] != null ? '●' : ''}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table>`;
}
