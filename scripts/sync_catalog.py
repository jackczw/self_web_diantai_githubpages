"""Fetch complete snapshots with mirror failover. Never publish partial or broken data."""
import argparse
import datetime as dt
import gzip
import http.client
import json
import os
from pathlib import Path
import random
import re
import socket
import tempfile
import time
import urllib.error
import urllib.request
from catalog import build_catalog, compact_stations, due, publish_staged, utcnow, validate_count, verify_catalog

SEEDS = ['de1.api.radio-browser.info', 'nl1.api.radio-browser.info', 'at1.api.radio-browser.info']
MAX_BYTES = 160 * 1024 * 1024
MAX_STATIONS = 200000
USER_AGENT = 'RadioAtlasPages/1.0 (GitHub Pages catalog updater)'


class FetchError(RuntimeError):
    pass


def request_json(host, path, timeout=180):
    if not re.fullmatch(r'[a-z0-9-]+\.api\.radio-browser\.info', host):
        raise FetchError('Untrusted mirror hostname')
    request = urllib.request.Request('https://' + host + path, headers={'User-Agent': USER_AGENT, 'Accept': 'application/json', 'Accept-Encoding': 'gzip'})
    with urllib.request.urlopen(request, timeout=timeout if path.startswith('/json/stations?') else min(timeout, 30)) as response:
        content_type = response.headers.get('Content-Type', '').lower()
        if 'json' not in content_type:
            raise FetchError('Expected JSON, received ' + content_type)
        chunks, size = [], 0
        while True:
            chunk = response.read(256 * 1024)
            if not chunk:
                break
            size += len(chunk)
            if size > MAX_BYTES:
                raise FetchError('Response exceeds maximum size')
            chunks.append(chunk)
        length = response.headers.get('Content-Length')
        if length is not None and size != int(length):
            raise FetchError('Truncated response body')
        body = b''.join(chunks)
        if response.headers.get('Content-Encoding', '').lower() == 'gzip':
            import io
            with gzip.GzipFile(fileobj=io.BytesIO(body)) as stream:
                body = stream.read(MAX_BYTES + 1)
            if len(body) > MAX_BYTES:
                raise FetchError('Decompressed response exceeds maximum size')
        return json.loads(body)


def retry_json(host, path, fetch=request_json, sleep=time.sleep, attempts=3):
    for attempt in range(attempts):
        try:
            return fetch(host, path)
        except (urllib.error.URLError, TimeoutError, socket.timeout, OSError, ValueError, EOFError, http.client.HTTPException, FetchError) as error:
            if isinstance(error, urllib.error.HTTPError) and error.code not in (408, 425, 429, 500, 502, 503, 504):
                raise FetchError('HTTP {} from {}'.format(error.code, host)) from error
            if attempt == attempts - 1:
                raise FetchError('{} failed after {} attempts: {}'.format(host, attempts, error)) from error
            retry_after = error.headers.get('Retry-After') if isinstance(error, urllib.error.HTTPError) and error.headers else None
            delay = min(30, max(0, int(retry_after))) if retry_after and retry_after.isdigit() else min(20, 2 ** (attempt + 1) + random.random())
            print('Retry {} on {} in {:.1f}s: {}'.format(attempt + 1, host, delay, type(error).__name__), flush=True)
            sleep(delay)


def discover_mirrors(fetch=retry_json):
    discovered = []
    try:
        for address in socket.getaddrinfo('all.api.radio-browser.info', 443, type=socket.SOCK_STREAM):
            try:
                name = socket.gethostbyaddr(address[4][0])[0].rstrip('.').lower()
                if re.fullmatch(r'[a-z0-9-]+\.api\.radio-browser\.info', name):
                    discovered.append(name)
            except OSError:
                pass
    except OSError:
        pass
    for host in list(dict.fromkeys(discovered + SEEDS))[:3]:
        try:
            servers = fetch(host, '/json/servers')
            if isinstance(servers, list):
                discovered += [s['name'].lower() for s in servers if isinstance(s, dict) and isinstance(s.get('name'), str) and re.fullmatch(r'[a-z0-9-]+\.api\.radio-browser\.info', s['name'].lower())]
            break
        except FetchError:
            continue
    return list(dict.fromkeys(discovered + SEEDS))[:8]


def fetch_snapshot(hosts, previous_count, fetch=retry_json):
    failures = []
    for host in hosts:
        try:
            print('Trying mirror: ' + host, flush=True)
            before = fetch(host, '/json/stats')
            count_before = int(before['stations'])
            if count_before >= MAX_STATIONS:
                raise FetchError('Snapshot limit reached; updater needs a larger safety limit')
            raw = fetch(host, '/json/stations?limit={}&hidebroken=false&order=name'.format(MAX_STATIONS))
            if not isinstance(raw, list):
                raise FetchError('Station response is not an array')
            after = fetch(host, '/json/stats')
            count_after = int(after['stations'])
            if abs(count_after - count_before) > max(100, count_before * 0.02):
                raise FetchError('Upstream changed too much during download')
            rows = compact_stations(raw)
            validate_count(len(raw), len(rows), max(count_before, count_after), previous_count)
            return raw, rows, host
        except (FetchError, ValueError, TypeError, KeyError) as error:
            failures.append('{}: {}'.format(host, error))
            print('Mirror rejected; preserving existing catalog. ' + failures[-1], flush=True)
    raise FetchError('No complete snapshot was obtained.\n' + '\n'.join(failures))


def update(output, force=False, fetch=retry_json, hosts=None):
    output = Path(output)
    previous = verify_catalog(output)
    if not force and not due(previous):
        print('Skipped: last successful snapshot is less than 60 days old.')
        return False
    raw, rows, host = fetch_snapshot(hosts or discover_mirrors(fetch), previous['count'], fetch)
    # A complete full download is intentional: incremental-only lists cannot reliably establish deletions.
    timestamp = utcnow()
    with tempfile.TemporaryDirectory(prefix='.sync-', dir=output.parent) as directory:
        staging = Path(directory) / 'data'
        build_catalog(staging, rows, timestamp, 'https://' + host, len(raw), synced_at=timestamp)
        publish_staged(staging, output)
    print('Updated: {} valid stations from {} source records, mirror {}'.format(len(rows), len(raw), host), flush=True)
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=Path(__file__).resolve().parent.parent / 'public/data')
    parser.add_argument('--force', action='store_true', help='Administrator update; bypass the 60-day interval')
    parser.add_argument('--direct', action='store_true', help='Explicitly bypass configured HTTP proxies for this run')
    args = parser.parse_args()
    if args.direct:
        urllib.request.install_opener(urllib.request.build_opener(urllib.request.ProxyHandler({})))
    try:
        changed = update(args.output, args.force)
    except Exception as error:
        print('UPDATE FAILED. Existing files remain unchanged. {}'.format(error), flush=True)
        raise SystemExit(1)
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
            output.write('changed={}\n'.format(str(changed).lower()))


if __name__ == '__main__':
    main()
