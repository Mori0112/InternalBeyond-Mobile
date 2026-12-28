import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('deploy_cleanup', Path(__file__).with_name('deploy-cleanup.py'))
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)
REQUIRED = '\n'.join(f'<div id="{x}"></div>' for x in ('pf-feed', 'pfc-send', 'page-memory', 'page-api', 'ib-relay-start', 'btn-export'))
BASE = ('<head>\n' + deploy.CANONICAL + '\n</head>\n' + REQUIRED + '\n<div id="page-map">old map</div>\n').encode()
NEW = BASE.replace(b'<div id="page-map">old map</div>', b'<!-- map retired -->')


class DeployTests(unittest.TestCase):
    def test_preserves_independent_edits_and_versions_storage(self):
        current = BASE.replace(b'<head>', b'<head>\n<!-- CC local customization -->').replace(b'src="server-sync.js"', b'src="server-sync.js?v=old"')
        result = deploy.merge(current, BASE, NEW)
        self.assertIn(b'CC local customization', result)
        self.assertIn(b'v=cleanup-', result)
        self.assertNotIn(b'id="page-map"', result)

    def test_conflicting_edits_abort(self):
        with self.assertRaisesRegex(ValueError, 'conflicts'):
            deploy.merge(BASE.replace(b'old map', b'CC changed map'), BASE, NEW)

    def test_missing_features_abort(self):
        with self.assertRaisesRegex(ValueError, 'Required feature'):
            deploy.merge(BASE, BASE, NEW.replace(b'id="pf-feed"', b'id="lost"'))

    def test_main_keeps_rollback_and_other_files(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            web = root / 'web'
            web.mkdir()
            (web / 'index.html').write_bytes(BASE)
            (web / 'server-sync.js').write_bytes(b'existing backup script')
            (root / 'base.html').write_bytes(BASE)
            (root / 'new.html').write_bytes(NEW)
            args = ['deploy-cleanup.py', '--base', str(root / 'base.html'), '--incoming', str(root / 'new.html'), '--web-root', str(web), '--backup-root', str(root / 'rollback')]
            with patch.object(deploy, 'BASE_BLOB', deploy.blob(BASE)), patch.object(deploy, 'CLEANUP_BLOB', deploy.blob(NEW)), patch('sys.argv', args):
                deploy.main()
            self.assertEqual((web / 'server-sync.js').read_bytes(), b'existing backup script')
            self.assertEqual(next((root / 'rollback').glob('*.html')).read_bytes(), BASE)
            self.assertNotIn(b'id="page-map"', (web / 'index.html').read_bytes())


if __name__ == '__main__':
    unittest.main()
