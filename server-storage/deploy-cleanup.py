#!/usr/bin/env python3
"""Deploy only the cleanup HTML, preserving independent VPS HTML edits."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone

BASE_BLOB = '6adbb2b8bb12ada48a9105e0a2eb8689dba96872'
CLEANUP_BLOB = '59771b4527094a166eaf0a66533355697b2a399b'
SCRIPT = re.compile(r'<script\b(?=[^>]*\bid=["\']ib-server-sync["\'])[^>]*>\s*</script>', re.I)
CANONICAL = '<script id="ib-server-sync" src="server-sync.js"></script>'


def blob(data):
    return hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()


def normalize(data):
    text = data.decode('utf-8').replace('\r\n', '\n')
    if len(SCRIPT.findall(text)) != 1:
        raise ValueError('Expected exactly one server storage script; current page was not changed')
    return SCRIPT.sub(lambda _: CANONICAL, text)


def merge(current, base, incoming):
    with tempfile.TemporaryDirectory(prefix='ib-cleanup-merge-') as td:
        paths = [Path(td) / name for name in ('current.html', 'base.html', 'cleanup.html')]
        for path, data in zip(paths, (current, base, incoming)):
            path.write_text(normalize(data), encoding='utf-8')
        result = subprocess.run(['git', 'merge-file', '-p', *map(str, paths)], capture_output=True)
        if result.returncode:
            raise ValueError('HTML merge has conflicts. No deployed file was changed; keep the current version for review.')
        html = result.stdout.decode('utf-8')
    for item in ('page-map', 'page-beyond', 'score-wgt', 'ibfc-ta'):
        if f'id="{item}"' in html:
            raise ValueError('Retired module still exists: ' + item)
    for item in ('pf-feed', 'pfc-send', 'page-memory', 'page-api', 'ib-relay-start', 'btn-export'):
        if f'id="{item}"' not in html:
            raise ValueError('Required feature missing: ' + item)
    version = hashlib.sha256(incoming).hexdigest()[:12]
    return html.replace(CANONICAL, f'<script id="ib-server-sync" src="server-sync.js?v=cleanup-{version}"></script>').encode('utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', type=Path, required=True)
    parser.add_argument('--incoming', type=Path, required=True)
    parser.add_argument('--web-root', type=Path, default=Path('/var/www/ib'))
    parser.add_argument('--backup-root', type=Path, default=Path('/root/ib-trial'))
    args = parser.parse_args()
    base, incoming = args.base.read_bytes(), args.incoming.read_bytes()
    if blob(base) != BASE_BLOB or blob(incoming) != CLEANUP_BLOB:
        raise SystemExit('Source version mismatch; nothing was deployed')
    target = args.web_root / 'index.html'
    current = target.read_bytes()
    merged = merge(current, base, incoming)
    if not (args.web_root / 'server-sync.js').is_file():
        raise SystemExit('Current server backup script missing; nothing was deployed')
    # Avoid replacing an HTML file updated by CC during this operation.
    if target.read_bytes() != current:
        raise SystemExit('Current page changed during preparation; retry after CC finishes')
    args.backup_root.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S-%f')
    backup = args.backup_root / ('index-before-cleanup-' + stamp + '.html')
    shutil.copy2(target, backup)
    fd, temporary = tempfile.mkstemp(prefix='.cleanup-', suffix='.html', dir=args.web_root)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(merged)
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(temporary, 0o644)
        if target.read_bytes() != current:
            raise SystemExit('Current page changed; nothing was deployed')
        os.replace(temporary, target)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    print('Cleanup page deployed. Existing server backup scripts and databases were kept.')
    print('Rollback command:')
    print('cp ' + str(backup) + ' ' + str(target))


if __name__ == '__main__':
    main()
