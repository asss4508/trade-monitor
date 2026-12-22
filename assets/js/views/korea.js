// 한국 수출 속보: KCS 10/20-day and monthly releases, item and country histories.
import { loadPress, fmtMonth, fmtNum, fmtPct, deltaHTML, esc, SPAN_LABEL } from '../data.js';
import { lineChart, columnChart, SERIES } from '../charts.js';
import { exportButtons } from '../export.js';
import { pressMonths, spanSeries, findItem, releaseLabel, eok, pct } from './shared.js';

const ORDER = { '1-10': 0, '1-20': 1, month_prelim: 2, month_final: 3 };

function tile(label, value, unit, note) {
  return `<div class="tile"><div class="label">${label}</div><div class="value">${value}<small>${unit}</small></div><div class="note">${note}</div></div>`;
}

export async function render(root, params, ctx) {
  const press = await loadPress();
  if (!press.length) { root.innerHTML = '<div class="empty">관세청 속보를 아직 수집하지 못했습니다.</div>'; return; }
  const sorted = [...press].sort((a, b) => b.period.localeCompare(a.period) || ORDER[b.span] - ORDER[a.span]);
  const rec = sorted.find(r => r.id === params.get('id')) || sorted[0];
  const hasItems = !!rec.items?.exports?.length;
  const itemSpan = hasItems ? rec.span : '1-20';
  const itemName = params.get('item') || '반도체';
  const ctyName = params.get('cty') || '중국';
  const months = pressMonths(press);

  root.innerHTML = `
    <div class="page-head"><div><h1>한국 수출 속보</h1>
      <p>관세청이 매월 11일(1~10일), 21일(1~20일), 1일(월간 잠정), 15일경(월간 확정)에 발표하는 수출입 현황입니다. 금액은 억 달러, 증감률은 전년 같은 기간 대비입니다.</p></div>
      <div class="actions"><label class="field">발표 선택<select id="pick">${sorted.map(r => `<option value="${esc(r.id)}" ${r.id === rec.id ? 'selected' : ''}>${esc(releaseLabel(r))} · ${esc(r.published || '')}</option>`).join('')}</select></label>
      <button class="btn" type="button" id="copy">현재 보기 링크 복사</button></div></div>
    <div class="kpis" id="tiles"></div>
    <p class="meta-line" style="margin:-6px 0 14px"><a href="${esc(rec.source)}" target="_blank" rel="noopener">관세청 보도자료 원문 ↗</a> · ${(rec.summary || []).slice(1, 2).map(esc).join('')}</p>
    <section class="grid g2">
      <div class="card"><div class="card-head"><div><h2>같은 기간 누적 수출액</h2><p>달마다 1~10일, 1~20일, 한 달 전체 수출액(억 달러)을 이어 봅니다.</p></div></div><div id="levels"></div></div>
      <div class="card"><div class="card-head"><div><h2>같은 기간 수출 증가율</h2><p>전년 같은 기간 대비. 속보치는 조업일수 차이를 보정하지 않습니다.</p></div></div><div id="growth"></div></div>
    </section>
    <section class="card section-gap" id="items-card"></section>
    <section class="card section-gap" id="cty-card"></section>
    <section class="card section-gap" id="region-card" hidden></section>`;

  root.querySelector('#pick').onchange = e => ctx.navigate({ id: e.target.value });
  root.querySelector('#copy').onclick = ctx.copyLink;

  const exp = rec.exports, yoy = rec.exports_yoy || {}, imp = rec.imports || {}, impY = rec.imports_yoy || {};
  const mom = exp.prev ? exp.cur / exp.prev - 1 : null;
  root.querySelector('#tiles').innerHTML = [
    tile(`수출 · ${esc(releaseLabel(rec))}`, fmtNum(eok(exp.cur), 1), '억 달러', deltaHTML(pct(yoy.cur)) + ' 전년 대비'),
    tile('수입', fmtNum(eok(imp.cur), 1), '억 달러', deltaHTML(pct(impY.cur)) + ' 전년 대비'),
    tile('무역수지', fmtNum(eok(rec.balance?.cur), 1), '억 달러', rec.balance?.cur >= 0 ? '흑자' : '적자'),
    tile('올해 누적 수출', fmtNum(eok(exp.ytd), 0), '억 달러', deltaHTML(pct(yoy.ytd)) + ` · 전월 같은 기간 대비 ${mom == null ? '—' : fmtPct(mom)}`),
  ].join('');

  const spans = [['1-10', '1~10일', SERIES[0]], ['1-20', '1~20일', SERIES[1]], ['month', '월간(확정 우선)', SERIES[2]]];
  lineChart(root.querySelector('#levels'), {
    months, series: spans.map(([s, name, color]) => ({ name, color, values: spanSeries(press, months, s, 'value') })),
    fmt: v => fmtNum(v, 1) + '억', axisFmt: v => fmtNum(v, 0), height: 250, label: '같은 기간 누적 수출액',
  });
  lineChart(root.querySelector('#growth'), {
    months, series: spans.map(([s, name, color]) => ({ name, color, values: spanSeries(press, months, s, 'yoy') })),
    fmt: v => fmtPct(v), axisFmt: v => fmtPct(v, { digits: 0 }), height: 250, label: '같은 기간 수출 증가율',
  });

  section(root.querySelector('#items-card'), {
    press, rec, kind: 'items', span: itemSpan, selected: itemName, title: '품목', ctx, param: 'item',
    note: hasItems ? '' : `월간 발표에는 품목 상위표가 없어 가장 최근 ${SPAN_LABEL[itemSpan]} 속보 기준으로 보여 줍니다.`,
  });
  section(root.querySelector('#cty-card'), {
    press, rec, kind: 'countries', span: itemSpan, selected: ctyName, title: '국가', ctx, param: 'cty',
    note: hasItems ? '' : '',
  });

  if (rec.country_month?.length) {
    const card = root.querySelector('#region-card');
    card.hidden = false;
    const rows = rec.country_month;
    card.innerHTML = `<div class="card-head"><div><h2>국가·지역별 수출 · ${esc(releaseLabel(rec))}</h2><p>괄호 표시 항목은 상위 지역에 포함된 국가입니다. 금액 억 달러.</p></div><span id="rx"></span></div>
      <div class="table-wrap"><table><thead><tr><th>국가·지역</th><th class="num">전년 같은 달</th><th class="num">이번 달</th><th class="num">증감률</th><th class="num">올해 누적</th><th class="num">누적 증감률</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td>${r.sub ? '&nbsp;&nbsp;└ ' : ''}${esc(r.name)}</td><td class="num">${fmtNum(eok(r.py), 1)}</td><td class="num">${fmtNum(eok(r.value), 1)}</td><td class="num">${deltaHTML(pct(r.yoy))}</td><td class="num">${fmtNum(eok(r.ytd), 0)}</td><td class="num">${deltaHTML(pct(r.ytd_yoy))}</td></tr>`).join('')}</tbody></table></div>`;
    card.querySelector('#rx').append(exportButtons(() => ({
      headers: ['국가·지역', '전년 같은 달(백만달러)', '이번 달(백만달러)', '증감률(%)', '올해 누적(백만달러)', '누적 증감률(%)'],
      rows: rows.map(r => [r.name, r.py, r.value, r.yoy, r.ytd, r.ytd_yoy]),
      filename: `관세청_국가별수출_${rec.period}`,
    })));
  }
}

function section(card, { press, rec, kind, span, selected, title, ctx, param, note }) {
  const source = rec[kind]?.exports?.length ? rec : [...press].filter(r => r.span === span && r[kind]?.exports?.length).sort((a, b) => a.period.localeCompare(b.period)).pop();
  if (!source) { card.innerHTML = `<div class="empty">${title}별 자료가 없습니다.</div>`; return; }
  const names = source[kind].exports.map(i => i.name);
  const pick = names.includes(selected) ? selected : names[0];
  const hist = findItem(press, span, kind, pick, 'exports', 25);
  const table = side => `<div class="table-wrap"><table><thead><tr><th>${side === 'exports' ? '수출' : '수입'} ${title}</th><th class="num">금액</th><th class="num">증감률</th></tr></thead><tbody>${
    (source[kind][side] || []).map(i => {
      const sel = side === 'exports' && i.name === pick;
      const attrs = side === 'exports' ? `style="cursor:pointer${sel ? ';background:var(--accent-wash)' : ''}"${sel ? ' aria-selected="true"' : ''}` : '';
      return `<tr data-name="${esc(i.name)}" ${attrs}><td>${esc(i.name)}</td><td class="num">${fmtNum(eok(i.value), 1)}</td><td class="num">${deltaHTML(pct(i.yoy))}</td></tr>`;
    }).join('')}</tbody></table></div>`;
  card.innerHTML = `<div class="card-head"><div><h2>${title}별 · ${esc(releaseLabel(source))}</h2><p>${note || '수출 행을 누르면 아래에 같은 기간 기준 과거 추이가 나옵니다.'}</p></div><span class="x"></span></div>
    <div class="grid g2">${table('exports')}${table('imports')}</div>
    <h3 style="margin-top:18px">${esc(pick)} · ${SPAN_LABEL[span]} 수출 추이</h3>
    <div class="grid g2"><div class="chart-a"></div><div class="chart-b"></div></div>`;
  card.querySelectorAll('tr[data-name]').forEach(tr => {
    if (!tr.closest('table').querySelector('th').textContent.startsWith('수출')) return;
    tr.addEventListener('click', () => ctx.navigate({ [param]: tr.dataset.name, id: rec.id }));
  });
  const months = hist.map(h => h.period);
  columnChart(card.querySelector('.chart-a'), { months, values: hist.map(h => h.value), fmt: v => fmtNum(v, 1) + '억 달러', axisFmt: v => fmtNum(v, 0), label: `${pick} 수출액`, height: 210 });
  columnChart(card.querySelector('.chart-b'), {
    months, values: hist.map(h => h.yoy), fmt: v => fmtPct(v), axisFmt: v => fmtPct(v, { digits: 0 }), label: `${pick} 증감률`, height: 210,
    color: v => (v >= 0 ? 'var(--pos-4)' : 'var(--neg-4)'),
  });
  card.querySelector('.x').append(exportButtons(() => ({
    headers: ['기준월', '구간', title, '수출(백만달러)', '증감률(%)'],
    rows: hist.map(h => [h.period, SPAN_LABEL[span], pick, h.value == null ? '' : Math.round(h.value * 100), h.yoy == null ? '' : +(h.yoy * 100).toFixed(1)]),
    filename: `관세청_${title}_${pick}_${span}`,
  })));
}
