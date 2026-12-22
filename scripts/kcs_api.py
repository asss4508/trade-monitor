"""Monthly Korean trade by HS code and by country from the Korea Customs Service OpenAPI.

Needs DATA_GO_KR_KEY (the data.go.kr service key). Without it the script does nothing and exits
cleanly, so the scheduled workflow keeps running the keyless collectors. The key must be approved
for these three APIs on data.go.kr (one key covers all of them):
  15101609 관세청_품목별 수출입실적(GW)        Itemtrade/getItemtradeList    HS code totals
  15100475 관세청_품목별 국가별 수출입실적(GW)  nitemtrade/getNitemtradeList  HS code x country
  15102108 관세청_수출입총괄(GW)               Newtrade/getNewtradeList      overall totals
Each call covers at most 12 months. KCS revises the previous month around the 15th.
Store: data/korea/hs/<code>.json  {"code", "start", "n", "exp", "imp", "exp_t", "cty": {ISO2: [exp]}}
       data/korea/total.json      {"start", "n", "exp", "imp"}  (USD thousand, tonnes)
"""
import argparse
import os
import re
import sys
import time
import urllib.parse
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

from common import (CONFIG, DATA, FetchError, http_get, last_complete_month, load_json, now_iso,
                    save_json, ym_add, ym_diff, ym_range)

BASE = 'https://apis.data.go.kr/1220000'
STORE = DATA / 'korea'
START = '2021-01'


class KeyError_(Exception):
    pass


def encoded_key():
    key = os.environ.get('DATA_GO_KR_KEY', '').strip()
    if not key:
        return None
    return key if '%' in key else urllib.parse.quote(key, safe='')


def parse_items(xml_text):
    """Rows of a data.go.kr XML answer. Gateway errors arrive in a different envelope."""
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError as err:
        raise FetchError(f'not XML: {xml_text[:160]}') from err
    reason = root.findtext('.//returnAuthMsg') or root.findtext('.//errMsg')
    if root.tag == 'OpenAPI_ServiceResponse' or (reason and not root.findtext('.//resultCode')):
        raise KeyError_(f'{reason} ({root.findtext(".//returnReasonCode")})')
    code = root.findtext('.//resultCode')
    if code not in (None, '00', '0', '000'):
        raise FetchError(f'API result {code}: {root.findtext(".//resultMsg")}')
    return [{child.tag: (child.text or '').strip() for child in item} for item in root.iter('item')]


def to_period(value):
    value = (value or '').strip()
    if len(value) >= 7 and value[4] in '.-' and value[:4].isdigit() and value[5:7].isdigit():
        return f'{value[:4]}-{value[5:7]}'
    return None  # '총계' (range total) and anything else


def num(value):
    try:
        return float(str(value).replace(',', ''))
    except (TypeError, ValueError):
        return None


LOG = {'shown': set()}


def call(key, path, **params):
    query = '&'.join(f'{k}={v}' for k, v in params.items())
    try:
        text = http_get(f'{BASE}/{path}?serviceKey={key}&{query}', min_interval=0.25, timeout=60)
    except FetchError as err:
        # The gateway answers key problems with HTTP 401/403 and an XML reason.
        msg = str(err)
        reason = re.search(r'<errMsg>(.*?)</errMsg>', msg)
        detail = re.search(r'<returnAuthMsg>(.*?)</returnAuthMsg>', msg)
        if reason or ' 401 ' in msg or ' 403 ' in msg:
            raise KeyError_(f"{reason.group(1) if reason else 'HTTP 401/403'}"
                            f"{' · ' + detail.group(1) if detail else ''}") from None
        raise
    rows = parse_items(text)
    total = re.search(r'<totalCount>(\d+)</totalCount>', text)
    if total and int(total.group(1)) > len(rows):
        print(f'warning: {path} {params} returned {len(rows)} of {total.group(1)} rows', flush=True)
    tag = path.split('/')[0]
    if tag not in LOG['shown'] and rows:  # one diagnostic line per API, to see what the answers look like
        LOG['shown'].add(tag)
        codes = sorted({code_of(r) for r in rows})
        print(f'{tag}: {len(rows)} rows, code levels {sorted({len(c) for c in codes})}, e.g. {codes[:4]}, fields {sorted(rows[0])}', flush=True)
    return rows


def code_of(row):
    return re.sub(r'\D', '', row.get('hsCode') or row.get('hsCd') or '')


def pick_level(rows, code):
    """Use one HS level only, so a total row and its sub-codes are never added together."""
    if not code:
        return rows
    exact = [r for r in rows if code_of(r) == code]
    if exact:
        return exact
    under = [r for r in rows if code_of(r).startswith(code)]
    if not under:
        return rows  # no code field: the API already filtered by hsSgn
    level = min(len(code_of(r)) for r in under)
    return [r for r in under if len(code_of(r)) == level]


def windows(start, end):
    out, cur = [], start
    while ym_diff(cur, end) >= 0:
        stop = min(ym_add(cur, 11), end, key=lambda m: ym_diff(start, m))
        out.append((cur, stop))
        cur = ym_add(stop, 1)
    return out


def ensure(store, n):
    for key in ('exp', 'imp', 'exp_t'):
        store.setdefault(key, [])
        store[key].extend([None] * (n - len(store[key])))
    for series in store.setdefault('cty', {}).values():
        series.extend([None] * (n - len(series)))
    for line in store.setdefault('sub', {}).values():
        for key in ('e', 'w'):
            line[key].extend([None] * (n - len(line[key])))
    store['n'] = max(store.get('n', 0), n)


def record_lines(store, code, rows):
    """Keep the 10-digit HSK lines (with KCS's Korean names) so sub-categories can be built
    without extra calls: 'sub': {hs10: {'n': name, 'e': [USD thousand], 'w': [tonnes]}}."""
    for row in rows:
        hs10 = code_of(row)
        period = to_period(row.get('year'))
        if len(hs10) != 10 or not hs10.startswith(code) or not period:
            continue
        idx = ym_diff(store['start'], period)
        if idx < 0:
            continue
        ensure(store, idx + 1)
        line = store['sub'].setdefault(hs10, {'n': (row.get('statKor') or '').strip(), 'e': [None] * store['n'], 'w': [None] * store['n']})
        line['e'][idx] = round((num(row.get('expDlr')) or 0) / 1000)
        line['w'][idx] = round((num(row.get('expWgt')) or 0) / 1000, 1)


def sum_rows(rows, fields):
    """Rows may come at the requested HS level or split into longer codes: add them up by month."""
    out = {}
    for row in rows:
        period = to_period(row.get('year'))
        if not period:
            continue
        slot = out.setdefault(period, {f: 0.0 for f in fields})
        for f in fields:
            slot[f] += num(row.get(f)) or 0.0
    return out


CTY_MONTHS = 37  # country detail: three years plus one; totals go back to 2021


def fill_quiet_months(store, months, published):
    """KCS answers a month without any trade for a code (a drilling platform month, say) with no
    row at all. For months that were asked for and are published, from the code's first figure
    on, that means 0, not None ('not collected'), so sector totals and shares stay whole.
    Months before the first figure stay None: the code may not have existed yet (HS 2022)."""
    first = next((t for t, v in enumerate(store.get('exp') or []) if v is not None), None)
    if first is None or not published:
        return 0
    top = ym_diff(store['start'], published)
    filled = 0
    for m in months:
        t = ym_diff(store['start'], m)
        if first <= t <= top:
            ensure(store, t + 1)
            if store['exp'][t] is None:
                store['exp'][t], store['imp'][t], store['exp_t'][t] = 0, store['imp'][t] or 0, 0.0
                filled += 1
    return filled


def collect_code(key, code, countries, months, store, published=None):
    ensure(store, store.get('n', 0))  # a code new in HS 2022 (e.g. 8524) answers 2021 with nothing
    cty_from = months[-1] and ym_add(months[-1], -(CTY_MONTHS - 1))
    for a, b in windows(months[0], months[-1]):
        raw = call(key, 'Itemtrade/getItemtradeList', strtYymm=a.replace('-', ''), endYymm=b.replace('-', ''), hsSgn=code)
        record_lines(store, code, raw)
        rows = pick_level(raw, code)
        for period, v in sum_rows(rows, ('expDlr', 'impDlr', 'expWgt')).items():
            idx = ym_diff(store['start'], period)
            if idx < 0:
                continue
            ensure(store, idx + 1)
            store['exp'][idx] = round(v['expDlr'] / 1000)
            store['imp'][idx] = round(v['impDlr'] / 1000)
            store['exp_t'][idx] = round(v['expWgt'] / 1000, 1)
        if ym_diff(b, cty_from) > 0:
            continue  # this window ends before the country-detail period
        # The gateway takes seconds per answer, so the 19 country calls run a few at a time
        # (request starts stay at least 0.25 s apart across threads).
        def by_country(iso):
            rows = call(key, 'nitemtrade/getNitemtradeList', strtYymm=a.replace('-', ''), endYymm=b.replace('-', ''), hsSgn=code, cntyCd=iso)
            return iso, pick_level([r for r in rows if not r.get('statCd') or r.get('statCd') == iso], code)
        with ThreadPoolExecutor(max_workers=5) as pool:
            answers = list(pool.map(by_country, [iso for iso, _ in countries]))
        for iso, rows in answers:
            series = store['cty'].setdefault(iso, [])
            for period, v in sum_rows(rows, ('expDlr',)).items():
                idx = ym_diff(store['start'], period)
                if idx < 0:
                    continue
                ensure(store, idx + 1)
                series = store['cty'][iso]
                series[idx] = round(v['expDlr'] / 1000)
    fill_quiet_months(store, months, published)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--full', action='store_true', help='refetch everything since 2021-01')
    ap.add_argument('--only', default=None, help='comma separated HS codes')
    ap.add_argument('--max-minutes', type=float, default=20, help='start no new HS code after this')
    args = ap.parse_args()
    key = encoded_key()
    status_path = STORE / 'api_status.json'
    status = load_json(status_path) or {}
    if not key:
        print('DATA_GO_KR_KEY is not set; skipping the KCS OpenAPI collector.')
        status.update({'key': False, 'checked': now_iso()})
        save_json(status_path, status, compact=False)
        return 0
    cfg = load_json(CONFIG / 'sectors.json')
    countries = cfg['countries']
    # Each sector's lead code first, so every sector shows something early in a backfill.
    leads = [s['hs'][0]['code'] for s in cfg['sectors']]
    codes = list(dict.fromkeys(leads + [h['code'] for s in cfg['sectors'] for h in s['hs']]))
    if args.only:
        codes = [c for c in codes if c in args.only.split(',')]
    end = last_complete_month()
    began, calls_ok = time.time(), 0
    # One light call per API, so the site can say which approval is missing.
    probe = ym_add(end, -1).replace('-', '')
    checks = {}
    for name, path, extra in (('수출입총괄', 'Newtrade/getNewtradeList', {}),
                              ('품목별 수출입실적', 'Itemtrade/getItemtradeList', {'hsSgn': '8542'}),
                              ('품목별 국가별 수출입실적', 'nitemtrade/getNitemtradeList', {'hsSgn': '8542', 'cntyCd': 'US'})):
        try:
            call(key, path, strtYymm=probe, endYymm=probe, **extra)
            checks[name] = 'ok'
        except KeyError_ as err:
            checks[name] = str(err)
        except FetchError as err:
            checks[name] = '응답 오류: ' + str(err)[:120]
    status['apis'] = checks
    print('API check: ' + ', '.join(f'{k}={v}' for k, v in checks.items()), flush=True)
    if any(v != 'ok' for v in checks.values()):
        status.update({'key': True, 'ok': False, 'checked': now_iso(),
                       'error': '; '.join(f'{k}: {v}' for k, v in checks.items() if v != 'ok')})
        save_json(status_path, status, compact=False)
        return 0
    try:
        # A cheap probe first: which month has KCS published? Everything else depends on it.
        total_path = STORE / 'total.json'
        total = load_json(total_path) or {'start': START, 'n': 0, 'exp': [], 'imp': []}
        recent = total.get('n', 0) == 0 or args.full
        span = ym_range(START, end) if recent else ym_range(ym_add(end, -12), end)
        for a, b in windows(span[0], span[-1]):
            for row in call(key, 'Newtrade/getNewtradeList', strtYymm=a.replace('-', ''), endYymm=b.replace('-', '')):
                period = to_period(row.get('year'))
                if not period or not num(row.get('expDlr')):
                    continue
                idx = ym_diff(total['start'], period)
                for k in ('exp', 'imp'):
                    total[k].extend([None] * (idx + 1 - len(total[k])))
                total['n'] = max(total['n'], idx + 1)
                total['exp'][idx] = round((num(row.get('expDlr')) or 0) / 1000)
                total['imp'][idx] = round((num(row.get('impDlr')) or 0) / 1000)
        total['updated'] = now_iso()
        save_json(total_path, total)
        published = next((ym_add(START, i) for i in range(len(total['exp']) - 1, -1, -1) if total['exp'][i]), None)
        # Repair stores saved before quiet months were recorded: gaps inside the collected range.
        for code in codes:
            path = STORE / 'hs' / f'{code}.json'
            store = load_json(path)
            if store and store.get('exp'):
                last = max((t for t, v in enumerate(store['exp']) if v is not None), default=-1)
                inside = [ym_add(store['start'], t) for t in range(last + 1)]
                if fill_quiet_months(store, inside, published):
                    save_json(path, store)
        for code in codes:
            if (time.time() - began) / 60 > args.max_minutes:
                print(f'time budget reached; {code} and later codes continue next run', flush=True)
                break
            path = STORE / 'hs' / f'{code}.json'
            store = load_json(path) or {'code': code, 'start': START, 'n': 0}
            fresh = not store.get('n') or args.full or 'sub' not in store  # stores from before the HS10 lines
            have = published and store.get('n', 0) > ym_diff(START, published) and store['exp'][ym_diff(START, published)] is not None
            age = (time.time() - time.mktime(time.strptime(store['updated'][:19], '%Y-%m-%dT%H:%M:%S'))) / 86400 if store.get('updated') else 99
            if not fresh and have and age < 7 and not args.only:
                continue  # up to date; revisions are picked up by the weekly refresh
            months = ym_range(START, end) if fresh else ym_range(ym_add(end, -12), end)
            # A store collected before the 10-digit lines were kept already has its country series:
            # fetch only the totals and lines (6 calls instead of about 80).
            lines_only = 'sub' not in store and bool(store.get('cty')) and not args.full
            try:
                collect_code(key, code, [] if lines_only else countries, months, store, published)
            except KeyError_:
                raise  # the key itself was refused: stop and report
            except Exception as err:  # one code failing must not stop the others
                print(f'{code}: FAILED {type(err).__name__}: {str(err)[:200]}', flush=True)
                continue
            store['updated'] = now_iso()
            save_json(path, store)
            calls_ok += 1
            print(f'{code}: {store["n"]} months, latest export {store["exp"][-1] if store.get("exp") else None}', flush=True)
    except KeyError_ as err:
        print(f'KCS OpenAPI rejected the key: {err}')
        status.update({'key': True, 'ok': False, 'error': str(err), 'checked': now_iso()})
        save_json(status_path, status, compact=False)
        return 0
    status.update({'key': True, 'ok': True, 'error': None, 'checked': now_iso(), 'codes': calls_ok,
                   'latest': end, 'minutes': round((time.time() - began) / 60, 1)})
    save_json(status_path, status, compact=False)
    # Codes still without a complete first collection (no store yet, or no 10-digit lines).
    left = sum(1 for c in codes if 'sub' not in (load_json(STORE / 'hs' / f'{c}.json') or {}))
    print(f'done: {calls_ok} codes this run; {left} codes still to collect', flush=True)
    target = os.environ.get('GITHUB_OUTPUT')
    if target:
        with open(target, 'a', encoding='utf-8') as fh:
            fh.write(f'codes={calls_ok}\nleft={left}\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
