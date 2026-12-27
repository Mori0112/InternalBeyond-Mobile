#!/usr/bin/env python3
"""Consistent daily LOCAL backup; off-site transport must be configured separately."""
import argparse
import os
import time
from pathlib import Path
from server import Store


def main():
    os.umask(0o077)
    p = argparse.ArgumentParser()
    p.add_argument('--data', default='/var/lib/ib-storage')
    args = p.parse_args()
    store = Store(args.data)
    root = Path(args.data) / 'backups'
    store.backup(root / (time.strftime('%Y%m%d-%H%M%S', time.gmtime()) + '.sqlite3'))
    # Retain fourteen successful daily backups, never remove the newest one.
    for old in sorted(root.glob('*.sqlite3'), reverse=True)[14:]:
        old.unlink()
    store.gc()


if __name__ == '__main__':
    main()
