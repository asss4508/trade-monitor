// 자료·업데이트: what each source covers, how fresh it is, how it updates, and what changed.
import { loadPress, fmtMonth, esc, SPAN_LABEL, FLOW_LABEL, monthDiff } from '../data.js';
import { releaseLabel } from './shared.js';

export async function render(root, params, ctx) {
  const { meta } = ctx;
  const press = await loadPress();
  const c = meta.comtrade || {};
  const api = meta.korea_api || {};
  const reporters = meta.countries.reporters;
  const rName = Object.fromEntries(reporters.map(r => [String(r.code), r.ko]));
  const totalMonths = c.start ? monthDiff(c.start, c.world_months?.[1] || c.start) + 1 : 0;
  const apiMonths = Object.values(api.codes || {}).filter(Boolean).sort();
  const latestPress = [...press].sort((a, b) => (a.published || '').localeCompare(b.published || '')).pop();

  root.innerHTML = `
    <div class="page-head"><div><h1>자료·업데이트</h1>
      <p>이 사이트의 숫자는 GitHub Actions가 정해진 시간마다 공식 원자료를 직접 받아 갱신합니다. 각 출처의 범위, 최신 기준월, 수집 상태를 확인할 수 있습니다.</p></div>
      <div class="meta-line">마지막 정리 ${esc((meta.built || '').replace('T', ' ').slice(0, 16))} UTC</div></div>
    ${(meta.warnings || []).length ? `<section class="card" style="margin-bottom:16px"><div class="callout"><b>⚠ 검증에서 빠진 항목 ${meta.warnings.length}건</b>
      <p style="margin:6px 0">마지막 정리 때 서로 맞지 않는 숫자가 있어 아래 항목은 화면에서 뺐습니다. 나머지 자료는 정상적으로 갱신됩니다.</p>
      <ul style="margin:0;padding-left:18px">${meta.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div></section>` : ''}
    <section class="card"><div class="card-head"><div><h2>출처와 갱신 주기</h2></div></div>
      <div class="table-wrap"><table><thead><tr><th>자료</th><th>내용</th><th>최신 기준</th><th>자동 갱신</th><th>원자료</th></tr></thead><tbody>
        <tr><td><b>관세청 수출입 현황(속보)</b></td><td class="wrap">1~10일·1~20일 잠정치, 월간 잠정·확정치. 총괄, 주요 10대 품목·국가(10·20일), 국가·지역별(월간 확정)</td>
          <td>${latestPress ? esc(releaseLabel(latestPress)) + '<br><span class="muted">' + esc(latestPress.published || '') + ' 발표</span>' : '—'}</td><td>매시간 확인(발표일: 1·11·15·21일 전후)</td>
          <td><a href="https://www.korea.kr/briefing/pressReleaseList.do?repCode=B00003" target="_blank" rel="noopener">정책브리핑 관세청 보도자료 ↗</a></td></tr>
        <tr><td><b>관세청 품목별·국가별 수출입실적</b></td><td class="wrap">섹터별 HS 코드의 월간 수출액·중량(2021년~), 10단위 세부 품목, ${(meta.sectors?.countries || []).length || 19}개 주요국 수출(최근 3년)</td>
          <td>${apiMonths.length ? fmtMonth(apiMonths[apiMonths.length - 1]) : '<span class="muted">인증키 등록 전</span>'}</td><td>매시간 확인(매월 15일경 전월분 공표 후 반영, 최근 13개월은 매주 재확인)</td>
          <td><a href="https://www.data.go.kr/data/15100475/openapi.do" target="_blank" rel="noopener">공공데이터포털 ↗</a></td></tr>
        <tr><td><b>UN Comtrade</b></td><td class="wrap">${reporters.length}개 보고국 × ${(meta.products.items || []).length}개 HS4 품목 × 수출입, 상대국 전 세계(2021년~)와 ${Math.max(0, (meta.countries.partners || []).length - 1)}개국(최근 3년)</td>
          <td>${c.world_months ? fmtMonth(c.world_months[1]) : '—'}<br><span class="muted">나라별 시차 다름</span></td><td>매시간 조금씩 수집, 최근 13개월은 매주 재확인</td>
          <td><a href="https://comtradeplus.un.org/" target="_blank" rel="noopener">UN Comtrade ↗</a></td></tr>
      </tbody></table></div></section>

    <section class="grid g2 section-gap">
      <div class="card"><div class="card-head"><div><h2>UN Comtrade 수집 진행</h2><p>키 없는 공개 API는 시간당 호출 수가 제한되어, 처음 5년치는 며칠에 걸쳐 채워집니다.</p></div></div>
        <div class="kpis" style="grid-template-columns:repeat(2,minmax(0,1fr))">
          <div class="tile"><div class="label">전 세계 합계 수집 월</div><div class="value">${c.world_month_count || 0}<small>/ ${totalMonths || '—'}개월</small></div><div class="note">${c.world_months ? fmtMonth(c.world_months[0]) + '–' + fmtMonth(c.world_months[1]) : ''}</div></div>
          <div class="tile"><div class="label">상대국별 수집 월</div><div class="value">${c.partner_month_count || 0}<small>/ ${totalMonths || '—'}개월</small></div><div class="note">${c.partner_months ? fmtMonth(c.partner_months[0]) + '–' + fmtMonth(c.partner_months[1]) : '최근 달부터 차례로'}</div></div>
        </div>
        <div class="table-wrap"><table><thead><tr><th>보고국</th><th>수입 최신월</th><th>수출 최신월</th><th>평가(수입/수출)</th></tr></thead><tbody>${
          reporters.map(r => { const k = String(r.code), l = c.latest?.[k] || {}, v = c.valuation?.[k] || {};
            return `<tr><td>${esc(r.ko)}</td><td>${fmtMonth(l.M)}</td><td>${fmtMonth(l.X)}</td><td>${esc(v.M || '—')} / ${esc(v.X || '—')}</td></tr>`; }).join('')}</tbody></table></div></div>
      <div class="card"><div class="card-head"><div><h2>관세청 보도자료</h2><p>수집해 표를 읽은 최근 발표입니다.</p></div></div>
        <div class="table-wrap" style="max-height:520px;overflow:auto"><table><thead><tr><th>기준</th><th>발표일</th><th>원문</th></tr></thead><tbody>${
          [...press].sort((a, b) => (b.published || '').localeCompare(a.published || '')).map(r => `<tr><td><a href="#korea?id=${esc(r.id)}">${esc(releaseLabel(r))}</a></td><td>${esc(r.published || '')}</td><td><a href="${esc(r.source)}" target="_blank" rel="noopener">보기 ↗</a></td></tr>`).join('')}</tbody></table></div></div>
    </section>

    <section class="card section-gap"><div class="card-head"><div><h2>공공데이터포털 인증키</h2></div></div>${
      api.key && api.ok ? `<p>인증키가 등록되어 품목별 월간 자료를 받고 있습니다. 마지막 확인 ${esc((api.checked || '').slice(0, 16).replace('T', ' '))} UTC.</p>`
      : api.key && api.ok === false ? `<div class="callout"><b>인증키는 등록되었지만 아직 일부 API가 응답하지 않습니다.</b>
          ${Object.keys(api.apis || {}).length ? `<div class="table-wrap" style="margin:8px 0;background:var(--surface)"><table><tbody>${Object.entries(api.apis).map(([name, st]) => `<tr><td>${esc(name)}</td><td>${st === 'ok' ? '정상' : esc(st)}</td></tr>`).join('')}</tbody></table></div>` : esc(api.error || '')}
          'SERVICE_KEY_IS_NOT_REGISTERED_ERROR'는 활용신청 승인 직후 1~2시간 동안 흔히 나타나며, 서버에 반영되면 매시간 실행에서 자동으로 수집을 시작합니다. 몇 시간 뒤에도 같다면 마이페이지에서 세 API가 모두 '승인' 상태인지 확인하세요.
          <br><span class="muted">마지막 확인 ${esc((api.checked || '').slice(0, 16).replace('T', ' '))} UTC</span></div>`
      : `<div class="callout"><b>아직 인증키가 없습니다.</b> 섹터 트래커의 품목별 월간 수출은 키를 등록하면 자동으로 채워집니다.
        <ol><li><a href="https://www.data.go.kr" target="_blank" rel="noopener">data.go.kr</a> 로그인 후 '관세청_품목별 수출입실적(GW)', '관세청_품목별 국가별 수출입실적(GW)', '관세청_수출입총괄(GW)'을 각각 활용신청합니다.</li>
        <li>마이페이지에서 '일반 인증키(Decoding)'를 복사합니다.</li>
        <li>GitHub 저장소 Settings → Secrets and variables → Actions에 <code>DATA_GO_KR_KEY</code>라는 이름으로 저장합니다.</li></ol></div>`}
    </section>

    <section class="card section-gap"><div class="card-head"><div><h2>읽는 법과 주의점</h2></div></div>
      <details class="method" open><summary>단위와 기준</summary>
        <p>금액은 명목 미 달러입니다. 관세청 속보는 백만 달러로 발표되며 화면에서는 억 달러로 바꿔 보여 줍니다. 한국 통계는 수출 FOB, 수입 CIF 기준입니다. UN Comtrade는 각국 신고 기준을 따르며, 나라별 평가 기준은 위 표에 있습니다.</p>
        <p>10일·20일 속보는 조업일수(근무일) 차이를 보정하지 않은 잠정치입니다. 명절이 낀 달은 증가율이 크게 흔들립니다.</p></details>
      <details class="method"><summary>HS 코드와 품목 경계</summary>
        <p>섹터의 HS 코드는 대표 품목을 고른 것이며, 같은 HS에 다른 제품이 섞일 수 있습니다(예: 3002에는 톡신과 바이오시밀러가 함께 있어 6자리로 나눴습니다). 관세청 속보의 '반도체', '선박' 같은 품목은 관세청 자체 분류라 HS 4자리와 정확히 일치하지 않습니다.</p>
        <p>HS 2022 개정으로 8524(디스플레이 모듈) 등이 새로 생겼습니다. 2022년 이전 자료는 다른 코드에 있었을 수 있습니다. SSD는 HS 2022에서 8523.51로 분류됩니다.</p>
        <p>관세청 속보의 '반도체'에는 집적회로(8542) 외에 메모리 모듈(8473.30)과 개별소자(8541)가 들어갑니다. 그래서 반도체 섹터는 세 코드를 함께 봅니다.</p>
        <p>섹터의 세부 구성(예: 변압기 용량별, 메모리 D램·낸드, 승용차 동력원별 신차·중고차, 화장품 기초·색조·헤어)은 HS 6자리 소호와 관세청 10단위(HSK) 품목으로 묶습니다. 10단위 품목 하나는 가장 구체적으로 일치하는 그룹에 한 번만 들어가고, 넓은 코드(예: 메모리 8542.32)는 좁은 그룹이 가져가고 남은 품목을 모읍니다.</p>
        <p>HBM은 별도 HS 코드가 없어 복합구조칩 집적회로(8542.32-3000, MCP)에 포함되는 것으로 알려져 있습니다. 메모리 모듈은 8473.30-4060(D램 모듈)입니다.</p>
        <p>2022년 HS·HSK 개정으로 생긴 코드(스마트폰 8517.13, OLED 모듈 용도별, ESS·전기차용 리튬이온 축전지, NCM·NCA 양극재, 카메라 부분품 등)는 2022년부터 집계됩니다. 그 이전 실적은 '기타' 코드에 섞여 있어 따로 보여 주지 않습니다.</p></details>
      <details class="method"><summary>미러 통계</summary>
        <p>'미국 수입 중 한국산'은 미국 세관이 한국을 원산지로 집계한 수입입니다. 한국의 수출 통계와 시점·운임·원산지 기준이 달라 금액이 일치하지 않습니다. 대만은 UN Comtrade에서 보고국이 아니며, 상대국으로는 '기타 아시아(490)'에 포함됩니다.</p></details>
      <details class="method"><summary>관련 종목</summary>
        <p>섹터별 종목은 사용자가 정리한 엑셀 목록을 바탕으로 하되, 종목코드는 한국거래소 상장법인 목록(2026-12-22)으로 다시 확인했습니다. 투자 권유가 아닙니다.</p></details>
    </section>

    <section class="card section-gap"><div class="card-head"><div><h2>변경 이력</h2></div></div>${
      (meta.changes || []).length ? `<div class="table-wrap" style="max-height:420px;overflow:auto"><table><thead><tr><th>시각(UTC)</th><th>내용</th></tr></thead><tbody>${
        [...meta.changes].reverse().map(ch => `<tr><td class="muted">${esc((ch.at || '').replace('T', ' ').slice(0, 16))}</td><td>${
          ch.kind === 'press' ? `관세청 ${fmtMonth(ch.month)} ${SPAN_LABEL[ch.span] || ch.span} 발표 반영` : `${esc(rName[ch.reporter] || ch.reporter)} ${FLOW_LABEL[ch.flow]} ${fmtMonth(ch.month)}까지 반영`}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">아직 변경 이력이 없습니다.</div>'}</section>`;
}
