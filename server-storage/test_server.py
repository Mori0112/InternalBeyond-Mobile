import concurrent.futures
import hashlib
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from server import Server, Store
from install import add_nginx_location


class StorageTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(self.tmp.name)
        self.chunk = b'{"ib_demo":"hello"}'
        self.digest = hashlib.sha256(self.chunk).hexdigest()
        self.manifest = {'format': 1, 'databases': [], 'parts': [{'id': 'local', 'chunks': [self.digest], 'bytes': len(self.chunk)}]}

    def tearDown(self):
        self.tmp.cleanup()

    def put(self, operation='operation-for-test-0001', base=0):
        return self.store.commit(base, operation, self.manifest)

    def test_durable_idempotent_and_conflict(self):
        self.store.put_chunk(self.digest, self.chunk)
        self.assertEqual(self.put()['revision'], 1)
        self.assertTrue(self.put()['duplicate'])  # Lost HTTP ack, same intent.
        self.assertTrue(self.put('another-operation-0002')['conflict'])
        reopened = Store(self.tmp.name)
        self.assertEqual(reopened.head()['revision'], 1)
        self.assertEqual(reopened.chunk(self.digest), self.chunk)

    def test_missing_and_corrupt_chunks_cannot_commit(self):
        with self.assertRaises(ValueError):
            self.put()
        with self.assertRaises(ValueError):
            self.store.put_chunk(self.digest, b'bad')
        self.assertEqual(self.store.head()['revision'], 0)

    def test_concurrent_devices_cannot_overwrite(self):
        self.store.put_chunk(self.digest, self.chunk)
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda i: self.put('concurrent-operation-' + str(i)), [1, 2]))
        self.assertEqual(sum(bool(r.get('conflict')) for r in results), 1)
        self.assertEqual(self.store.head()['revision'], 1)

    def test_coverage_required_and_history(self):
        self.store.put_chunk(self.digest, self.chunk)
        broken = json.loads(json.dumps(self.manifest))
        broken['databases'] = [{'name': 'InternalBeyondDB', 'version': 1, 'stores': [{'name': 'chatMessages', 'keyPath': 'id', 'autoIncrement': False, 'indexes': []}]}]
        with self.assertRaises(ValueError):
            self.store.commit(0, 'coverage-operation-001', broken)
        for i in range(25):
            self.put('history-operation-' + str(i), i)
        self.assertEqual(len(self.store.history()), 10)
        self.assertEqual(self.store.snapshot(16)['revision'], 16)
        self.assertIsNone(self.store.snapshot(1))

    def test_consistent_backup_and_gc(self):
        self.store.put_chunk(self.digest, self.chunk)
        self.put()
        dest = Path(self.tmp.name) / 'backups' / 'test.sqlite3'
        self.store.backup(dest)
        import sqlite3
        with sqlite3.connect(dest) as db:
            self.assertEqual(db.execute('PRAGMA integrity_check').fetchone()[0], 'ok')
            self.assertEqual(db.execute('SELECT count(*) FROM snapshots').fetchone()[0], 1)
        self.store.gc()
        self.assertEqual(self.store.chunk(self.digest), self.chunk)

    def test_nginx_insertion_is_targeted_idempotent(self):
        config = 'server {\n    listen 127.0.0.1:18080;\n    location /chat/ { alias /var/www/companion-web/; }\n    location /relay/ { proxy_pass http://127.0.0.1:3011/; }\n}\n'
        added = add_nginx_location(config)
        self.assertIn('include /etc/nginx/snippets/ib-storage-location.conf;', added)
        self.assertEqual(add_nginx_location(added), added)
        self.assertEqual(added.replace('    include /etc/nginx/snippets/ib-storage-location.conf;\n', ''), config)
        for bad in ['', config + config]:
            with self.assertRaises(ValueError):
                add_nginx_location(bad)

    def test_daily_backups_retain_latest_ten(self):
        from unittest.mock import patch
        import backup
        root = Path(self.tmp.name) / 'backups'
        root.mkdir()
        for i in range(14):
            (root / ('20000101-%06d.sqlite3' % i)).write_bytes(b'old-backup')
        with patch('sys.argv', ['backup.py', '--data', self.tmp.name]):
            backup.main()
        kept = sorted(root.glob('*.sqlite3'))
        self.assertEqual(len(kept), 10)
        self.assertEqual(kept[0].name, '20000101-000005.sqlite3')
        self.assertNotEqual(kept[-1].read_bytes(), b'old-backup')

    def test_http_auth_origin_and_commit(self):
        key = 'test-only-not-a-real-key-' * 3
        server = Server(('127.0.0.1', 0), self.store, key, 'https://ib.test')
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        url = 'http://127.0.0.1:' + str(server.server_port)
        try:
            for headers, code in [({}, 401), ({'Authorization': 'Bearer ' + key, 'Origin': 'https://evil.test'}, 403)]:
                with self.assertRaises(urllib.error.HTTPError) as error:
                    urllib.request.urlopen(urllib.request.Request(url + '/head', headers=headers))
                self.assertEqual(error.exception.code, code)
            req = urllib.request.Request(url + '/chunks/' + self.digest, method='PUT', data=self.chunk, headers={'Authorization': 'Bearer ' + key})
            with urllib.request.urlopen(req) as r:
                self.assertEqual(r.headers['Cache-Control'], 'no-store')
            data = json.dumps({'base': 0, 'operation': 'http-operation-test-001', 'manifest': self.manifest}).encode()
            req = urllib.request.Request(url + '/commit', method='POST', data=data, headers={'Authorization': 'Bearer ' + key})
            with urllib.request.urlopen(req) as r:
                self.assertEqual(json.load(r)['revision'], 1)
        finally:
            server.shutdown()
            server.server_close()
            thread.join()


if __name__ == '__main__':
    unittest.main()

