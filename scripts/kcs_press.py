"""Collect Korea Customs Service trade releases from the government briefing site (korea.kr).

KCS publishes, every month:
  * 1~10일 and 1~20일 provisional figures (11th and 21st): totals, top-10 items, top-10 countries
  * monthly provisional figures (1st) and monthly final figures (about the 15th)
The numbers only exist in the attached HWPX/PDF files, so this reads the HWPX tables.
Parsed releases are kept under data/korea/releases/<newsId>.json; build.py turns them into the
site's time series. Text is reused under KOGL type 1 (source attribution), as korea.kr states.
"""
import argparse
import datetime as dt
import html
import io
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

from common import DATA, FetchError, http_get, load_json, now_iso, save_json

BASE = 'https://www.korea.kr'
LIST = BASE + '/briefing/pressReleaseList.do?repCode=B00003&pageIndex={page}'  # B00003 = 관세청
VIEW = BASE + '/briefing/pressReleaseView.do?newsId={id}'
OUT = DATA / 'korea' / 'releases'
INDEX = DATA / 'korea' / 'index.json'
HP = '{http://www.hancom.co.kr/hwpml/2011/paragraph}'

YEAR = r"(?:(\d{4})|['’‘`]\s*(\d{2}))년"  # '2026년' or the older "'25년"
TITLE_PATTERNS = [
    (re.compile(YEAR + r'\s*(\d{1,2})월\s*1일?\s*[~∼-]\s*(?:\d{1,2}월\s*)?(\d{1,2})일\s*수출입\s*현황'), 'days'),
    (re.compile(YEAR + r'\s*(\d{1,2})월\s*월간\s*수출입\s*현황\s*[\[(]확정치[\])]'), 'month_final'),
    (re.compile(YEAR + r'\s*(\d{1,2})월\s*수출입\s*현황\s*(?:[\[(]잠정치[\])])?\s*$'), 'month_prelim'),
]


def classify(title):
    title = title.strip()
    for pattern, kind in TITLE_PATTERNS:
        m = pattern.search(title)
        if m:
            year = int(m.group(1)) if m.group(1) else 2000 + int(m.group(2))
            period = f'{year:04d}-{int(m.group(3)):02d}'
            if kind == 'days':
                return period, f'1-{int(m.group(4))}'
            return period, kind
    return None


def number(text):
    """'16,632' -> 16632.0, '△4.3' -> -4.3, '(102.2)' -> 102.2, '-1,241' -> -1241.0."""
    if text is None:
        return None
    t = str(text).strip().strip('()').replace(',', '').replace(' ', '')
    neg = t.startswith(('△', '▽', '-', '−'))
    t = t.lstrip('△▽-−')
    if not re.fullmatch(r'\d+(\.\d+)?', t):
        return None
    value = float(t)
    return -value if neg else value


def text_of(el):
    return re.sub(r'\s+', ' ', ''.join(t.text or '' for t in el.iter(HP + 't'))).strip()


def hwpx_content(blob):
    zf = zipfile.ZipFile(io.BytesIO(blob))
    paras, tables = [], []
    for name in sorted(n for n in zf.namelist() if re.fullmatch(r'Contents/section\d+\.xml', n)):
        root = ET.fromstring(zf.read(name))
        paras += [text_of(p) for p in root.iter(HP + 'p')]
        for tbl in root.iter(HP + 'tbl'):
            tables.append([[text_of(tc) for tc in tr.findall(HP + 'tc')] for tr in tbl.iter(HP + 'tr')])
    return paras, [t for t in tables if t]


def squash(text):
    return re.sub(r'\s+', '', text or '')


TOTAL_COLS = ['py_cur', 'py_ytd', 'prev', 'cur', 'ytd']


def parse_totals(tables):
    """The 총괄 table: 구분 | previous year (period, YTD) | this year (previous month same span,
    period, YTD). Values in USD million; growth rates either on the next row or inline."""
    for rows in tables:
        if not rows or not squash(rows[0][0]).startswith('구분'):
            continue
        labels = [squash(r[0]) for r in rows]
        if not any(l.startswith('수출') for l in labels) or not any(l.startswith('무역수지') for l in labels):
            continue
        out = {'columns': rows[1] if len(rows) > 1 else []}
        for i, row in enumerate(rows):
            label = squash(row[0])
            key = 'exports' if label.startswith('수출') else 'imports' if label.startswith('수입') else 'balance' if label.startswith('무역수지') else None
            if not key:
                continue
            cells = row[1:]
            values, growth = [], []
            for c in cells:
                m = re.fullmatch(r'\s*([△▽\-−]?[\d,]+(?:\.\d+)?)\s*\(\s*([△▽\-−]?[\d.]+)\s*\)\s*', c or '')
                if m:
                    values.append(number(m.group(1))); growth.append(number(m.group(2)))
                else:
                    values.append(number(c))
            if not growth and i + 1 < len(rows) and all(re.fullmatch(r'\s*\(.*\)\s*', c or '') for c in rows[i + 1] if c):
                growth = [number(c) for c in rows[i + 1]]
            if len(values) >= 5:
                out[key] = dict(zip(TOTAL_COLS, values[-5:]))
                if len(growth) >= 5:
                    out[key + '_yoy'] = dict(zip(TOTAL_COLS, growth[-5:]))
        if 'exports' in out:
            return out
    return None


def parse_top10(tables):
    """붙임 tables of the 10/20-day releases: 수출 | 수입 halves with name, USD million, YoY %."""
    found = {}
    for rows in tables:
        if len(rows) < 4 or len(rows[0]) < 2:
            continue
        head = squash(' '.join(rows[0]))
        sub = squash(' '.join(rows[1]))
        if '수출' not in head or '수입' not in head:
            continue
        kind = 'items' if '주요품목' in sub else 'countries' if '주요국가' in sub else None
        if not kind:
            continue
        exp, imp = [], []
        for row in rows[2:]:
            if len(row) >= 6:
                for side, cells in ((exp, row[0:3]), (imp, row[3:6])):
                    name = squash(cells[0])
                    if name:
                        side.append({'name': name, 'value': number(cells[1]), 'yoy': number(cells[2])})
        found[kind] = {'exports': exp, 'imports': imp}
    return found


def parse_country_month(tables):
    """Monthly final release: exports by country/region for the month and year to date."""
    for rows in tables:
        if len(rows) < 6 or not squash(rows[0][0]).startswith('구분'):
            continue
        names = [squash(r[0]) for r in rows]
        if '전체수출' not in names:
            continue
        out = []
        for row in rows:
            name = squash(row[0]).strip('()')
            nums = [number(c) for c in row[1:]]
            if name and len(nums) >= 6 and nums[1] is not None:
                out.append({'name': name, 'sub': squash(row[0]).startswith('('), 'py': nums[0], 'value': nums[1], 'yoy': nums[2],
                            'ytd_py': nums[3], 'ytd': nums[4], 'ytd_yoy': nums[5]})
        if out:
            return out
    return None


def parse_working_days(paras):
    """'조업일수' notes, e.g. '조업일수는 8.5일로 전년동기(7.0일) 대비 1.5일 많음'."""
    for p in paras:
        if '조업일' not in p:
            continue
        nums = re.findall(r'(\d+(?:\.\d+)?)\s*일', p.split('조업일', 1)[1])
        if len(nums) >= 2:
            return {'text': p[:200], 'cur': float(nums[0]), 'py': float(nums[1])}
        if nums:
            return {'text': p[:200], 'cur': float(nums[0])}
    return None


def parse_release(meta, blob):
    paras, tables = hwpx_content(blob)
    summary = [p for p in paras if p.startswith('◇') or p.startswith('- ')][:6]
    rec = dict(meta)
    rec['summary'] = summary
    rec['totals'] = parse_totals(tables)
    rec.update(parse_top10(tables))
    if meta['span'] == 'month_final':
        rec['country_month'] = parse_country_month(tables)
    rec['working_days'] = parse_working_days(paras)
    rec['parsed_at'] = now_iso()
    return rec


def list_page(page, start=None, end=None):
    """One page of the KCS release list. Without dates the site lists about the last year only;
    older releases need a startDate/endDate window (YYYY-MM-DD)."""
    url = LIST.format(page=page) + (f'&startDate={start}&endDate={end}' if start else '')
    text = http_get(url, min_interval=1.0)
    out = []
    for nid, inner in re.findall(r'href="/briefing/pressReleaseView\.do\?newsId=(\d+)[^"]*"[^>]*>(.*?)</a>', text, re.S):
        strong = re.search(r'<strong[^>]*>(.*?)</strong>', inner, re.S)
        title = html.unescape(re.sub(r'<[^>]+>', ' ', strong.group(1) if strong else inner))
        title = re.sub(r'\s+', ' ', title).strip()
        out.append((nid, title))
    dates = re.findall(r'(20\d\d)[.-](\d\d)[.-](\d\d)', text)
    return out, dates


def attachments(news_id):
    page = http_get(VIEW.format(id=news_id), min_interval=1.0)
    title = re.search(r'<title>(.*?)</title>', page, re.S)
    links = list(dict.fromkeys(re.findall(r'href="(/common/download\.do\?fileId=\d+&amp;tblKey=\w+)"', page)))
    names = re.findall(r'(\d{6}\s[^<>"]{0,120}?\.(hwpx|hwp|pdf))', page)
    published = re.search(r'(20\d\d)\.(\d\d)\.(\d\d)', page)
    return {'title': html.unescape(title.group(1)).split('|')[0].strip() if title else '',
            'links': [BASE + html.unescape(l) for l in links],
            'files': [n[0] for n in names],
            'published': '-'.join(published.groups()) if published else None}


def fetch_release(news_id, title):
    span = classify(title)
    if not span:
        return None
    period, kind = span
    info = attachments(news_id)
    meta = {'id': news_id, 'title': title, 'period': period, 'span': kind, 'published': info['published'],
            'source': VIEW.format(id=news_id)}
    for link in info['links']:
        blob = http_get(link, binary=True, min_interval=1.0)
        if blob[:2] == b'PK':
            try:
                return parse_release(meta, blob)
            except (zipfile.BadZipFile, ET.ParseError, KeyError) as err:
                raise FetchError(f'{news_id}: unreadable HWPX ({err})') from err
    meta['error'] = 'no HWPX attachment'
    return meta


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--since', default=None, help='crawl back to this month (YYYY-MM); default: 3 list pages')
    ap.add_argument('--max-pages', type=int, default=120)
    ap.add_argument('--reparse', action='store_true', help='re-download releases already stored')
    args = ap.parse_args()
    index = load_json(INDEX) or {'releases': {}}
    new = 0
    if args.since:  # half-year windows, newest first, each paged until it runs out
        windows, end = [], dt.date.today()
        start_limit = dt.date(int(args.since[:4]), int(args.since[5:7]), 1)
        while end >= start_limit:
            begin = max(start_limit, (end.replace(day=1) - dt.timedelta(days=170)).replace(day=1))
            windows.append((begin.isoformat(), end.isoformat()))
            end = begin - dt.timedelta(days=1)
    else:
        windows = [(None, None)]
    for start, stop in windows:
        for page in range(1, (args.max_pages if start else 3) + 1):
            items, _ = list_page(page, start, stop)
            if not items:
                break
            for nid, title in items:
                done = index['releases'].get(nid, {}).get('ok')
                if not classify(title) or (done and not args.reparse):
                    continue
                try:
                    rec = fetch_release(nid, title)
                except FetchError as err:
                    print(f'{nid} {title[:40]}: FAILED {err}', flush=True)
                    continue
                save_json(OUT / f'{nid}.json', rec, compact=False)
                index['releases'][nid] = {k: rec.get(k) for k in ('title', 'period', 'span', 'published')}
                index['releases'][nid]['ok'] = bool(rec.get('totals'))
                new += 1
                totals = rec.get('totals') or {}
                print(f"{rec['period']} {rec['span']:12s} exports {totals.get('exports', {}).get('cur')} "
                      f"items {len((rec.get('items') or {}).get('exports', []))} ok={bool(totals)}", flush=True)
            save_json(INDEX, index, compact=False)
    index['updated'] = now_iso()
    save_json(INDEX, index, compact=False)
    print(f'{new} new releases; {len(index["releases"])} stored')
    return 0


if __name__ == '__main__':
    sys.exit(main())
