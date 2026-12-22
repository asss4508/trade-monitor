// Data loading, month arithmetic, growth math and Korean number formatting.
const cache = new Map();

export async function getJSON(path, { optional = false } = {}) {
  if (cache.has(path)) return cache.get(path);
  const promise = fetch(path, { cache: 'no-cache' }).then(res => {
    if (!res.ok) {
      if (optional) return null;
      throw new Error(`${path}: HTTP ${res.status}`);
    }
    return res.json();
  });
  cache.set(path, promise);
  try {
    return await promise;
  } catch (err) {
    cache.delete(path);
    if (optional) return null;
    throw err;
  }
}

export const loadMeta = () => getJSON('data/site/meta.json');
export const loadSignals = () => getJSON('data/site/signals.json', { optional: true });
export const loadPress = () => getJSON('data/site/korea-press.json', { optional: true }).then(r => r || []);
export const loadProduct = hs => getJSON(`data/comtrade/p/${hs}.json`, { optional: true });
export const loadReporter = code => getJSON(`data/comtrade/r/${code}.json`, { optional: true });
export const loadKoreaHS = code => getJSON(`data/korea/hs/${code}.json`, { optional: true });
export const loadKoreaTotal = () => getJSON('data/korea/total.json', { optional: true });
export const loadKoreaSubs = () => getJSON('data/site/korea-subs.json', { optional: true }).then(r => r || {});

// Months are 'YYYY-MM'.
export function addMonths(ym, k) {
  const [y, m] = ym.split('-').map(Number);
  const idx = y * 12 + (m - 1) + k;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}
export function monthDiff(a, b) {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb * 12 + mb) - (ya * 12 + ma);
}
export const monthsFrom = (start, n) => Array.from({ length: n }, (_, i) => addMonths(start, i));
export const fmtMonth = ym => (ym ? ym.replace('-', '.') : '—');
export function lastIndex(series) {
  if (!series) return -1;
  for (let i = series.length - 1; i >= 0; i--) if (series[i] != null) return i;
  return -1;
}

// Growth of the last `span` months against the same months a year earlier (span 1 = YoY).
export function growth(s, i, span = 1, lag = 12) {
  if (!s || i - lag - (span - 1) < 0) return null;
  let now = 0, then = 0;
  for (let k = 0; k < span; k++) {
    const a = s[i - k], b = s[i - lag - k];
    if (a == null || b == null) return null;
    now += a; then += b;
  }
  return then > 0 ? now / then - 1 : null;
}
export const yoy = (s, i) => growth(s, i, 1, 12);
export const mom = (s, i) => growth(s, i, 1, 1);
export function movingAvg(s, i, span = 3) {
  if (!s || i - span + 1 < 0) return null;
  let t = 0;
  for (let k = 0; k < span; k++) { if (s[i - k] == null) return null; t += s[i - k]; }
  return t / span;
}
export function sumWindow(s, i, span) {
  if (!s || i - span + 1 < 0) return null;
  let t = 0;
  for (let k = 0; k < span; k++) { if (s[i - k] == null) return null; t += s[i - k]; }
  return t;
}
/**
 * Sums of `part` and `whole` over the last `span` months up to `end`, using only months where
 * `has(t)` is true. Shares stay honest while a series is still being collected.
 */
export function pairedSums(part, whole, end, span = 12, has = t => part?.[t] != null && whole?.[t] != null) {
  let a = 0, b = 0, n = 0;
  for (let t = end; t > end - span && t >= 0; t--) {
    if (!has(t) || whole?.[t] == null) continue;
    a += part?.[t] || 0; b += whole[t]; n++;
  }
  return { part: a, whole: b, months: n, share: b ? a / b : null };
}
export function threeOnThree(s, i) {
  const a = sumWindow(s, i, 3), b = sumWindow(s, i - 3, 3);
  return a != null && b ? a / b - 1 : null;
}

// Money. Stores hold USD thousand (kUSD); KCS releases hold USD million.
export const UNITS = {
  eok: { label: '억 달러', short: '억$', div: 1e5, digits: 1 },
  mil: { label: '백만 달러', short: '백만$', div: 1e3, digits: 0 },
};
export function fmtNum(x, digits = 1) {
  if (x == null || !isFinite(x)) return '—';
  return x.toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
export function fmtMoney(kusd, unit = 'eok', withUnit = false) {
  if (kusd == null) return '—';
  const u = UNITS[unit] || UNITS.eok;
  const v = kusd / u.div;
  const digits = unit === 'eok' && Math.abs(v) >= 1000 ? 0 : u.digits;
  return fmtNum(v, digits) + (withUnit ? ' ' + u.label : '');
}
export const millionToK = m => (m == null ? null : m * 1000);
export function fmtPct(x, { sign = true, digits } = {}) {
  if (x == null || !isFinite(x)) return '—';
  const p = x * 100;
  const d = digits ?? (Math.abs(p) >= 100 ? 0 : 1);
  const s = p.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
  return (sign && p > 0 ? '+' : '') + s + '%';
}
export function deltaClass(x) {
  if (x == null || !isFinite(x) || Math.abs(x) < 0.0005) return 'flat';
  return x > 0 ? 'up' : 'down';
}
export function deltaHTML(x, opts) {
  if (x == null || !isFinite(x)) return '<span class="delta flat">—</span>';
  const cls = deltaClass(x);
  const arrow = cls === 'up' ? '▲ ' : cls === 'down' ? '▼ ' : '';
  return `<span class="delta ${cls}">${arrow}${fmtPct(x, opts)}</span>`;
}
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const SPAN_LABEL = { '1-10': '1~10일', '1-20': '1~20일', month_prelim: '월간 잠정', month_final: '월간 확정' };
export const FLOW_LABEL = { M: '수입', X: '수출' };
