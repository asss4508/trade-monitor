"""Turn the collected stores into the files the site reads, check them, and log what changed.

Outputs
  data/site/meta.json         catalog, data freshness, changelog (read first by the page)
  data/site/korea-press.json  KCS 10/20-day and monthly releases as one ordered list
  data/comtrade/r/<code>.json World-partner series of every product for one reporter
Anything inconsistent (a damaged product store, a release that contradicts its own month,
sub-categories larger than their codes) is left out of the site and listed in meta.json
'warnings', which the page shows. One broken item never stops the rest from updating.
"""
import sys

from common import CONFIG, DATA, load_json, now_iso, save_json, ym_add

SITE = DATA / 'site'
SPAN_ORDER = {'1-10': 0, '1-20': 1, 'month_prelim': 2, 'month_final': 3}
SPAN_KO = {'1-10': '1~10일', '1-20': '1~20일', 'month_prelim': '월간 잠정', 'month_final': '월간 확정'}


def latest_index(series):
    for i in range(len(series) - 1, -1, -1):
        if series[i] is not None:
            return i
    return None


def check_product(store, problems):
    """True when the product store is usable; otherwise its problems are recorded."""
    n, bad = store['n'], []
    for rep, flows in store['v'].items():
        for flow, partners in flows.items():
            for partner, series in partners.items():
                if len(series) != n:
                    bad.append(f"보고국 {rep} {flow} 상대국 {partner}: 길이 {len(series)}≠{n}")
                if any(v is not None and v < 0 for v in series):
                    bad.append(f"보고국 {rep} {flow} 상대국 {partner}: 음수 값")
    if bad:
        problems.append(f"UN Comtrade HS {store['hs']} 제외(저장 파일 이상 — {'; '.join(bad[:3])}{' 외' if len(bad) > 3 else ''})")
    return not bad


def build_comtrade(products, reporters, problems):
    by_reporter = {str(r['code']): {'code': r['code'], 'v': {}, 'w': {}} for r in reporters}
    coverage = {}
    start, n = None, 0
    for hs in products:
        store = load_json(DATA / 'comtrade' / 'p' / f'{hs}.json')
        if not store or not check_product(store, problems):
            continue
        start, n = store['start'], max(n, store['n'])
        for rep, flows in store['v'].items():
            for flow, partners in flows.items():
                world = partners.get('0')
                if not world or rep not in by_reporter:
                    continue
                by_reporter[rep]['v'].setdefault(hs, {})[flow] = world
                idx = latest_index(world)
                if idx is not None:
                    cov = coverage.setdefault(rep, {}).setdefault(flow, [None, 0])
                    cov[0] = max(cov[0] or -1, idx)
                    cov[1] += 1
            for flow, series in store['w'].get(rep, {}).items():
                by_reporter[rep]['w'].setdefault(hs, {})[flow] = series
    if start is None:
        return None
    for rep, out in by_reporter.items():
        out.update({'start': start, 'n': n})
        for flows in list(out['v'].values()) + list(out['w'].values()):
            for flow, series in flows.items():
                flows[flow] = series + [None] * (n - len(series))
        save_json(DATA / 'comtrade' / 'r' / f'{rep}.json', out)
    status = load_json(DATA / 'comtrade' / 'status.json') or {}
    latest = {rep: {flow: ym_add(start, v[0]) for flow, v in flows.items()} for rep, flows in coverage.items()}
    world_months = sorted(status.get('world', {}))
    partner_months = sorted(status.get('partner', {}))
    return {
        'start': start, 'n': n, 'latest': latest, 'valuation': status.get('valuation', {}),
        'world_fetched': world_months, 'partner_fetched': partner_months,
        'updated': status.get('updated'), 'world_months': [world_months[0], world_months[-1]] if world_months else None,
        'partner_months': [partner_months[0], partner_months[-1]] if partner_months else None,
        'partner_month_count': len(partner_months), 'world_month_count': len(world_months),
    }


def build_press(problems):
    index = load_json(DATA / 'korea' / 'index.json') or {'releases': {}}
    out = []
    for nid in index['releases']:
        rec = load_json(DATA / 'korea' / 'releases' / f'{nid}.json')
        if not rec or not rec.get('totals'):
            continue
        t = rec['totals']
        exp = t.get('exports') or {}
        if not exp.get('cur') or exp['cur'] <= 0:
            problems.append(f"관세청 {rec.get('period')} {SPAN_KO.get(rec.get('span'), rec.get('span'))} 발표 제외(수출 총액을 읽지 못함)")
            continue
        out.append({k: rec.get(k) for k in ('id', 'period', 'span', 'published', 'title', 'source', 'summary', 'items',
                                            'countries', 'country_month', 'working_days')} | {
            'exports': exp, 'exports_yoy': t.get('exports_yoy'), 'imports': t.get('imports'),
            'imports_yoy': t.get('imports_yoy'), 'balance': t.get('balance'), 'columns': t.get('columns')})
    out.sort(key=lambda r: (r['period'], SPAN_ORDER.get(r['span'], 9)))
    out = drop_contradictions(out, problems)
    save_json(SITE / 'korea-press.json', out)
    return out


def drop_contradictions(rows, problems):
    """Within a month the cumulative 1-10 <= 1-20 <= whole month. A reversal means one of the two
    releases was misread, and it is not knowable which, so both leave the site with a warning."""
    by_month = {}
    for r in rows:
        by_month.setdefault(r['period'], {})[r['span']] = r
    drop = set()
    for month, spans in by_month.items():
        full = spans.get('month_final') or spans.get('month_prelim')
        for a, b in ((spans.get('1-10'), spans.get('1-20')), (spans.get('1-20'), full)):
            if a and b and a['exports']['cur'] > b['exports']['cur']:
                drop.update((a['id'], b['id']))
                problems.append(f"관세청 {month} {SPAN_KO[a['span']]}·{SPAN_KO[b['span']]} 발표 제외"
                                f"({SPAN_KO[a['span']]} 수출 {a['exports']['cur'] / 100:,.1f}억 달러가 "
                                f"{SPAN_KO[b['span']]} {b['exports']['cur'] / 100:,.1f}억 달러보다 큼)")
    return [r for r in rows if r['id'] not in drop]


def summarize_press(rows):
    latest = {}
    for r in rows:
        latest[r['span']] = {'period': r['period'], 'published': r['published'], 'id': r['id']}
    return {'count': len(rows), 'latest': latest, 'last': rows[-1]['period'] + ' ' + rows[-1]['span'] if rows else None}


def korea_api_summary(sectors):
    status = load_json(DATA / 'korea' / 'api_status.json') or {}
    codes = sorted({h['code'] for s in sectors for h in s['hs']})
    have = {}
    for code in codes:
        store = load_json(DATA / 'korea' / 'hs' / f'{code}.json')
        if store and store.get('exp'):
            idx = latest_index(store['exp'])
            have[code] = ym_add(store['start'], idx) if idx is not None else None
    return {'key': status.get('key', False), 'ok': status.get('ok'), 'error': status.get('error'),
            'checked': status.get('checked'), 'apis': status.get('apis') or {}, 'codes': have}


def changelog(old_meta, comtrade, press):
    entries = list((old_meta or {}).get('changes') or [])
    stamp = now_iso()
    if comtrade and old_meta and old_meta.get('comtrade'):
        before = old_meta['comtrade'].get('latest', {})
        for rep, flows in comtrade['latest'].items():
            for flow, month in flows.items():
                prev = before.get(rep, {}).get(flow)
                if prev != month and (prev is None or month > prev):
                    entries.append({'at': stamp, 'kind': 'comtrade', 'reporter': rep, 'flow': flow, 'month': month})
    if press and old_meta and old_meta.get('press'):
        seen = {v.get('id') for v in old_meta['press'].get('latest', {}).values()}
        for span, info in press['latest'].items():
            if info['id'] not in seen:
                entries.append({'at': stamp, 'kind': 'press', 'span': span, 'month': info['period'], 'published': info['published']})
    return entries[-150:]


def growth(series, i, months=1):
    """Growth of the last `months` months against the same months a year earlier."""
    if i is None or i - 12 - (months - 1) < 0:
        return None
    now = series[i - months + 1:i + 1]
    then = series[i - 12 - months + 1:i - 12 + 1]
    if len(now) != months or any(v is None for v in now + then) or sum(then) <= 0:
        return None
    return sum(now) / sum(then) - 1


def build_signals(products_cfg, sectors, start):
    """Small precomputed summaries for the overview, so it does not load every product file.
    mirror: US imports from Korea (partner 410) for each sector's HS4 heading.
    surge: largest 3-month growth by reporter, flow and product, with a size floor."""
    if not start:
        return {}
    names = {p['hs']: p['ko'] for p in products_cfg['items']}
    mirror, surge = {}, []
    for hs in names:
        store = load_json(DATA / 'comtrade' / 'p' / f'{hs}.json')
        if not store:
            continue
        us = store['v'].get('842', {}).get('M', {})
        kr, world = us.get('410'), us.get('0')
        if kr and world:
            i = latest_index(kr)
            if i is not None:
                share = kr[i] / world[i] if world[i] else None
                share_py = kr[i - 12] / world[i - 12] if i >= 12 and kr[i - 12] is not None and world[i - 12] else None
                mirror[hs] = {'month': ym_add(store['start'], i), 'value': kr[i], 'yoy': growth(kr, i), 'g3': growth(kr, i, 3),
                              'share': share, 'share_py': share_py}
        for rep, flows in store['v'].items():
            for flow, partners in flows.items():
                world = partners.get('0')
                if not world:
                    continue
                i = latest_index(world)
                g = growth(world, i, 3)
                recent = sum(v for v in world[max(0, i - 2):i + 1] if v) if i is not None else 0
                if g is not None and recent >= 300000:  # at least USD 300M over the 3 months
                    surge.append({'hs': hs, 'rep': rep, 'flow': flow, 'month': ym_add(store['start'], i), 'g3': g, 'value3': recent})
    surge.sort(key=lambda r: -r['g3'])
    sector_mirror = []
    for s in sectors['sectors']:
        heads = [h['code'][:4] for h in s['hs'] if h['code'][:4] in mirror]
        if heads:
            sector_mirror.append({'sector': s['id'], 'hs': heads[0], **mirror[heads[0]]})
    return {'mirror': mirror, 'sector_mirror': sector_mirror, 'surge': surge[:40], 'surge_down': sorted(surge, key=lambda r: r['g3'])[:20],
            **korea_hs_signals(sectors)}


def group_series(stores, groups, n):
    """Monthly exports and tonnes per sub-category: {group id: (exp, wgt)}.

    A prefix equal to a collected code takes that code's totals. Inside a code that the groups
    split, every 10-digit line goes to the group with the longest prefix that matches it, so a
    broad prefix ('854232', other memory) collects whatever narrower ones ('8542321010', DRAM)
    leave, and no line is ever counted twice. A missing line counts as zero for any month the
    code itself was collected; months the code was not collected stay None."""
    pairs = [(p, g['id']) for g in groups for p in g['hs']]
    parts = {g['id']: [] for g in groups}
    lined = set()  # groups built from 10-digit lines
    pad = lambda xs: list(xs) + [None] * (n - len(xs))
    for code, store in stores.items():
        mine = [(p, gid) for p, gid in pairs if p.startswith(code)]
        if not mine:
            continue
        collected = pad(store['exp'])
        if all(p == code for p, _ in mine):  # the whole code is one group
            parts[mine[0][1]].append((collected, pad(store.get('exp_t') or [])))
            continue
        acc = {}
        for hs10, line in (store.get('sub') or {}).items():
            best = max((pg for pg in mine if hs10.startswith(pg[0])), key=lambda pg: len(pg[0]), default=None)
            if best is None:
                continue
            e, w = acc.setdefault(best[1], ([0] * n, [0.0] * n))
            for t in range(min(n, len(line['e']))):
                e[t] += line['e'][t] or 0
                w[t] += line['w'][t] or 0
        for gid, (e, w) in acc.items():
            lined.add(gid)
            parts[gid].append(([None if collected[t] is None else e[t] for t in range(n)],
                               [None if collected[t] is None else round(w[t], 1) for t in range(n)]))
    out = {}
    for gid, ps in parts.items():
        if not ps:
            continue
        exp = [None if any(e[t] is None for e, _ in ps) else sum(e[t] for e, _ in ps) for t in range(n)]
        wgt = [None if any(w[t] is None for _, w in ps) else round(sum(w[t] for _, w in ps), 1) for t in range(n)]
        if gid in lined:  # a 10-digit code new in a later HSK edition (e.g. NCM cathodes from 2022)
            first = next((t for t, v in enumerate(exp) if v), n)  # has no history: unknown, not zero
            exp[:first], wgt[:first] = [None] * first, [None] * first
        out[gid] = (exp, wgt)
    return out


def build_korea_subs(sectors, problems):
    """data/site/korea-subs.json: per sector, the configured sub-categories as monthly series,
    plus whatever the groups leave out of the sector total ('other')."""
    out = {}
    for s in sectors['sectors']:
        stores = {}
        for h in s['hs']:
            store = load_json(DATA / 'korea' / 'hs' / f"{h['code']}.json")
            if store and store.get('exp'):
                stores[h['code']] = store
        if not stores or not s.get('subs'):
            continue
        # Codes the groups split below their own level need their 10-digit lines; until every one
        # has them the sector stays out, so a half-collected sector never shows a huge 'other'.
        split = {h['code'] for h in s['hs'] for g in s['subs'] for p in g['hs'] if p.startswith(h['code']) and p != h['code']}
        waiting = sorted(c for c in split if 'sub' not in stores.get(c, {}))
        if waiting:
            print(f"sub-categories: {s['id']} waits for 10-digit lines of {', '.join(waiting)}")
            continue
        n = max(st['n'] for st in stores.values())
        start = next(iter(stores.values()))['start']
        pad = lambda xs: list(xs) + [None] * (n - len(xs))
        series = group_series(stores, s['subs'], n)
        groups = [{'id': g['id'], 'ko': g['ko'], 'hs': g['hs'], 'exp': series[g['id']][0], 'wgt': series[g['id']][1]}
                  for g in s['subs'] if g['id'] in series]
        total = [None if any(pad(st['exp'])[t] is None for st in stores.values()) else sum(pad(st['exp'])[t] for st in stores.values()) for t in range(n)]
        other = [None if total[t] is None or any(g['exp'][t] is None for g in groups) else max(0, total[t] - sum(g['exp'][t] for g in groups)) for t in range(n)]
        over = next((t for t in range(n)  # groups must never add up to more than the codes they come from
                     if total[t] is not None and groups and all(g['exp'][t] is not None for g in groups)
                     and sum(g['exp'][t] for g in groups) > total[t] * 1.01 + 5), None)
        if over is not None:
            problems.append(f"{s['ko']} 세부 구성 제외({ym_add(start, over)} 세부 합계가 섹터 합계보다 큼)")
            continue
        out[s['id']] = {'start': start, 'n': n, 'groups': groups, 'other': other, 'total': total}
    save_json(SITE / 'korea-subs.json', out)
    return out


def sub_highlights(subs):
    """The sub-category with the strongest 3-month growth among those with at least 5% of the
    sector's last 12 months, for the overview's sector monitor."""
    top = {}
    for sid, d in subs.items():
        total = d['total']
        i = latest_index(total)
        if i is None:
            continue
        t12 = sum(v for v in total[max(0, i - 11):i + 1] if v)
        best = None
        for g in d['groups']:
            e = g['exp']
            if e[i] is None:
                continue
            share = sum(v for v in e[max(0, i - 11):i + 1] if v) / t12 if t12 else 0
            g3 = growth(e, i, 3)
            if share >= 0.05 and g3 is not None and (best is None or g3 > best['g3']):
                best = {'id': g['id'], 'ko': g['ko'], 'g3': g3, 'yoy': growth(e, i), 'share': share, 'month': ym_add(d['start'], i)}
        if best:
            top[sid] = best
    return top


def korea_hs_signals(sectors):
    """Latest month, YoY and 3-month growth of Korea's exports per HS code and per sector
    (sum of the sector's codes), from the KCS OpenAPI store."""
    codes, by_sector = {}, {}
    for s in sectors['sectors']:
        total, start = None, None
        for h in s['hs']:
            store = load_json(DATA / 'korea' / 'hs' / f"{h['code']}.json")
            if not store or not store.get('exp'):
                continue
            exp = store['exp']
            i = latest_index(exp)
            if i is None:
                continue
            codes[h['code']] = {'month': ym_add(store['start'], i), 'value': exp[i], 'yoy': growth(exp, i), 'g3': growth(exp, i, 3)}
            start = store['start']
            total = exp[:] if total is None else [None if a is None or b is None else a + b for a, b in zip(total, exp + [None] * (len(total) - len(exp)))]
        if total:
            i = latest_index(total)
            if i is not None:
                by_sector[s['id']] = {'month': ym_add(start, i), 'value': total[i], 'yoy': growth(total, i), 'g3': growth(total, i, 3),
                                      'spark': total[max(0, i - 23):i + 1]}
    return {'korea_hs': codes, 'korea_sector': by_sector}


def main():
    products_cfg = load_json(CONFIG / 'products.json')
    countries = load_json(CONFIG / 'countries.json')
    sectors = load_json(CONFIG / 'sectors.json')
    problems = []
    comtrade = build_comtrade([p['hs'] for p in products_cfg['items']], countries['reporters'], problems)
    press_rows = build_press(problems)
    press = summarize_press(press_rows)
    old = load_json(SITE / 'meta.json')
    meta = {
        'built': now_iso(),
        'products': products_cfg, 'countries': countries, 'sectors': sectors,
        'comtrade': comtrade, 'press': press, 'korea_api': korea_api_summary(sectors['sectors']),
    }
    meta['changes'] = changelog(old, comtrade, press)
    subs = build_korea_subs(sectors, problems)
    meta['warnings'] = problems[:40]
    if problems:
        print('left out of the site:\n  ' + '\n  '.join(problems[:40]))
    signals = build_signals(products_cfg, sectors, comtrade and comtrade['start'])
    signals['korea_sub_top'] = sub_highlights(subs)
    save_json(SITE / 'signals.json', signals)
    save_json(SITE / 'meta.json', meta)
    print(f"built: comtrade {comtrade['n'] if comtrade else 0} months, press {press['count']} releases, "
          f"{len(meta['changes'])} changelog entries")
    return 0


if __name__ == '__main__':
    sys.exit(main())
