"""Portable catalog files shared by the seed importer, updater, and verifier."""
import collections
import datetime as dt
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import tempfile
from urllib.parse import urlsplit

FIELDS = ['id', 'name', 'url', 'country', 'countryCode', 'region', 'language', 'tags', 'codec', 'bitrate', 'latitude', 'longitude', 'available', 'votes', 'clickcount', 'hls']
MAX_FILE_BYTES = 14 * 1024 * 1024
UTC = dt.timezone.utc


def utcnow():
    return dt.datetime.now(UTC).replace(microsecond=0).isoformat().replace('+00:00', 'Z')


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')


def clean(value):
    return re.sub(r'[\x00-\x1f\x7f]', ' ', str(value or '')).strip()


def web_url(value):
    if not isinstance(value, str) or re.search(r'[\x00-\x20\x7f]', value):
        return None
    try:
        parsed = urlsplit(value)
        if parsed.scheme.lower() in ('http', 'https') and parsed.hostname and not parsed.username and not parsed.password:
            return value
    except ValueError:
        pass
    return None


def integer(value):
    try:
        return max(0, int(value or 0))
    except (ValueError, TypeError, OverflowError):
        return 0


def coordinate(value, bound):
    if value is None or isinstance(value, bool):
        return None
    try:
        number = float(value)
        return number if math.isfinite(number) and abs(number) <= bound else None
    except (ValueError, TypeError):
        return None


def compact_stations(raw):
    if not isinstance(raw, list):
        raise ValueError('Station response must be an array')
    rows, seen = [], set()
    for station in raw:
        if not isinstance(station, dict):
            continue
        identity = clean(station.get('stationuuid'))
        name = clean(station.get('name'))
        url = web_url(station.get('url_resolved')) or web_url(station.get('url'))
        if not identity or identity in seen or not name or not url:
            continue
        seen.add(identity)
        lat, lon = coordinate(station.get('geo_lat'), 90), coordinate(station.get('geo_long'), 180)
        if lat is None or lon is None:
            lat = lon = None
        code = clean(station.get('countrycode')).upper()
        if not re.fullmatch('[A-Z]{2}', code):
            code = ''
        rows.append([identity, name, url, clean(station.get('country')), code, clean(station.get('state')),
                     clean(station.get('language')), clean(station.get('tags')), clean(station.get('codec')),
                     integer(station.get('bitrate')), lat, lon, integer(station.get('lastcheckok')) == 1,
                     integer(station.get('votes')), integer(station.get('clickcount')), integer(station.get('hls')) == 1])
    return sorted(rows, key=lambda row: row[0])


def to_station(row):
    out = {'sourceId': row[0], 'name': row[1], 'url': row[2]}
    for key, index in [('country', 3), ('countryCode', 4), ('region', 5), ('language', 6), ('tags', 7), ('codec', 8)]:
        if row[index]:
            out[key] = row[index]
    if row[9] > 0:
        out['bitrate'] = row[9]
    if row[10] is not None and row[11] is not None:
        out.update(latitude=row[10], longitude=row[11])
    out['available'] = row[12]
    if row[15]:
        out['hls'] = True
    return out


def split_json(rows, byte_limit=MAX_FILE_BYTES):
    parts, items, size, count = [], [], 2, 0
    for row in rows:
        item = encode(to_station(row))
        if len(item) + 2 > byte_limit:
            raise ValueError('A station exceeds the per-file byte limit')
        if size + len(item) + bool(items) > byte_limit:
            parts.append((b'[' + b','.join(items) + b']', count))
            items, size, count = [], 2, 0
        size += len(item) + bool(items)
        items.append(item)
        count += 1
    if items:
        parts.append((b'[' + b','.join(items) + b']', count))
    return parts


def m3u(rows):
    return ('#EXTM3U\n' + ''.join('#EXTINF:-1,{}\n{}\n'.format(clean(row[1]), clean(row[2])) for row in rows)).encode('utf-8')


def validate_count(raw_count, valid_count, upstream_count, previous_count=0):
    if upstream_count < 1000:
        raise ValueError('Upstream statistics are missing or implausibly small')
    if raw_count < upstream_count * 0.98 or raw_count > upstream_count * 1.10:
        raise ValueError('Incomplete snapshot: {} records versus {} upstream'.format(raw_count, upstream_count))
    if valid_count < upstream_count * 0.95:
        raise ValueError('Too many invalid or duplicate records: {}'.format(valid_count))
    if previous_count and valid_count < previous_count * 0.90:
        raise ValueError('Unexpected shrinkage: {} versus previous {}'.format(valid_count, previous_count))


def build_catalog(destination, rows, snapshot_at, source, raw_count, synced_at=None):
    """Write all files into an unpublished staging directory before touching live data."""
    dest = Path(destination)
    dest.mkdir(parents=True, exist_ok=True)
    countries, languages, tags = {}, collections.Counter(), collections.Counter()
    for row in rows:
        if row[4]:
            c = countries.setdefault(row[4], {'code': row[4], 'name': row[3], 'count': 0})
            c['count'] += 1
        languages.update(set(v.strip().lower() for v in row[6].split(',') if v.strip()))
        tags.update(set(v.strip().lower() for v in row[7].split(',') if v.strip()))
    files = []

    def write(path, data):
        (dest / path).write_bytes(data)
        return {'path': path, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}

    catalog = write('catalog.json', encode({'fields': FIELDS, 'rows': rows}))
    parts = split_json(rows)
    for i, (data, count) in enumerate(parts):
        path = 'stations.json' if len(parts) == 1 else 'stations-{:02d}.json'.format(i + 1)
        entry = write(path, data)
        entry.update(format='json', count=count, label='完整目录 · JSON' if len(parts) == 1 else '完整目录 · JSON 第 {} / {} 份'.format(i + 1, len(parts)))
        files.append(entry)
    entry = write('stations.m3u', m3u(rows))
    entry.update(format='m3u', count=len(rows), label='完整目录 · M3U')
    files.append(entry)
    manifest = {'schemaVersion': 1, 'snapshotAt': snapshot_at, 'lastSuccessfulSyncAt': synced_at,
                'source': source, 'rawCount': raw_count, 'count': len(rows), 'availableCount': sum(row[12] for row in rows),
                'updateIntervalDays': 60, 'countries': sorted(countries.values(), key=lambda c: c['code']),
                'languages': [{'name': name, 'count': count} for name, count in languages.most_common()],
                'tags': [{'name': name, 'count': count} for name, count in tags.most_common()],
                'codecs': sorted(set(row[8] for row in rows if row[8])), 'catalog': catalog, 'files': files}
    write('manifest.json', encode(manifest))
    verify_catalog(dest)
    return manifest


def verify_catalog(destination):
    dest = Path(destination)
    manifest = json.loads((dest / 'manifest.json').read_bytes())
    if manifest['schemaVersion'] != 1 or manifest['count'] <= 0:
        raise ValueError('Invalid manifest')
    for entry in [manifest['catalog']] + manifest['files']:
        name = entry['path']
        if Path(name).name != name:
            raise ValueError('Unexpected file path in manifest')
        data = (dest / name).read_bytes()
        if len(data) != entry['bytes'] or hashlib.sha256(data).hexdigest() != entry['sha256']:
            raise ValueError('File integrity check failed: ' + name)
        if entry.get('format') == 'json' and len(data) > MAX_FILE_BYTES:
            raise ValueError('Import JSON exceeds size limit')
    catalog = json.loads((dest / manifest['catalog']['path']).read_bytes())
    rows = catalog['rows']
    if catalog['fields'] != FIELDS or len(rows) != manifest['count'] or len(set(row[0] for row in rows)) != len(rows):
        raise ValueError('Catalog count, schema, or unique IDs do not match')
    json_entries = [entry for entry in manifest['files'] if entry['format'] == 'json']
    if sum(entry['count'] for entry in json_entries) != len(rows):
        raise ValueError('Export part counts do not match')
    position = 0
    for entry in json_entries:
        stations = json.loads((dest / entry['path']).read_bytes())
        if stations != [to_station(row) for row in rows[position:position + entry['count']]]:
            raise ValueError('Exported station data does not match catalog')
        position += entry['count']
    for entry in manifest['files']:
        if entry['format'] == 'm3u' and (dest / entry['path']).read_bytes() != m3u(rows):
            raise ValueError('M3U export does not match catalog')
    return manifest


def publish_staged(staging, destination):
    """Only publish a fully verified directory. Roll back a failed filesystem swap."""
    verify_catalog(staging)
    destination = Path(destination)
    backup = destination.with_name(destination.name + '.previous')
    if backup.exists():
        raise ValueError('Previous backup exists; inspect it before updating')
    moved = False
    try:
        if destination.exists():
            destination.rename(backup)
            moved = True
        Path(staging).rename(destination)
    except BaseException:
        if moved and backup.exists() and not destination.exists():
            backup.rename(destination)
        raise
    if moved:
        shutil.rmtree(backup)


def due(manifest, now=None):
    last = manifest.get('lastSuccessfulSyncAt') or manifest['snapshotAt']
    date = dt.datetime.fromisoformat(last.replace('Z', '+00:00'))
    return ((now or dt.datetime.now(UTC)) - date).total_seconds() >= 60 * 86400
