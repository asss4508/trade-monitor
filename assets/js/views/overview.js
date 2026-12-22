// 요약: the latest KCS flash figures, how the month is tracking, sector monitor, global signals.
import { loadPress, loadSignals, fmtMonth, fmtNum, fmtPct, deltaHTML, esc, SPAN_LABEL, FLOW_LABEL, addMonths, monthDiff } from '../data.js';
import { lineChart, barList, sparkline, SERIES } from '../charts.js';
import { pressMonths, latestWithItems, spanSeries, findItem, stockLinks, eok, releaseLabel } from './shared.js';

const SPAN_ORDER = ['1-10', '1-20', 'month_prelim', 'month_final'];

function nextReleases(today = new Date()) {
  // KCS schedule: 1st (previous month, provisional), 11th (1-10), ~15th (previous month, final), 21st (1-20).
  // Holidays push a release to the next working day, so these are approximate.
  const out = [];
  for (let k = 0; k < 2; k++) {
    const y = today.getFullYear(), m = today.getMonth() + k;
    const base = new Date(y, m, 1);
    const ym = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}`;
    const prev = addMonths(ym, -1);
    out.push({ date: new Date(base.getFullYear(), base.getMonth(), 1), what: `${fmtMonth(prev)} 월간 잠정치` });
    out.push({ date: new Date(base.getFullYear(), base.getMonth(), 11), what: `${fmtMonth(ym)} 1~10일 잠정치` });
    out.push({ date: new Date(base.getFullYear(), base.getMonth(), 15), what: `${fmtMonth(prev)} 월간 확정치` });
    out.push({ date: new Date(base.getFullYear(), base.getMonth(), 21), what: `${fmtMonth(ym)} 1~20일 잠정치` });
  }
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  return out.filter(r => r.date >= start).sort((a, b) => a.date - b.date).slice(0, 2);
}
const fmtDate = d => `${d.getMonth() + 1}월 ${d.getDate()}일`;

export async function render(root, params, ctx) {
  const { meta } = ctx;
  const [press, signals] = await Promise.all([loadPress(), loadSignals()]);
  const latest = [...press].sort((a, b) => (a.published || '').localeCompare(b.published || '') || SPAN_ORDER.indexOf(a.span) - SPAN_ORDER.indexOf(b.span)).pop();
  const flash = latestWithItems(press);
  const sectors = meta.sectors.sectors;
  const productName = Object.fromEntries(meta.products.items.map(p => [p.hs, p.ko]));
  const reporterName = Object.fromEntries(meta.countries.reporters.map(r => [String(r.code), r.ko]));

  root.innerHTML = `
    <div class="page-head"><div><h1>오늘의 수출 체크</h1>
      <p>관세청의 10일·20일 속보와 월간 통계, 해외 24개국의 수입 통계로 한국 수출의 흐름을 한눈에 봅니다. 모든 숫자는 공식 원자료에서 자동으로 수집합니다.</p></div>
      <div class="meta-line">자료 정리 ${esc((meta.built || '').slice(0, 16).replace('T', ' '))} UTC</div></div>
    <section class="hero" id="hero"></section>
    <section class="card section-gap"><div class="card-head"><div><h2>월별 수출 증가율 흐름</h2>
      <p>같은 달의 1~10일, 1~20일, 월간 수출이 전년 같은 기간보다 얼마나 늘었는지 비교합니다. 10일·20일 속보는 조업일수 차이의 영향을 크게 받습니다.</p></div></div>
      <div id="trend"></div></section>
    <section class="grid g2 section-gap">
      <div class="card"><div class="card-head"><div><h2>최신 속보 · 주요 품목</h2><p id="items-sub"></p></div></div><div id="items"></div></div>
      <div class="card"><div class="card-head"><div><h2>최신 속보 · 주요 국가</h2><p id="cty-sub"></p></div></div><div id="countries"></div></div>
    </section>
    <section class="card section-gap"><div class="card-head"><div><h2>섹터 모니터</h2>
      <p>관세청 속보 품목, 품목별 월간 수출(HS 코드), 미국의 한국산 수입(미러 통계)을 섹터별로 나란히 봅니다. 섹터를 누르면 상세 화면으로 이동합니다.</p></div></div>
      <div class="table-wrap" id="sectors"></div></section>
    <section class="grid g2 section-gap">
      <div class="card"><div class="card-head"><div><h2>해외 수입 급증 품목</h2><p>24개국 HS4 통계에서 최근 3개월 금액이 전년보다 가장 많이 늘어난 조합입니다(3개월 합계 3억 달러 이상).</p></div></div><div id="surge"></div></div>
      <div class="card"><div class="card-head"><div><h2>업데이트 소식</h2><p>자동 수집으로 새로 들어온 자료입니다.</p></div></div><div id="changes"></div></div>
    </section>`;

  // Hero: the latest release.
  const hero = root.querySelector('#hero');
  if (latest) {
    const exp = latest.exports, yoy = latest.exports_yoy || {};
    const next = nextReleases();
    hero.innerHTML = `
      <div class="card"><div class="label">${esc(releaseLabel(latest))} 수출 · ${esc(latest.published || '')} 발표</div>
        <div class="hero-figure" style="margin-top:8px">${fmtNum(exp.cur / 100, 1)}<small>억 달러</small></div>
        <div style="margin-top:6px;font-size:15px">전년 같은 기간 대비 ${deltaHTML(yoy.cur != null ? yoy.cur / 100 : null)}</div>
        <p class="muted" style="margin:10px 0 0;font-size:12.5px">${(latest.summary || []).slice(0, 2).map(esc).join('<br>')}</p>
        <p style="margin:10px 0 0;font-size:13px"><a href="${esc(latest.source)}" target="_blank" rel="noopener">관세청 보도자료 원문 ↗</a> · <a href="#korea?id=${esc(latest.id)}">속보 자세히 →</a></p>
      </div>
      <div class="grid g2" style="gap:12px">
        <div class="tile"><div class="label">수입</div><div class="value">${fmtNum((latest.imports?.cur ?? 0) / 100, 1)}<small>억 달러</small></div><div class="note">${deltaHTML(latest.imports_yoy?.cur != null ? latest.imports_yoy.cur / 100 : null)} 전년 대비</div></div>
        <div class="tile"><div class="label">무역수지</div><div class="value">${fmtNum((latest.balance?.cur ?? 0) / 100, 1)}<small>억 달러</small></div><div class="note">${latest.balance?.cur >= 0 ? '흑자' : '적자'}</div></div>
        <div class="tile"><div class="label">올해 누적 수출</div><div class="value">${fmtNum((exp.ytd ?? 0) / 100, 0)}<small>억 달러</small></div><div class="note">${deltaHTML(yoy.ytd != null ? yoy.ytd / 100 : null)} 전년 대비</div></div>
        <div class="tile"><div class="label">다음 관세청 발표(예정)</div><div class="value" style="font-size:17px;margin-top:6px">${next.map(n => `${fmtDate(n.date)} · ${esc(n.what)}`).join('<br>')}</div><div class="note">공휴일이면 다음 영업일</div></div>
      </div>`;
  } else {
    hero.innerHTML = '<div class="empty">관세청 속보를 아직 수집하지 못했습니다.</div>';
  }

  // Growth by span across months.
  const months = pressMonths(press);
  const spanDefs = [['1-10', '1~10일', SERIES[0]], ['1-20', '1~20일', SERIES[1]], ['month', '월간(확정 우선)', SERIES[2]]];
  lineChart(root.querySelector('#trend'), {
    months,
    series: spanDefs.map(([span, name, color]) => ({ name, color, values: spanSeries(press, months, span, 'yoy') })),
    fmt: v => fmtPct(v), axisFmt: v => fmtPct(v, { digits: 0 }), height: 260, label: '월별 수출 증가율',
  });

  // Latest flash items and countries.
  if (flash) {
    const sub = `${releaseLabel(flash)} · 금액 억 달러 · 전년 같은 기간 대비`;
    root.querySelector('#items-sub').textContent = sub;
    root.querySelector('#cty-sub').textContent = sub;
    const sectorOf = name => sectors.find(s => (s.tenday || []).includes(name));
    const rowsItems = (flash.items?.exports || []).map(it => {
      const hist = findItem(press, flash.span, 'items', it.name);
      const s = sectorOf(it.name);
      return `<tr><td>${esc(it.name)}</td><td class="num">${fmtNum(it.value / 100, 1)}</td><td class="num">${deltaHTML(it.yoy / 100)}</td>
        <td>${sparkline(hist.map(h => h.yoy))}</td>
        <td>${s ? `<a class="tag accent" href="#sectors?s=${s.id}">${esc(s.ko)}</a>` : '<span class="muted">—</span>'}</td></tr>`;
    }).join('');
    root.querySelector('#items').innerHTML = `<div class="table-wrap"><table><thead><tr><th>품목</th><th class="num">금액</th><th class="num">증감률</th><th>증감률 추이</th><th>섹터</th></tr></thead><tbody>${rowsItems}</tbody></table></div>`;
    const rowsCty = (flash.countries?.exports || []).map(it => {
      const hist = findItem(press, flash.span, 'countries', it.name);
      return `<tr><td>${esc(it.name)}</td><td class="num">${fmtNum(it.value / 100, 1)}</td><td class="num">${deltaHTML(it.yoy / 100)}</td><td>${sparkline(hist.map(h => h.yoy))}</td></tr>`;
    }).join('');
    root.querySelector('#countries').innerHTML = `<div class="table-wrap"><table><thead><tr><th>국가</th><th class="num">금액</th><th class="num">증감률</th><th>증감률 추이</th></tr></thead><tbody>${rowsCty}</tbody></table></div>`;
  }

  // Sector monitor.
  const ks = signals?.korea_sector || {};
  const mirror = Object.fromEntries((signals?.sector_mirror || []).map(m => [m.sector, m]));
  const rows = sectors.map(s => {
    const flashCells = (s.tenday || []).map(name => {
      const it = (flash?.items?.exports || []).find(i => i.name === name);
      return it ? `${esc(name)} ${deltaHTML(it.yoy / 100)}` : '';
    }).filter(Boolean).join('<br>') || '<span class="muted">속보 품목 아님</span>';
    const k = ks[s.id];
    const hot = signals?.korea_sub_top?.[s.id];
    const monthly = (k ? `${fmtNum(k.value / 1e5, 1)}억 · ${deltaHTML(k.yoy)} <span class="muted">(${fmtMonth(k.month)})</span>` : '<span class="muted">수집 중</span>')
      + (hot ? `<br><span class="muted">주목</span> ${esc(hot.ko)} ${deltaHTML(hot.g3)}<span class="muted"> 3개월</span>` : '');
    const m = mirror[s.id];
    const us = m ? `${fmtNum(m.value / 1e5, 1)}억${m.yoy != null ? ' · ' + deltaHTML(m.yoy) : ''}<br><span class="muted">점유율 ${fmtPct(m.share, { sign: false })} · HS ${m.hs} · ${fmtMonth(m.month)}</span>` : '<span class="muted">—</span>';
    return `<tr><td><a href="#sectors?s=${s.id}"><b>${esc(s.ko)}</b></a><br><span class="muted">HS ${s.hs.map(h => h.code).join(', ')}</span></td>
      <td>${flashCells}</td><td>${monthly}${k?.spark ? '<br>' + sparkline(k.spark) : ''}</td><td>${us}</td>
      <td class="wrap">${stockLinks(s.stocks.slice(0, 3))}</td></tr>`;
  }).join('');
  root.querySelector('#sectors').innerHTML = `<table><thead><tr><th>섹터</th><th>관세청 속보(${flash ? esc(releaseLabel(flash)) : '—'})</th><th>품목별 월간 수출</th><th>미국 수입 중 한국산</th><th>관련 종목</th></tr></thead><tbody>${rows}</tbody></table>`;

  // Global surges.
  const surge = (signals?.surge || []).slice(0, 10);
  barList(root.querySelector('#surge'), surge.map(r => ({
    name: `${reporterName[r.rep] || r.rep} ${FLOW_LABEL[r.flow]}`,
    sub: productName[r.hs] || r.hs,
    value: r.g3, label: fmtPct(r.g3),
    title: `${reporterName[r.rep]} ${FLOW_LABEL[r.flow]} · HS ${r.hs} ${productName[r.hs]} · ${fmtMonth(r.month)}까지 3개월 ${fmtPct(r.g3)} (3개월 ${fmtNum(r.value3 / 1e5, 1)}억 달러)`,
  })), { color: 'var(--pos-4)' });
  root.querySelectorAll('#surge .bar-row').forEach((row, i) => {
    row.style.cursor = 'pointer';
    const r = surge[i];
    row.addEventListener('click', () => ctx.navigate && (location.hash = `#explore?r=${r.rep}&f=${r.flow}&hs=${r.hs}`));
  });

  // Changelog.
  const changes = (meta.changes || []).slice(-12).reverse();
  root.querySelector('#changes').innerHTML = changes.length ? `<div class="table-wrap"><table><tbody>${changes.map(c => `<tr><td class="muted">${esc((c.at || '').slice(0, 10))}</td><td>${
    c.kind === 'press' ? `관세청 ${fmtMonth(c.month)} ${SPAN_LABEL[c.span] || c.span} 발표 반영` : `${esc(reporterName[c.reporter] || c.reporter)} ${FLOW_LABEL[c.flow]} ${fmtMonth(c.month)}까지 반영`}</td></tr>`).join('')}</tbody></table></div>`
    : '<div class="empty">첫 수집 이후 새로 들어온 자료가 여기에 쌓입니다.</div>';
}
