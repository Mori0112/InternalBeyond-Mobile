#!/usr/bin/env python3
"""Single-owner IB snapshot store. Stdlib only; bind loopback behind HTTPS nginx."""
import argparse
from contextlib import contextmanager, closing
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HASH = re.compile(r'^[0-9a-f]{64}$')
MAX_CHUNK = 2 * 1024 * 1024
MAX_MANIFEST = 4 * 1024 * 1024
MAX_TOTAL = 512 * 1024 * 1024
MAX_PARTS = 20000


def packed(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()


class Store:
    def __init__(self, root):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.path = self.root / 'ib.sqlite3'
        self.lock = threading.RLock()
        with self.connect() as db:
            db.executescript('''
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS chunks(hash TEXT PRIMARY KEY, body BLOB NOT NULL, created INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS snapshots(revision INTEGER PRIMARY KEY AUTOINCREMENT,
                    operation TEXT UNIQUE NOT NULL, manifest BLOB NOT NULL, created INTEGER NOT NULL);
            ''')
        os.chmod(self.path, 0o600)

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=30)
        try:
            db.execute('PRAGMA synchronous=FULL')
            with db:
                yield db
        finally:
            db.close()

    @staticmethod
    def validate(m):
        if not isinstance(m, dict) or set(m) != {'format', 'databases', 'parts'} or m['format'] != 1:
            raise ValueError('invalid manifest')
        databases = m['databases']
        if not isinstance(databases, list) or len(databases) > 64:
            raise ValueError('invalid databases')
        names = set()
        for d in databases:
            if not isinstance(d, dict) or set(d) != {'name', 'version', 'stores'}:
                raise ValueError('invalid database schema')
            name = d['name']
            if not isinstance(name, str) or not (name == 'InternalBeyondDB' or name.startswith('IB_')) or len(name) > 128 or name in names:
                raise ValueError('invalid database name')
            if type(d['version']) is not int or not 1 <= d['version'] <= 100000 or not isinstance(d['stores'], list) or len(d['stores']) > 200:
                raise ValueError('invalid database version/stores')
            names.add(name)
            stores = set()
            for s in d['stores']:
                if not isinstance(s, dict) or set(s) != {'name', 'keyPath', 'autoIncrement', 'indexes'}:
                    raise ValueError('invalid store schema')
                if not isinstance(s['name'], str) or len(s['name']) > 128 or s['name'] in stores:
                    raise ValueError('invalid store name')
                stores.add(s['name'])
                if type(s['autoIncrement']) is not bool or not isinstance(s['indexes'], list) or len(s['indexes']) > 100:
                    raise ValueError('invalid store options')
        parts = m['parts']
        if not isinstance(parts, list) or not 1 <= len(parts) <= MAX_PARTS:
            raise ValueError('invalid parts')
        ids, expected = set(), {'local'}
        for d in databases:
            for s in d['stores']:
                expected.add(json.dumps([d['name'], s['name']], ensure_ascii=False, separators=(',', ':')))
        for p in parts:
            if not isinstance(p, dict) or set(p) != {'id', 'chunks', 'bytes'} or not isinstance(p['id'], str) or p['id'] in ids:
                raise ValueError('invalid part')
            ids.add(p['id'])
            if not isinstance(p['chunks'], list) or not 1 <= len(p['chunks']) <= 1000 or any(not isinstance(h, str) or not HASH.fullmatch(h) for h in p['chunks']):
                raise ValueError('invalid chunk list')
            if type(p['bytes']) is not int or not 0 < p['bytes'] <= MAX_TOTAL:
                raise ValueError('invalid part size')
        if ids != expected or sum(p['bytes'] for p in parts) > MAX_TOTAL:
            raise ValueError('manifest coverage or total size')

    def head(self):
        with self.connect() as db:
            row = db.execute('SELECT revision, created FROM snapshots ORDER BY revision DESC LIMIT 1').fetchone()
        return {'revision': row[0], 'created': row[1]} if row else {'revision': 0, 'created': None}

    def missing(self, hashes):
        with self.connect() as db:
            return [h for h in hashes if not db.execute('SELECT 1 FROM chunks WHERE hash=?', (h,)).fetchone()]

    def put_chunk(self, digest, data):
        if not HASH.fullmatch(digest) or not 0 < len(data) <= MAX_CHUNK or hashlib.sha256(data).hexdigest() != digest:
            raise ValueError('chunk hash/size mismatch')
        with self.connect() as db:
            db.execute('INSERT OR IGNORE INTO chunks VALUES(?,?,?)', (digest, data, int(time.time())))

    def commit(self, base, operation, manifest):
        self.validate(manifest)
        body = packed(manifest)
        if type(base) is not int or base < 0 or not isinstance(operation, str) or not re.fullmatch(r'[a-zA-Z0-9-]{16,100}', operation):
            raise ValueError('invalid revision/operation')
        with self.lock, self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            existing = db.execute('SELECT revision,manifest FROM snapshots WHERE operation=?', (operation,)).fetchone()
            if existing:
                if existing[1] != body:
                    raise ValueError('operation reused')
                return {'revision': existing[0], 'duplicate': True}
            head = db.execute('SELECT COALESCE(MAX(revision),0) FROM snapshots').fetchone()[0]
            if head != base:
                return {'conflict': True, 'revision': head}
            for p in manifest['parts']:
                sizes = [db.execute('SELECT length(body) FROM chunks WHERE hash=?', (h,)).fetchone() for h in p['chunks']]
                if any(s is None for s in sizes) or sum(s[0] for s in sizes) != p['bytes']:
                    raise ValueError('missing chunk or size mismatch')
            cur = db.execute('INSERT INTO snapshots(operation,manifest,created) VALUES(?,?,?)', (operation, body, int(time.time())))
            rev = cur.lastrowid
            # Retain twenty complete versions. A daily SQLite backup adds a separate recovery point.
            db.execute('DELETE FROM snapshots WHERE revision NOT IN (SELECT revision FROM snapshots ORDER BY revision DESC LIMIT 20)')
        return {'revision': rev}

    def snapshot(self, rev=None):
        with self.connect() as db:
            row = db.execute('SELECT revision,manifest,created FROM snapshots WHERE revision=?', (rev,)).fetchone() if rev else db.execute('SELECT revision,manifest,created FROM snapshots ORDER BY revision DESC LIMIT 1').fetchone()
        return {'revision': row[0], 'manifest': json.loads(row[1]), 'created': row[2]} if row else None

    def history(self):
        with self.connect() as db:
            return [{'revision': r, 'created': t} for r, t in db.execute('SELECT revision,created FROM snapshots ORDER BY revision DESC')]

    def chunk(self, digest):
        with self.connect() as db:
            row = db.execute('SELECT body FROM chunks WHERE hash=?', (digest,)).fetchone()
        return row[0] if row else None

    def gc(self):
        with self.lock, self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            live = set()
            for (raw,) in db.execute('SELECT manifest FROM snapshots'):
                for p in json.loads(raw)['parts']:
                    live.update(p['chunks'])
            # In-flight uploads have at least 24h to finish.
            stale = [h for (h,) in db.execute('SELECT hash FROM chunks WHERE created<?', (int(time.time()) - 86400,)) if h not in live]
            db.executemany('DELETE FROM chunks WHERE hash=?', [(h,) for h in stale])

    def backup(self, destination):
        dest = Path(destination)
        dest.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        tmp = dest.with_suffix('.partial')
        with self.connect() as source, closing(sqlite3.connect(tmp)) as target:
            source.backup(target)
            if target.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                raise RuntimeError('backup integrity failed')
        os.chmod(tmp, 0o600)
        os.replace(tmp, dest)


class Handler(BaseHTTPRequestHandler):
    server_version = 'IBStorage/1'
    def log_message(self, *_):
        pass  # Never log authorization, paths, messages or snapshot bodies.

    def setup(self):
        super().setup()
        self.connection.settimeout(90)

    def respond(self, code, data, binary=False):
        body = data if binary else packed(data)
        self.send_response(code)
        self.send_header('Content-Type', 'application/octet-stream' if binary else 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(body)

    def authorized(self):
        origin = self.headers.get('Origin')
        if origin and origin != self.server.origin:
            self.respond(403, {'error': 'origin rejected'})
            return False
        if not hmac.compare_digest(self.headers.get('Authorization', '').encode('utf-8'), ('Bearer ' + self.server.token).encode('utf-8')):
            self.respond(401, {'error': 'authorization required'})
            return False
        return True

    def body(self, limit):
        raw = self.headers.get('Content-Length', '')
        if not raw.isdigit() or not 0 < int(raw) <= limit or self.headers.get('Transfer-Encoding'):
            raise ValueError('invalid body length')
        data = self.rfile.read(int(raw))
        if len(data) != int(raw):
            raise ValueError('incomplete body')
        return data

    def do_GET(self):
        if not self.authorized():
            return
        try:
            path = self.path
            if path == '/head':
                return self.respond(200, self.server.store.head())
            if path == '/history':
                return self.respond(200, self.server.store.history())
            if path == '/snapshot' or re.fullmatch(r'/snapshot/[1-9][0-9]*', path):
                snap = self.server.store.snapshot(int(path.rsplit('/', 1)[1]) if path != '/snapshot' else None)
                return self.respond(200 if snap else 404, snap or {'error': 'empty'})
            if re.fullmatch(r'/chunks/[0-9a-f]{64}', path):
                chunk = self.server.store.chunk(path.rsplit('/', 1)[1])
                return self.respond(200, chunk, True) if chunk is not None else self.respond(404, {'error': 'missing chunk'})
            self.respond(404, {'error': 'not found'})
        except (ValueError, json.JSONDecodeError):
            self.respond(400, {'error': 'invalid request'})
        except Exception:
            self.respond(500, {'error': 'storage unavailable'})

    def do_POST(self):
        if not self.authorized():
            return
        try:
            data = json.loads(self.body(MAX_MANIFEST))
            if self.path == '/missing':
                hashes = data.get('hashes') if isinstance(data, dict) else None
                if not isinstance(hashes, list) or len(hashes) > MAX_PARTS or any(not isinstance(h, str) or not HASH.fullmatch(h) for h in hashes):
                    raise ValueError('invalid hashes')
                return self.respond(200, {'missing': self.server.store.missing(hashes)})
            if self.path == '/commit':
                result = self.server.store.commit(data.get('base'), data.get('operation'), data.get('manifest'))
                return self.respond(409 if result.get('conflict') else 200, result)
            self.respond(404, {'error': 'not found'})
        except (ValueError, TypeError, AttributeError, json.JSONDecodeError):
            self.respond(400, {'error': 'invalid request'})
        except Exception:
            self.respond(500, {'error': 'storage unavailable'})

    def do_PUT(self):
        if not self.authorized():
            return
        try:
            if not re.fullmatch(r'/chunks/[0-9a-f]{64}', self.path):
                return self.respond(404, {'error': 'not found'})
            self.server.store.put_chunk(self.path.rsplit('/', 1)[1], self.body(MAX_CHUNK))
            self.respond(200, {'ok': True})
        except ValueError:
            self.respond(400, {'error': 'invalid chunk'})
        except Exception:
            self.respond(500, {'error': 'storage unavailable'})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 16
    def __init__(self, address, store, token, origin):
        self.store, self.token, self.origin = store, token, origin
        super().__init__(address, Handler)


def main():
    os.umask(0o077)
    p = argparse.ArgumentParser()
    p.add_argument('--data', default='/var/lib/ib-storage')
    p.add_argument('--token-file', default='/etc/ib-storage/key')
    p.add_argument('--origin')
    p.add_argument('--port', type=int, default=3012)
    p.add_argument('--backup')
    p.add_argument('--gc', action='store_true')
    args = p.parse_args()
    store = Store(args.data)
    if args.backup:
        store.backup(args.backup)
        return
    if args.gc:
        store.gc()
        return
    token = Path(args.token_file).read_text().strip()
    if len(token) < 32 or not args.origin or not args.origin.startswith('https://'):
        raise SystemExit('Requires HTTPS origin and a token of at least 32 characters')
    Server(('127.0.0.1', args.port), store, token, args.origin.rstrip('/')).serve_forever()


if __name__ == '__main__':
    main()
