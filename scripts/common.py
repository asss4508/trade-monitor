"""Shared helpers for the data collectors: paths, JSON files, months and HTTP with retries."""
import datetime as dt
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / 'config'
DATA = ROOT / 'data'
USER_AGENT = 'trade-monitor/1.0 (+https://github.com/asss4508/trade-monitor)'

if sys.stdout.encoding and sys.stdout.encoding.lower() != 'utf-8':
    sys.stdout.reconfigure(encoding='utf-8')


def now_iso():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()


def load_json(path, default=None):
    path = Path(path)
    if not path.exists():
        return default
    with open(path, encoding='utf-8') as fh:
        return json.load(fh)


def save_json(path, obj, compact=True):
    """Write atomically so an interrupted run never leaves half a file behind."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + '.tmp')
    with open(tmp, 'w', encoding='utf-8', newline='\n') as fh:
        if compact:
            json.dump(obj, fh, ensure_ascii=False, separators=(',', ':'))
        else:
            json.dump(obj, fh, ensure_ascii=False, indent=1)
        fh.write('\n')
    os.replace(tmp, path)


# Months are 'YYYY-MM' strings throughout the site.
def ym(year, month):
    return f'{year:04d}-{month:02d}'


def ym_parse(value):
    value = str(value).replace('.', '-').replace('/', '-')
    if re.fullmatch(r'\d{6}', value):
        value = value[:4] + '-' + value[4:]
    year, month = value.split('-')[:2]
    return int(year), int(month)


def ym_add(value, months):
    year, month = ym_parse(value)
    index = year * 12 + (month - 1) + months
    return ym(index // 12, index % 12 + 1)


def ym_diff(a, b):
    """Number of months from a to b (b - a)."""
    ya, ma = ym_parse(a)
    yb, mb = ym_parse(b)
    return (yb * 12 + mb) - (ya * 12 + ma)


def ym_range(start, end):
    out, cur = [], start
    while ym_diff(cur, end) >= 0:
        out.append(cur)
        cur = ym_add(cur, 1)
    return out


def last_complete_month(today=None):
    today = today or dt.date.today()
    return ym_add(ym(today.year, today.month), -1)


class FetchError(Exception):
    pass


_last_call = {'t': 0.0}
_spacing = threading.Lock()


def _space_out(min_interval):
    """Start requests at most once per min_interval seconds, across threads."""
    if min_interval <= 0:
        return
    with _spacing:
        wait = min_interval - (time.time() - _last_call['t'])
        if wait > 0:
            time.sleep(wait)
        _last_call['t'] = time.time()


def redact(url):
    """Never let an API key reach a log or an error message."""
    return re.sub(r'(?i)((?:serviceKey|subscription-key|apikey|key)=)[^&\s]+', r'\1<hidden>', url)


def http_get(url, *, headers=None, timeout=90, retries=8, min_interval=0.0, binary=False):
    """GET with polite spacing, 429 handling (honours 'Try again in N seconds') and 5xx backoff."""
    hdrs = {'User-Agent': USER_AGENT}
    hdrs.update(headers or {})
    delay = 2.0
    shown = redact(url)[:160]
    for attempt in range(retries):
        _space_out(min_interval)
        try:
            req = urllib.request.Request(url, headers=hdrs)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                body = resp.read()
                return body if binary else body.decode('utf-8', 'replace')
        except urllib.error.HTTPError as err:
            text = err.read()[:400].decode('utf-8', 'replace')
            if err.code == 429:
                match = re.search(r'(\d+)\s*second', text)
                time.sleep((int(match.group(1)) if match else 3) + 0.6)
                continue
            if err.code >= 500:
                time.sleep(delay)
                delay = min(delay * 2, 60)
                continue
            raise FetchError(f'HTTP {err.code} for {shown}: {text[:400]}') from None
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            time.sleep(delay)
            delay = min(delay * 2, 60)
            continue
    raise FetchError(f'gave up after {retries} attempts: {shown}')
