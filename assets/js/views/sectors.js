// 섹터 트래커: per-sector HS exports (KCS OpenAPI), flash items (KCS releases) and mirror data (Comtrade).
import { loadPress, loadSignals, loadKoreaHS, loadKoreaSubs, loadProduct, monthsFrom, fmtMonth, fmtNum, fmtPct, deltaHTML, esc,
  growth, sumWindow, lastIndex, pairedSums, SPAN_LABEL } from '../data.js';
import { lineChart, columnChart, barList, SERIES } from '../charts.js';
import { exportButtons } from '../export.js';
import { pressMonths, spanSeries, findItem, stockLinks, eok, pct } from './shared.js';

const KEY_HELP = `<div class="callout"><b>품목별 월간 수출은 공공데이터포털 인증키를 등록하면 자동으로 채워집니다.</b>
  <ol><li><a href="https://www.data.go.kr" target="_blank" rel="noopener">data.go.kr</a>에 로그인한 뒤 아래 세 API를 각각 '활용신청'합니다(무료, 보통 즉시 승인).
  <br>· <a href="https://www.data.go.kr/data/15101609/openapi.do" target="_blank" rel="noopener">관세청_품목별 수출입실적(GW)</a>
  · <a href="https://www.data.go.kr/data/15100475/openapi.do" target="_blank" rel="noopener">관세청_품목별 국가별 수출입실적(GW)</a>
  · <a href="https://www.data.go.kr/data/15102108/openapi.do" target="_blank" rel="noopener">관세청_수출입총괄(GW)</a></li>
  <li>마이페이지의 '일반 인증키(Decoding)'를 복사합니다.</li>
  <li>GitHub 저장소 Settings → Secrets and variables → Actions → New repository secret에서 이름 <code>DATA_GO_KR_KEY</code>로 저장합니다.</li></ol>
  다음 자동 실행부터 2021년 이후 월별 수출, 국가별 수출, 수출 단가가 채워집니다.</div>`;

export async function render(root, params, ctx) {
  const { meta } = ctx;
  const sectors = meta.sectors.sectors;
  const countryName = Object.fromEntries(meta.sectors.countries);
  const sector = sectors.find(s => s.id === params.get('s')) || sectors[0];
  const code = sector.hs.find(h => h.code === params.get('hs'))?.code || sector.hs[0].code;
  const hasHS = !!meta.korea_api?.codes?.[code];
  const [press, signals, store, subs] = await Promise.all([loadPress(), loadSignals(), hasHS ? loadKoreaHS(code) : null, loadKoreaSubs()]);
  const ks = signals?.korea_sector || {};

  root.innerHTML = `
    <div class="page-head"><div><h1>섹터 트래커</h1>
      <p>한국 증시의 수출 섹터를 HS 코드와 관련 종목으로 묶어, 관세청 월간 통계·속보와 해외 수입 통계를 함께 봅니다.</p></div>
      <div class="actions"><button class="btn" type="button" id="copy">현재 보기 링크 복사</button></div></div>
    <div class="sector-layout"><nav class="sector-list" aria-label="섹터 목록">${sectors.map(s => {
      const k = ks[s.id];
      const flash = (s.tenday || [])[0];
      return `<button type="button" class="sector-btn" data-s="${s.id}" ${s.id === sector.id ? 'aria-current="true"' : ''}><span><b>${esc(s.ko)}</b><small>HS ${s.hs.map(h => h.code).join(' · ')}</small></span>${k ? deltaHTML(k.yoy, { digits: 0 }) : flash ? '<span class="tag">속보</span>' : ''}</button>`;
    }).join('')}</nav>
    <div id="detail"></div></div>`;
  root.querySelector('#copy').onclick = ctx.copyLink;
  root.querySelectorAll('.sector-btn').forEach(b => b.addEventListener('click', () => ctx.navigate({ s: b.dataset.s, hs: null })));

  const detail = root.querySelector('#detail');
  detail.innerHTML = `
    <section class="card"><div class="card-head"><div><h2>${esc(sector.ko)}</h2><p>HS 코드를 고르면 아래 수치가 바뀝니다.</p></div></div>
      <div class="seg" role="group" aria-label="HS 코드 선택">${sector.hs.map(h => `<button type="button" data-hs="${h.code}" aria-pressed="${h.code === code}">${h.code} ${esc(h.ko)}</button>`).join('')}</div>
      <div style="margin-top:12px"><span class="label">관련 종목</span><div style="margin-top:6px">${stockLinks(sector.stocks)}</div></div></section>
    <section class="card section-gap" id="subs"></section>
    <section class="card section-gap" id="monthly"></section>
    <section class="card section-gap" id="flash" hidden></section>
    <section class="card section-gap" id="mirror"></section>`;
  detail.querySelectorAll('[data-hs]').forEach(b => b.addEventListener('click', () => ctx.navigate({ s: sector.id, hs: b.dataset.hs })));

  renderSubs(detail.querySelector('#subs'), sector, subs[sector.id], params.get('sm') === 'yoy' ? 'yoy' : 'value', ctx, meta.korea_api || {});
  renderMonthly(detail.querySelector('#monthly'), sector, code, store, countryName, meta.korea_api || {});
  renderFlash(detail.querySelector('#flash'), sector, press);
  await renderMirror(detail.querySelector('#mirror'), code, meta);
}

const hsDot = h => (h.length > 6 ? `${h.slice(0, 4)}.${h.slice(4, 6)}-${h.slice(6)}` : h.length > 4 ? h.slice(0, 4) + '.' + h.slice(4) : h);

// Sub-categories (HS 2022 subheadings, e.g. transformers by kVA, cosmetics by type) for the whole sector.
function renderSubs(card, sector, data, metric, ctx, api) {
  const head = `<div class="card-head"><div><h2>세부 구성 · ${esc(sector.ko)}</h2>
    <p>HS 6자리 소호와 관세청 10단위 품목(HSK)으로 나눈 수출입니다. 그룹 정의는 아래 표의 HS 코드를 보세요. 2022년 HS 개정으로 새로 생긴 코드는 그해부터 집계됩니다.</p></div><span class="x"></span></div>`;
  const ready = data && data.groups.some(g => g.hs.some(h => h.length > 4));
  if (!data || !ready) {
    card.innerHTML = head + (api.key
      ? '<div class="callout">세부 품목 자료를 수집하고 있습니다. 관세청 API가 느려 섹터마다 몇 분씩 걸리며, 정시 실행에서 차례로 채워집니다.</div>'
      : '<div class="callout">공공데이터포털 인증키를 등록하면 세부 구성이 채워집니다.</div>');
    return;
  }
  const months = monthsFrom(data.start, data.n);
  const i = lastIndex(data.total);
  const t12 = sumWindow(data.total.map(v => v ?? 0), i, 12);
  const known = (xs = []) => xs.map((v, t) => (data.total[t] == null ? 0 : v ?? 0)); // shares only over months with a total
  const rows = data.groups.map(g => {
    const v12 = sumWindow(known(g.exp), i, 12);
    const w12 = sumWindow(known(g.wgt), i, 12);
    return { ...g, v12, share: t12 ? v12 / t12 : null, yoy: growth(g.exp, i), g3: growth(g.exp, i, 3), g12: growth(g.exp, i, 12), uv: w12 ? v12 / w12 : null, last: g.exp[i] };
  }).sort((a, b) => b.v12 - a.v12);
  const otherRaw = sumWindow(data.other.map(v => v ?? 0), i, 12);
  const other12 = otherRaw > t12 * 0.0005 ? otherRaw : 0; // hide a rounding remainder
  card.innerHTML = head + `
    <div class="grid g2"><div><h3>최근 12개월 수출 비중 · ${fmtMonth(months[Math.max(0, i - 11)])}–${fmtMonth(months[i])}</h3><div class="s1"></div></div>
      <div><div class="card-head" style="margin:0 0 6px"><h3 style="margin:0">월별 추이(상위 5개)</h3>
        <span class="seg" role="group" aria-label="지표"><button type="button" data-sm="value" aria-pressed="${metric === 'value'}">금액</button><button type="button" data-sm="yoy" aria-pressed="${metric === 'yoy'}">전년 대비</button></span></div><div class="s2"></div></div></div>
    <div class="table-wrap section-gap"><table><thead><tr><th>세부 품목</th><th>HS</th><th class="num">${fmtMonth(months[i])}</th><th class="num">전년 동월 대비</th><th class="num">최근 3개월</th><th class="num">최근 12개월</th><th class="num">비중</th><th class="num">단가(달러/kg)</th></tr></thead><tbody>${
      rows.map(r => `<tr><td>${esc(r.ko)}</td><td class="muted" title="${r.hs.map(hsDot).join(', ')}">${r.hs.length > 2 ? `${hsDot(r.hs[0])} 외 ${r.hs.length - 1}개` : r.hs.map(hsDot).join(', ')}</td><td class="num">${fmtNum(r.last == null ? null : r.last / 1e5, 2)}억</td><td class="num">${deltaHTML(r.yoy)}</td><td class="num">${deltaHTML(r.g3)}</td><td class="num">${fmtNum(r.v12 / 1e5, 1)}억</td><td class="num">${fmtPct(r.share, { sign: false })}</td><td class="num">${r.uv == null ? '—' : fmtNum(r.uv, r.uv >= 100 ? 0 : 1)}</td></tr>`).join('')}
      ${other12 > 0 ? `<tr><td class="muted">그 밖의 세부 품목</td><td></td><td class="num muted">${fmtNum((data.other[i] ?? 0) / 1e5, 2)}억</td><td></td><td></td><td class="num muted">${fmtNum(other12 / 1e5, 1)}억</td><td class="num muted">${fmtPct(t12 ? other12 / t12 : null, { sign: false })}</td><td></td></tr>` : ''}
    </tbody></table></div>`;
  barList(card.querySelector('.s1'), [...rows, ...(other12 > 0 ? [{ ko: '그 밖의 세부 품목', v12: other12, share: t12 ? other12 / t12 : null }] : [])].map(r => ({
    name: r.ko, value: r.v12, label: `${fmtNum(r.v12 / 1e5, 1)}억 · ${fmtPct(r.share, { sign: false })}`,
    title: `${r.ko}: 최근 12개월 ${fmtNum(r.v12 / 1e5, 1)}억 달러, 비중 ${fmtPct(r.share, { sign: false })}${r.g12 != null ? `, 직전 12개월 대비 ${fmtPct(r.g12)}` : ''}`,
  })));
  const top = rows.slice(0, 5);
  const from = Math.max(0, i - 35);
  const win = months.slice(from, i + 1);
  lineChart(card.querySelector('.s2'), {
    months: win, height: 250, label: '세부 품목 추이',
    series: top.map((g, k) => ({ name: g.ko, color: SERIES[k], values: win.map((_, j) => (metric === 'yoy' ? growth(g.exp, from + j) : (g.exp[from + j] == null ? null : g.exp[from + j] / 1e5))) })),
    fmt: v => (metric === 'yoy' ? fmtPct(v) : fmtNum(v, 2) + '억'), axisFmt: v => (metric === 'yoy' ? fmtPct(v, { digits: 0 }) : fmtNum(v, v >= 10 ? 0 : 1)),
  });
  card.querySelectorAll('[data-sm]').forEach(b => b.addEventListener('click', () => ctx.navigate({ sm: b.dataset.sm === 'yoy' ? 'yoy' : null })));
  card.querySelector('.x').append(exportButtons(() => ({
    headers: ['월', ...data.groups.map(g => `${g.ko}(천달러)`), '그 밖(천달러)'],
    rows: months.map((m, t) => [m, ...data.groups.map(g => g.exp[t]), data.other[t]]),
    filename: `관세청_${sector.ko}_세부구성`,
  })));
}

function hs10Table(store) {
  const lines = Object.entries(store.sub || {});
  if (!lines.length) return '';
  const months = monthsFrom(store.start, store.n);
  const i = lastIndex(store.exp);
  const rows = lines.map(([hs, l]) => {
    const e = l.e.map((v, t) => (v == null && store.exp[t] != null ? 0 : v));
    const v12 = sumWindow(e.map(v => v ?? 0), i, 12), w12 = sumWindow((l.w || []).map(v => v ?? 0), i, 12);
    return { hs, name: l.n, last: e[i], yoy: growth(e, i), v12, uv: w12 ? v12 / w12 : null };
  }).filter(r => r.v12 > 0).sort((a, b) => b.v12 - a.v12);
  return `<details class="method section-gap"><summary>HS 10단위 세부 품목 ${rows.length}개 · 관세청 품목명</summary>
    <div class="table-wrap" style="margin-top:8px;max-height:420px;overflow:auto"><table><thead><tr><th>HS 10단위</th><th>품목명</th><th class="num">${fmtMonth(months[i])}</th><th class="num">전년 동월 대비</th><th class="num">최근 12개월</th><th class="num">단가(달러/kg)</th></tr></thead><tbody>${
      rows.map(r => `<tr><td class="num">${r.hs.slice(0, 4)}.${r.hs.slice(4, 6)}-${r.hs.slice(6)}</td><td class="wrap">${esc(r.name)}</td><td class="num">${fmtNum((r.last ?? 0) / 1e3, 1)}백만</td><td class="num">${deltaHTML(r.yoy)}</td><td class="num">${fmtNum(r.v12 / 1e5, 2)}억</td><td class="num">${r.uv == null ? '—' : fmtNum(r.uv, r.uv >= 100 ? 0 : 1)}</td></tr>`).join('')}</tbody></table></div></details>`;
}

function renderMonthly(card, sector, code, store, countryName, api) {
  const name = sector.hs.find(h => h.code === code).ko;
  if (!store || !store.exp?.length) {
    const waiting = api.key
      ? `<div class="callout"><b>인증키가 등록되어 있습니다.</b> ${api.ok === false ? '공공데이터포털 서버에 아직 반영되지 않아 기다리는 중입니다(보통 승인 후 1~2시간). 반영되면 매시간 실행에서 자동으로 채워집니다. 상태는 <a href="#sources">자료·업데이트</a>에서 볼 수 있습니다.' : '첫 수집이 진행 중입니다. 품목이 많아 몇 번의 정시 실행에 걸쳐 채워집니다.'}</div>`
      : KEY_HELP;
    card.innerHTML = `<div class="card-head"><div><h2>월별 수출 · HS ${code} ${esc(name)}</h2><p>관세청 품목별 수출입실적(신고 기준 확정치, 매월 15일경 갱신)</p></div></div>${waiting}`;
    return;
  }
  const months = monthsFrom(store.start, store.n);
  const i = lastIndex(store.exp);
  const from = Math.max(0, i - 35);
  const unitValue = store.exp.map((v, k) => (v != null && store.exp_t?.[k] ? v / store.exp_t[k] : null));
  const s12 = sumWindow(store.exp, i, 12), g12 = growth(store.exp, i, 12);
  card.innerHTML = `<div class="card-head"><div><h2>월별 수출 · HS ${code} ${esc(name)}</h2><p>관세청 품목별 수출입실적 · 신고 기준 · ${fmtMonth(months[i])}까지</p></div><span class="x"></span></div>
    <div class="kpis">
      <div class="tile"><div class="label">${fmtMonth(months[i])} 수출</div><div class="value">${fmtNum(store.exp[i] / 1e5, 1)}<small>억 달러</small></div><div class="note">${deltaHTML(growth(store.exp, i))} 전년 동월 대비</div></div>
      <div class="tile"><div class="label">최근 3개월 증가율</div><div class="value">${deltaHTML(growth(store.exp, i, 3))}</div><div class="note">전년 같은 3개월 대비</div></div>
      <div class="tile"><div class="label">최근 12개월 수출</div><div class="value">${fmtNum(s12 / 1e5, 0)}<small>억 달러</small></div><div class="note">${deltaHTML(g12)} 직전 12개월 대비</div></div>
      <div class="tile"><div class="label">수출 단가</div><div class="value">${unitValue[i] == null ? '—' : fmtNum(unitValue[i], unitValue[i] >= 100 ? 0 : 1)}<small>달러/kg</small></div><div class="note">${deltaHTML(growth(unitValue, i))} 전년 동월 대비</div></div>
    </div>
    <div class="grid g2"><div><h3>월별 수출액(억 달러)</h3><div class="c1"></div></div><div><h3>증가율</h3><div class="c2"></div></div></div>
    <div class="grid g2 section-gap"><div><h3>국가별 수출 · 최근 12개월</h3><div class="c3"></div></div><div><h3>수출 단가(달러/kg)</h3><div class="c4"></div></div></div>
    ${hs10Table(store)}`;
  const win = months.slice(from, i + 1);
  columnChart(card.querySelector('.c1'), { months: win, values: store.exp.slice(from, i + 1).map(v => (v == null ? null : v / 1e5)), fmt: v => fmtNum(v, 1) + '억 달러', axisFmt: v => fmtNum(v, 0), label: '월별 수출액', highlight: win.length - 1 });
  lineChart(card.querySelector('.c2'), {
    months: win, height: 230, fmt: v => fmtPct(v), axisFmt: v => fmtPct(v, { digits: 0 }), label: '수출 증가율',
    series: [
      { name: '전년 동월 대비', values: win.map((_, k) => growth(store.exp, from + k)) },
      { name: '최근 3개월(전년 대비)', values: win.map((_, k) => growth(store.exp, from + k, 3)) },
    ],
  });
  const rows = Object.entries(store.cty || {}).map(([iso, s]) => ({ iso, v: sumWindow(s.map(x => x ?? 0), i, 12) || 0, g: growth(s, i, 12) }))
    .filter(r => r.v > 0).sort((a, b) => b.v - a.v);
  const other = Math.max(0, (s12 || 0) - rows.reduce((t, r) => t + r.v, 0));
  barList(card.querySelector('.c3'), [...rows.slice(0, 10), ...(other > 0 ? [{ iso: '기타', v: other }] : [])].map(r => ({
    name: countryName[r.iso] || r.iso, value: r.v,
    label: `${fmtNum(r.v / 1e5, 1)}억 · ${s12 ? fmtPct(r.v / s12, { sign: false }) : ''}`,
    title: `${countryName[r.iso] || r.iso}: ${fmtNum(r.v / 1e5, 1)}억 달러, 비중 ${s12 ? fmtPct(r.v / s12, { sign: false }) : '—'}${r.g != null ? `, 전년 대비 ${fmtPct(r.g)}` : ''}`,
  })));
  lineChart(card.querySelector('.c4'), { months: win, height: 230, series: [{ name: '수출 단가', values: unitValue.slice(from, i + 1) }], fmt: v => fmtNum(v, v >= 100 ? 0 : 2) + ' 달러/kg', axisFmt: v => fmtNum(v, v >= 100 ? 0 : 1), label: '수출 단가' });
  card.querySelector('.x').append(exportButtons(() => ({
    headers: ['월', '수출(천달러)', '수입(천달러)', '수출중량(톤)', '전년동월대비', ...Object.keys(store.cty || {}).map(c => `${countryName[c] || c} 수출(천달러)`)],
    rows: months.map((m, k) => [m, store.exp[k], store.imp?.[k], store.exp_t?.[k], growth(store.exp, k) == null ? '' : +(growth(store.exp, k) * 100).toFixed(1), ...Object.values(store.cty || {}).map(s => s[k])]),
    filename: `관세청_HS${code}_월별수출`,
  })));
}

function renderFlash(card, sector, press) {
  const names = sector.tenday || [];
  if (!names.length || !press.length) return;
  card.hidden = false;
  const months = pressMonths(press);
  card.innerHTML = `<div class="card-head"><div><h2>관세청 속보 품목</h2><p>10일·20일 속보에 나오는 대표 품목의 전년 같은 기간 대비 증가율입니다. HS 코드 경계와 꼭 같지는 않습니다.</p></div></div>
    <div class="grid ${names.length > 1 ? 'g2' : ''}">${names.map((n, k) => `<div><h3>${esc(n)}</h3><div class="f${k}"></div></div>`).join('')}</div>`;
  names.forEach((n, k) => {
    const series = ['1-10', '1-20'].map((span, j) => {
      const hist = findItem(press, span, 'items', n, 'exports', 60);
      const map = Object.fromEntries(hist.map(h => [h.period, h.yoy]));
      return { name: SPAN_LABEL[span], color: SERIES[j], values: months.map(m => map[m] ?? null) };
    });
    lineChart(card.querySelector('.f' + k), { months, series, height: 220, fmt: v => fmtPct(v), axisFmt: v => fmtPct(v, { digits: 0 }), label: `${n} 증가율` });
  });
}

async function renderMirror(card, code, meta) {
  const hs4 = code.slice(0, 4);
  const inList = meta.products.items.some(p => p.hs === hs4);
  if (!inList) {
    card.innerHTML = `<div class="card-head"><div><h2>해외 수입 통계로 본 한국산</h2></div></div><div class="empty">HS ${hs4}는 글로벌 탐색 품목에 포함되어 있지 않습니다.</div>`;
    return;
  }
  const store = await loadProduct(hs4);
  const reporters = meta.countries.reporters;
  if (!store) { card.innerHTML = '<div class="empty">해외 수입 통계를 아직 수집하지 못했습니다.</div>'; return; }
  const months = monthsFrom(store.start, store.n);
  const rows = reporters.filter(r => r.code !== 410).map(r => {
    const m = store.v[String(r.code)]?.M || {};
    const kr = m['410'], world = m['0'];
    if (!kr || !world) return null;
    const i = lastIndex(kr);
    if (i < 0) return null;
    const pair = pairedSums(kr, world, i, 12);
    return { r, i, value: kr[i], yoy: growth(kr, i), share12: pair.share, k12: pair.part, n: pair.months, kr, world };
  }).filter(Boolean).sort((a, b) => b.k12 - a.k12);
  card.innerHTML = `<div class="card-head"><div><h2>해외 수입 통계로 본 한국산 · HS ${hs4}</h2>
    <p>각국 세관이 집계한 '한국으로부터의 수입'입니다(미러 통계). 한국 통계보다 1~3개월 늦지만 상대국 시장 점유율을 볼 수 있습니다. 대만은 '기타 아시아'로 묶여 있어 보고국에서 빠집니다.</p></div>
    <a class="btn small" href="#explore?mode=korea&hs=${hs4}&f=M" style="display:inline-flex;align-items:center">글로벌 탐색에서 보기 →</a></div>
    <div class="grid g2"><div><h3>최근 12개월 수입 중 한국산 비중</h3><p class="chart-note" style="margin:0 0 6px">상대국별 자료가 있는 달만 계산합니다(12개월 미만이면 개월 수 표시).</p><div class="m1"></div></div><div><h3>주요 시장의 한국산 비중 추이</h3><div class="m2"></div></div></div>`;
  barList(card.querySelector('.m1'), rows.slice(0, 12).sort((a, b) => b.share12 - a.share12).map(x => ({
    name: x.r.ko, sub: x.n < 12 ? `${fmtMonth(months[x.i])} · ${x.n}개월` : fmtMonth(months[x.i]), value: x.share12,
    label: fmtPct(x.share12, { sign: false }),
    title: `${x.r.ko}의 한국산 수입: ${x.n}개월 ${fmtNum(x.k12 / 1e5, 1)}억 달러, 비중 ${fmtPct(x.share12, { sign: false })}, 최신월 전년 대비 ${fmtPct(x.yoy)}`,
  })));
  const top = rows.slice().sort((a, b) => b.k12 - a.k12).slice(0, 3);
  const from = Math.max(0, store.n - 36);
  const win = months.slice(from);
  lineChart(card.querySelector('.m2'), {
    months: win, height: 240, fmt: v => fmtPct(v, { sign: false }), axisFmt: v => fmtPct(v, { sign: false, digits: 0 }), label: '한국산 비중 추이',
    series: top.map((x, k) => ({ name: x.r.ko, color: SERIES[k], values: win.map((_, j) => { const t = from + j; return x.kr[t] != null && x.world[t] ? x.kr[t] / x.world[t] : null; }) })),
  });
}
