// Shell: hash router (#view?key=value), freshness chips, theme toggle, shared helpers for views.
import { loadMeta, fmtMonth, SPAN_LABEL, esc } from './data.js';
import * as overview from './views/overview.js';
import * as korea from './views/korea.js';
import * as sectors from './views/sectors.js';
import * as explore from './views/explore.js';
import * as sources from './views/sources.js';

const routes = { overview, korea, sectors, explore, sources };
const view = document.getElementById('view');
let meta = null, renderSerial = 0;

function parseHash() {
  const raw = decodeURIComponent(location.hash.slice(1));
  const [name, query] = raw.split('?');
  return { name: routes[name] ? name : 'overview', params: new URLSearchParams(query || '') };
}

export function setParams(changes, { replace = true } = {}) {
  const { name, params } = parseHash();
  for (const [k, v] of Object.entries(changes)) {
    if (v == null || v === '') params.delete(k); else params.set(k, v);
  }
  const hash = '#' + name + (params.toString() ? '?' + params.toString() : '');
  if (replace) history.replaceState(null, '', hash); else history.pushState(null, '', hash);
}

export function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 1800);
}

export async function copyLink() {
  try {
    await navigator.clipboard.writeText(location.href);
    toast('현재 보기 링크를 복사했습니다.');
  } catch {
    prompt('아래 링크를 복사하세요.', location.href);
  }
}

function freshness(m) {
  const chips = [];
  const press = m.press?.latest || {};
  const latestPress = Object.entries(press).sort((a, b) => (a[1].published || '').localeCompare(b[1].published || '')).pop();
  if (latestPress) {
    const [span, info] = latestPress;
    chips.push(`<span class="chip"><span class="dot"></span>관세청 <b>${fmtMonth(info.period)} ${SPAN_LABEL[span] || span}</b></span>`);
  }
  if (m.comtrade) {
    const months = Object.values(m.comtrade.latest || {}).flatMap(f => Object.values(f)).sort();
    const top = months[months.length - 1];
    chips.push(`<span class="chip"><span class="dot"></span>Comtrade <b>${fmtMonth(top)}</b>까지</span>`);
  }
  const api = m.korea_api || {};
  const apiMonth = Object.values(api.codes || {}).filter(Boolean).sort().pop();
  chips.push(apiMonth
    ? `<span class="chip"><span class="dot"></span>품목별 월간 <b>${fmtMonth(apiMonth)}</b></span>`
    : `<span class="chip"><span class="dot stale"></span>품목별 월간 <b>${api.key ? '키 반영 대기' : '키 등록 전'}</b></span>`);
  // The site only knows its data when the last build ran; say so when that is getting old.
  const hours = m.built ? (Date.now() - Date.parse(m.built)) / 36e5 : null;
  if (hours != null && hours > 36) chips.push(`<a class="chip warn" href="#sources" title="마지막 정리 ${esc(m.built.slice(0, 16).replace('T', ' '))} UTC">⚠ 업데이트 <b>${Math.floor(hours / 24)}일째 멈춤</b></a>`);
  if ((m.warnings || []).length) chips.push(`<a class="chip warn" href="#sources">⚠ 검증 경고 <b>${m.warnings.length}건</b></a>`);
  document.getElementById('fresh').innerHTML = chips.join('');
}

async function render() {
  const serial = ++renderSerial;
  const { name, params } = parseHash();
  document.querySelectorAll('nav.tabs a').forEach(a => { if (a.dataset.route === name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  view.classList.add('loading');
  try {
    meta ||= await loadMeta();
    freshness(meta);
    const container = document.createElement('div');
    await routes[name].render(container, params, { meta, setParams, navigate, toast, copyLink, isCurrent: () => serial === renderSerial });
    if (serial !== renderSerial) return;
    view.replaceChildren(container);
  } catch (err) {
    console.error(err);
    view.innerHTML = `<div class="empty">화면을 불러오지 못했습니다: ${esc(err.message)}</div>`;
  } finally {
    if (serial === renderSerial) view.classList.remove('loading');
  }
}

let lastRoute = parseHash().name;
window.addEventListener('hashchange', () => {
  const now = parseHash().name;
  if (now !== lastRoute) window.scrollTo({ top: 0 });
  lastRoute = now;
  render();
});
document.getElementById('theme').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === 'dark'
    : matchMedia('(prefers-color-scheme: dark)').matches;
  const next = dark ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('tm-theme', next); } catch (e) { /* private mode */ }
});
// Views change their parameters through navigate(), which keeps the address shareable.
function navigate(changes) {
  setParams(changes);
  render();
}
render();
