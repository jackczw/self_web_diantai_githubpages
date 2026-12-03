import argparse
import json
from pathlib import Path
import tempfile
from catalog import build_catalog, compact_stations, publish_staged

parser = argparse.ArgumentParser(description='Import the recovered historical Radio Browser snapshot')
parser.add_argument('input', type=Path)
parser.add_argument('--output', type=Path, default=Path('public/data'))
args = parser.parse_args()
seed = json.loads(args.input.read_bytes())
raw = seed['stations']
rows = compact_stations(raw)
args.output.parent.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='.sync-', dir=args.output.parent) as directory:
    staging = Path(directory) / 'data'
    build_catalog(staging, rows, seed['builtAt'], 'Radio Browser · recovered snapshot 2026-11-04', len(raw))
    publish_staged(staging, args.output)
print('Imported {} valid stations from {} source records'.format(len(rows), len(raw)))
