"""Validate the exact files that will be deployed, then assemble a static Pages artifact."""
from pathlib import Path
import json
import re
import shutil
import subprocess
from catalog import verify_catalog

root = Path(__file__).resolve().parent.parent
manifest = verify_catalog(root / 'public/data')
# Classic scripts avoid module/fetch restrictions when index.html is opened locally.
sources = [root / 'public/catalog.js', root / 'public/i18n.js', root / 'public/app.js']
parts = ['const BUILTIN_MANIFEST = ' + json.dumps(manifest, ensure_ascii=False, separators=(',', ':')) + ';']
for source in sources:
    code = source.read_text()
    code = re.sub(r'^import .*?;\s*$', '', code, flags=re.MULTILINE)
    code = re.sub(r'^export ', '', code, flags=re.MULTILINE)
    parts.append(code)
(root / 'public/app.bundle.js').write_text("(() => {\n'use strict';\n" + '\n'.join(parts) + '\n})();\n')
subprocess.run(['node', '--check', str(root / 'public/app.bundle.js')], check=True)
catalog_payload = (root / 'public/data' / manifest['catalog']['path']).read_text()
(root / 'public/data/catalog-data.js').write_text('window.__radioAtlasCatalog = ' + catalog_payload + ';\n')
destination = root / 'dist'
if destination.exists():
    shutil.rmtree(destination)
shutil.copytree(root / 'public', destination)
print('Built GitHub Pages site: {} stations, snapshot {}'.format(manifest['count'], manifest['snapshotAt']))
