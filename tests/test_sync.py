import datetime as dt
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import urllib.error

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from catalog import build_catalog, compact_stations, due, publish_staged, validate_count, verify_catalog
from sync_catalog import FetchError, fetch_snapshot, request_json, retry_json, update


def raw_station(i):
    return {'stationuuid': str(i), 'name': '中文电台 {}'.format(i), 'url':'https://stream.example/{}'.format(i), 'countrycode':'JP', 'country':'Japan', 'lastcheckok':1, 'geo_lat':0, 'geo_long':0}


class CatalogTests(unittest.TestCase):
    def test_invalid_addresses_and_duplicates_are_excluded(self):
        data = [raw_station(1), raw_station(1), dict(raw_station(2), url='javascript:alert(1)'), dict(raw_station(3), name='  '), dict(raw_station(4), url='https://u:password@example.com/x')]
        rows = compact_stations(data)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0][10:12], [0, 0])

    def test_bad_resolved_url_falls_back_to_original(self):
        row = compact_stations([dict(raw_station(1), url_resolved='broken')])[0]
        self.assertEqual(row[2], 'https://stream.example/1')

    def test_complete_snapshot_and_shrinkage_checks(self):
        validate_count(63057,63055,63057,63055)
        for args in [(2000,2000,63057,63055), (63057,40000,63057,63055), (50000,50000,50000,63055)]:
            with self.assertRaises(ValueError):
                validate_count(*args)

    def test_exact_60_day_interval_and_manual_timestamp(self):
        manifest = {'snapshotAt':'2026-01-01T00:00:00Z', 'lastSuccessfulSyncAt':'2026-02-01T00:00:00Z'}
        date = dt.datetime(2026,2,1,tzinfo=dt.timezone.utc)
        self.assertFalse(due(manifest, date + dt.timedelta(days=59, hours=23)))
        self.assertTrue(due(manifest, date + dt.timedelta(days=60)))

    def test_corrupt_export_is_rejected_before_replacing_old_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            old, staging = root/'data', root/'staging'
            rows = compact_stations([raw_station(1)])
            build_catalog(old, rows, '2026-01-01T00:00:00Z', 'seed', 1)
            before = {p.name:p.read_bytes() for p in old.iterdir()}
            build_catalog(staging, rows, '2026-02-01T00:00:00Z', 'new', 1)
            (staging/'stations.json').write_text('truncated')
            with self.assertRaises(ValueError):
                publish_staged(staging,old)
            self.assertEqual(before, {p.name:p.read_bytes() for p in old.iterdir()})

    def test_failed_live_update_preserves_all_old_files(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)/'data'
            build_catalog(path, compact_stations([raw_station(1)]), '2026-01-01T00:00:00Z', 'seed',1)
            before = {p.name:p.read_bytes() for p in path.iterdir()}
            def fail(*args):
                raise FetchError('offline')
            with self.assertRaises(FetchError):
                update(path, force=True, hosts=['de1.api.radio-browser.info'], fetch=fail)
            self.assertEqual(before, {p.name:p.read_bytes() for p in path.iterdir()})

    def test_valid_snapshot_export_round_trip(self):
        with tempfile.TemporaryDirectory() as directory:
            rows = compact_stations([raw_station(i) for i in range(50)])
            build_catalog(directory, rows, '2026-01-01T00:00:00Z', 'seed',50)
            self.assertEqual(verify_catalog(directory)['count'],50)


class NetworkTests(unittest.TestCase):
    def test_truncated_json_retries(self):
        calls = []
        def fetch(*args):
            calls.append(args)
            if len(calls) < 3:
                raise json.JSONDecodeError('truncated', '[', 1)
            return [1,2]
        self.assertEqual(retry_json('host','/stations',fetch=fetch,sleep=lambda _:None),[1,2])
        self.assertEqual(len(calls),3)

    def test_rate_limit_respects_bounded_retry_after(self):
        calls, delays = [], []
        def fetch(*args):
            calls.append(1)
            if len(calls) == 1:
                raise urllib.error.HTTPError('url',429,'limited',{'Retry-After':'90'},None)
            return {'ok':True}
        retry_json('host','/stations',fetch=fetch,sleep=delays.append)
        self.assertEqual(delays,[30])

    def test_404_is_not_retried(self):
        def fetch(*args):
            raise urllib.error.HTTPError('url',404,'not found',{},None)
        with self.assertRaises(FetchError):
            retry_json('host','/stations',fetch=fetch,sleep=lambda _:self.fail('Unexpected retry'))

    def test_mirror_failover_rejects_partial_snapshot(self):
        def fetch(host,path):
            if path == '/json/stats':
                return {'stations':1000}
            return [raw_station(i) for i in range(20 if host == 'bad' else 1000)]
        raw, rows, host = fetch_snapshot(['bad','good'],1000,fetch)
        self.assertEqual(host,'good')
        self.assertEqual(len(rows),1000)

    def test_http_truncation_is_detected(self):
        class Response(io.BytesIO):
            headers = {'Content-Type':'application/json','Content-Length':'100'}
        with patch('urllib.request.urlopen', return_value=Response(b'[]')):
            with self.assertRaises(FetchError):
                request_json('de1.api.radio-browser.info','/json/stations')

    def test_untrusted_mirror_never_receives_request(self):
        with patch('urllib.request.urlopen') as urlopen:
            with self.assertRaises(FetchError):
                request_json('evil.example','/json/stations')
            urlopen.assert_not_called()


if __name__ == '__main__':
    unittest.main()
