// Helpers shared by the views: KCS release series and stock links.
// KCS releases report USD million and growth in percent; views use 억 달러 and fractions.
import { addMonths, monthDiff, fmtMonth, esc, SPAN_LABEL } from '../data.js';

const SPAN_ORDER = { '1-10': 0, '1-20': 1, month_prelim: 2, month_final: 3 };

export const eok = million => (million == null ? null : million / 100);
export const pct = p => (p == null ? null : p / 100);

export function releaseLabel(rec) {
  return rec ? `${fmtMonth(rec.period)} ${SPAN_LABEL[rec.span] || rec.span}` : '';
}

export function pressMonths(press) {
  if (!press.length) return [];
  const sorted = press.map(r => r.period).sort();
  const first = sorted[0], last = sorted[sorted.length - 1];
  return Array.from({ length: monthDiff(first, last) + 1 }, (_, i) => addMonths(first, i));
}

export function bySpan(press) {
  const map = {};
  for (const r of press) (map[r.period] ||= {})[r.span] = r;
  return map;
}

/** One value per month for a span ('1-10', '1-20' or 'month' = final, else provisional). */
export function spanSeries(press, months, span, field = 'value', side = 'exports') {
  const map = bySpan(press);
  return months.map(m => {
    const slot = map[m] || {};
    const rec = span === 'month' ? (slot.month_final || slot.month_prelim) : slot[span];
    if (!rec) return null;
    if (field === 'yoy') return pct(rec[side + '_yoy']?.cur);
    return eok(rec[side]?.cur);
  });
}

export function latestWithItems(press) {
  const withItems = press.filter(r => r.items?.exports?.length);
  withItems.sort((a, b) => a.period.localeCompare(b.period) || SPAN_ORDER[a.span] - SPAN_ORDER[b.span]);
  return withItems.pop() || null;
}

/** History of one item or country across releases of the same span. */
export function findItem(press, span, kind, name, side = 'exports', limit = 13) {
  return press
    .filter(r => r.span === span && r[kind]?.[side])
    .sort((a, b) => a.period.localeCompare(b.period))
    .map(r => {
      const it = r[kind][side].find(i => i.name === name);
      return { period: r.period, value: it ? eok(it.value) : null, yoy: it ? pct(it.yoy) : null };
    })
    .slice(-limit);
}

export function stockLinks(stocks) {
  return stocks.map(([name, code]) => `<a class="stock" href="https://finance.naver.com/item/main.naver?code=${esc(code)}" target="_blank" rel="noopener" title="네이버 증권에서 ${esc(name)} 보기">${esc(name)}<small>${esc(code)}</small></a>`).join('');
}
