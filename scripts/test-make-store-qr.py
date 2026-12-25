"""Check make-store-qr.py on a copy of the pages, with the QR encoder replaced by a stub.

Run: python scripts/test-make-store-qr.py
The stub means the qrcode package is not needed, and also that this does not
prove a phone can read the image. Exit code 1 if a case fails.
"""
import contextlib
import importlib.util
import io
import os
import shutil
import sys
import tempfile
import types
import unittest
import xml.dom.minidom
from unittest import mock

sys.dont_write_bytecode = True  # no __pycache__ beside the scripts
HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('make_store_qr', os.path.join(HERE, 'make-store-qr.py'))
qr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qr)

IOS = 'https://apps.apple.com/app/id2'
ANDROID = 'https://play.google.com/store/apps/details?id=a.b&hl=en'


class MakeStoreQr(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.root)
        os.makedirs(os.path.join(self.root, 'assets', 'js'))
        for path in qr.PAGES + ('assets/js/main.js',):
            shutil.copy(os.path.join(qr.ROOT, path), os.path.join(self.root, path))
        self.encoded = []
        self.set_link('ios', '')
        self.set_link('android', '')

    def edit(self, path, old, new):
        text = qr.read(self.root, path)
        self.assertEqual(text.count(old), 1, old)
        with open(os.path.join(self.root, path), 'w', encoding='utf-8') as fh:
            fh.write(text.replace(old, new))

    def set_link(self, store, url):
        old = "    %s: '%s'" % (store, qr.site_link(self.root, store))
        self.edit('assets/js/main.js', old, "    %s: '%s'" % (store, url))

    def encoder(self, url):
        self.encoded.append(url)
        return [[True, False], [False, True]]

    def run_script(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                code = qr.main(list(argv), root=self.root, encoder=self.encoder)
            except SystemExit as stop:  # argparse, on bad arguments
                code = stop.code
        return code, out.getvalue(), err.getvalue()

    def assert_refused(self, message, *argv):
        code, out, err = self.run_script(*argv)
        self.assertNotEqual(code, 0)
        self.assertIn(message, err)
        self.assertEqual(out, '')
        self.assertFalse(os.path.exists(os.path.join(self.root, 'assets', 'img')), 'something was written')

    def test_writes_the_file_the_pages_name(self):
        for store, url in (('ios', IOS), ('android', ANDROID)):
            self.set_link(store, url)
            code, out, err = self.run_script(store, url)
            self.assertEqual((code, err), (0, ''))
            self.assertIn('assets/img/qr-%s.svg' % store, out)
            svg = qr.read(self.root, 'assets/img/qr-%s.svg' % store)
            self.assertIn('<!-- encodes: %s -->' % url, svg)  # what test-downloads.js looks for
            self.assertIn('viewBox="0 0 2 2"', svg)
            self.assertIn('d="M0 0h1v1h-1zM1 1h1v1h-1z"', svg)
            xml.dom.minidom.parseString(svg)
        self.assertEqual(self.encoded, [IOS, ANDROID])

    def test_refuses_an_empty_link_and_names_it(self):
        self.assert_refused('STORE_LINKS.ios is empty', 'ios', IOS)
        self.assert_refused('STORE_LINKS.android is empty', 'android', ANDROID)
        self.set_link('ios', IOS)
        self.assert_refused('the ios link is missing', 'ios', '')
        self.assertEqual(self.encoded, [])

    def test_refuses_a_url_that_is_not_the_link_on_the_site(self):
        self.set_link('ios', IOS)
        self.assert_refused('not the ios link', 'ios', IOS + '3')

    def test_refuses_a_link_that_cannot_go_in_the_image(self):
        for url in ('http://apps.apple.com/app/id2', 'https://a.example/x--y', 'https://a.example/x y'):
            self.set_link('ios', url)
            self.assert_refused('must be an https url', 'ios', url)

    def test_refuses_pages_that_disagree(self):
        self.set_link('ios', IOS)
        self.edit('pricing.html', 'assets/img/qr-ios.svg', 'assets/img/other.svg')
        self.assert_refused('different ios images', 'ios', IOS)

    def test_refuses_bad_arguments(self):
        self.assert_refused('invalid choice', 'windows', IOS)
        self.assert_refused('required', 'ios')
        self.assert_refused('required')

    def test_encode_uses_the_package_with_a_margin(self):
        code = mock.Mock()
        code.get_matrix.return_value = [[True]]
        package = types.SimpleNamespace(QRCode=mock.Mock(return_value=code))
        with mock.patch.dict(sys.modules, {'qrcode': package}):
            self.assertEqual(qr.encode(IOS), [[True]])
        package.QRCode.assert_called_once_with(border=4)
        code.add_data.assert_called_once_with(IOS)

    def test_says_when_the_package_is_missing(self):
        self.set_link('ios', IOS)
        self.encoder = qr.encode
        with mock.patch.dict(sys.modules, {'qrcode': None}):
            self.assert_refused('pip install qrcode', 'ios', IOS)


if __name__ == '__main__':
    unittest.main()
