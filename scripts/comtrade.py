"""Collect monthly HS4 trade from the UN Comtrade public preview API (no key needed).

The keyless preview returns at most 500 records and one month per call, and has an hourly call
quota (about 100 calls). So the collector works through a prioritised queue of small calls and
merges every call as soon as it succeeds; when the quota runs out it stops and the next scheduled
run continues where this one left off.

Calls (every one covers all 24 reporters and both flows):
  * world:   10 products, partner World            (<= 480 records)
  * partner: 1 product, the 10 tracked partners    (<= 480 records)
Priority: stale or missing world data for recent months, missing world history, then partners.

Store: data/comtrade/p/<hs>.json, one file per product:
  {"hs", "start", "n", "v": {reporter: {flow: {partner: [kUSD per month]}}},
   "w": {reporter: {flow: [tonnes per month, World partner, reported weights only]}}}
Status: data/comtrade/status.json records when each (month, product, kind) was fetched.
"""
import argparse
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.parse

from common import (CONFIG, DATA, FetchError, http_get, last_complete_month, load_json, now_iso,
                    save_json, ym_diff, ym_range)

API = 'https://comtradeapi.un.org/public/v1/preview/C/M/HS'
STORE = DATA / 'comtrade'
STATUS = STORE / 'status.json'
START = '2021-01'
MAX_RECORDS = 500
WORLD_CHUNK = 10
PARTNER_MONTHS = 37


class QuotaExceeded(Exception):
    pass


def config():
    products = [p['hs'] for p in load_json(CONFIG / 'products.json')['items']]
    countries = load_json(CONFIG / 'countries.json')
    reporters = [r['code'] for r in countries['reporters']]
    partners = [p['code'] for p in countries['partners'] if p['code'] != 0]
    return products, reporters, partners


def request(period, reporters, products, partners):
    params = {
        'period': period.replace('-', ''),
        'reporterCode': ','.join(map(str, reporters)),
        'cmdCode': ','.join(products),
        'flowCode': 'M,X',
        'partnerCode': ','.join(map(str, partners)),
        'partner2Code': '0', 'customsCode': 'C00', 'motCode': '0',
        'maxRecords': str(MAX_RECORDS), 'includeDesc': 'false',
    }
    url = API + '?' + urllib.parse.urlencode(params, safe=',')
    try:
        body = json.loads(http_get(url, min_interval=1.3))
    except FetchError as err:
        if 'quota' in str(err).lower():
            raise QuotaExceeded(str(err)) from err
        raise
    if body.get('error'):
        raise FetchError(f"API error for {period}: {body['error']}")
    rows = body.get('data') or []
    if len(rows) >= MAX_RECORDS:  # the preview may have truncated the answer: split and retry
        if len(partners) > 1:
            half = len(partners) // 2
            return request(period, reporters, products, partners[:half]) + request(period, reporters, products, partners[half:])
        if len(products) > 1:
            half = len(products) // 2
            return request(period, reporters, products[:half], partners) + request(period, reporters, products[half:], partners)
        half = len(reporters) // 2
        return request(period, reporters[:half], products, partners) + request(period, reporters[half:], products, partners)
    return rows


def valuation(row):
    value = row.get('primaryValue')
    if value is None:
        return None
    if row.get('cifvalue') is not None and abs(row['cifvalue'] - value) < 1:
        return 'CIF'
    if row.get('fobvalue') is not None and abs(row['fobvalue'] - value) < 1:
        return 'FOB'
    return None


def pad(store, n):
    for flows in store['v'].values():
        for partners in flows.values():
            for series in partners.values():
                series.extend([None] * (n - len(series)))
    for flows in store['w'].values():
        for series in flows.values():
            series.extend([None] * (n - len(series)))
    store['n'] = max(store['n'], n)


def merge(period, rows, products, kind, status):
    """Write one call's answer. The covered cells are cleared first, so a revision that drops a
    record is reflected; cells outside this call (other partners or products) are untouched."""
    val = status.setdefault('valuation', {})
    for hs in products:
        path = STORE / 'p' / f'{hs}.json'
        store = load_json(path) or {'hs': hs, 'start': START, 'n': 0, 'v': {}, 'w': {}}
        idx = ym_diff(store['start'], period)
        if idx < 0:
            continue
        pad(store, idx + 1)
        for flows in store['v'].values():
            for partner, series in [(p, s) for partners in flows.values() for p, s in partners.items()]:
                if (partner == '0') == (kind == 'world'):
                    series[idx] = None
        if kind == 'world':
            for flows in store['w'].values():
                for series in flows.values():
                    series[idx] = None
        for row in rows:
            if str(row.get('cmdCode')) != hs or row.get('flowCode') not in ('M', 'X'):
                continue
            value = row.get('primaryValue')
            if value is None:
                continue
            rep, flow, partner = str(row['reporterCode']), row['flowCode'], str(row['partnerCode'])
            series = store['v'].setdefault(rep, {}).setdefault(flow, {}).setdefault(partner, [None] * store['n'])
            series[idx] = round(value / 1000)
            if partner == '0':
                basis = valuation(row)
                if basis:
                    val.setdefault(rep, {})[flow] = basis
                weight = row.get('netWgt')
                if weight and not row.get('isNetWgtEstimated'):
                    store['w'].setdefault(rep, {}).setdefault(flow, [None] * store['n'])[idx] = round(weight / 1000, 1)
        save_json(path, store)
        status.setdefault(kind, {}).setdefault(period, {})[hs] = now_iso()


def age_days(stamp):
    if not stamp:
        return None
    then = dt.datetime.fromisoformat(stamp)
    return (dt.datetime.now(dt.timezone.utc) - then).total_seconds() / 86400


def plan(status, products, months):
    """Ordered list of (kind, period, products). Recent months are refreshed to pick up late
    reporters and revisions: the last 13 months weekly, months 14-36 monthly, older ones never."""
    newest = months[-1]
    def needs(kind, period, hs):
        age = age_days(status.get(kind, {}).get(period, {}).get(hs))
        if age is None:
            return True
        lag = ym_diff(period, newest)
        return (lag < 13 and age >= 6.5) or (13 <= lag < 36 and age >= 30)
    def tasks(kind, periods):
        out = []
        for period in periods:
            todo = [hs for hs in products if needs(kind, period, hs)]
            step = WORLD_CHUNK if kind == 'world' else 1
            out += [(kind, period, todo[i:i + step]) for i in range(0, len(todo), step)]
        return out
    recent = list(reversed(months[-13:]))
    older = list(reversed(months[:-13]))
    # Partner detail is kept for three years plus one (enough for shares and their growth);
    # the World totals go back to 2021.
    partner_older = older[:PARTNER_MONTHS - 13]
    return tasks('world', recent) + tasks('world', older) + tasks('partner', recent) + tasks('partner', partner_older)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--end', default=None, help='last month to consider (default: last complete month)')
    ap.add_argument('--max-calls', type=int, default=95, help='stop after this many calls')
    ap.add_argument('--max-minutes', type=float, default=50)
    ap.add_argument('--plan', action='store_true', help='only print the queue size')
    ap.add_argument('--quota-wait-minutes', type=float, default=0,
                    help='when the hourly quota runs out, wait this long at most for it to refill')
    args = ap.parse_args()

    products, reporters, partners = config()
    months = ym_range(START, args.end or last_complete_month())
    status = load_json(STATUS) or {'start': START}
    queue = plan(status, products, months)
    kinds = {}
    for kind, _, chunk in queue:
        kinds[kind] = kinds.get(kind, 0) + 1
    print(f'queue: {len(queue)} calls {kinds}', flush=True)
    if args.plan:
        return 0
    began, calls, exit_code, failures, ok = time.time(), 0, 0, 0, 0
    pos = 0
    while pos < len(queue):
        kind, period, chunk = queue[pos]
        if calls >= args.max_calls or (time.time() - began) / 60 > args.max_minutes:
            break
        try:
            rows = request(period, reporters, chunk, [0] if kind == 'world' else partners)
        except QuotaExceeded as err:
            status['quota'] = {'at': now_iso(), 'message': str(err)[-160:]}
            m = re.search(r'(\d\d):(\d\d):(\d\d)', str(err))
            wait = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3)) + 20 if m else None
            if wait and wait / 60 <= args.quota_wait_minutes and (time.time() - began + wait) / 60 < args.max_minutes:
                print(f'quota reached after {calls} calls; waiting {wait // 60} min for it to refill', flush=True)
                time.sleep(wait)
                continue  # retry the same call
            print(f'quota reached after {calls} calls: {str(err)[-90:]}', flush=True)
            break
        except FetchError as err:
            status['errors'] = (status.get('errors') or [])[-30:] + [{'at': now_iso(), 'period': period, 'kind': kind, 'error': str(err)[:240]}]
            print(f'{kind} {period} {chunk[0]}: FAILED {str(err)[:160]}', flush=True)
            calls += 1
            failures += 1
            pos += 1
            if failures >= 2:  # the API is refusing for now; the next scheduled run continues
                print('two failures in a row; stopping this run', flush=True)
                break
            continue
        calls += 1
        ok += 1
        failures = 0
        pos += 1
        merge(period, rows, chunk, kind, status)
        status['updated'] = now_iso()
        save_json(STATUS, status, compact=False)
        print(f'{kind:7s} {period} {",".join(chunk)[:40]:40s} {len(rows):4d} rows', flush=True)
    save_json(STATUS, status, compact=False)
    left = len(plan(status, products, months))
    print(f'done: {calls} calls in {(time.time() - began) / 60:.1f} min; {left} calls still queued', flush=True)
    write_outputs(calls=ok, left=left)
    return exit_code


def write_outputs(**values):
    """Hand progress to the workflow (step outputs), which decides whether to chain another run."""
    target = os.environ.get('GITHUB_OUTPUT')
    if target:
        with open(target, 'a', encoding='utf-8') as fh:
            for k, v in values.items():
                fh.write(f'{k}={v}\n')


if __name__ == '__main__':
    sys.exit(main())
