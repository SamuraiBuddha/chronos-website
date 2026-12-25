"""Make the QR image for a phone store link.

Usage, from anywhere: python scripts/make-store-qr.py <ios|android> <url>
Needs the qrcode package: pip install qrcode

Set the link in STORE_LINKS in assets/js/main.js first. The script writes the
image to the path the pages name in data-qr, and only when <url> is exactly the
link in main.js. An empty link has no store page yet, so it gets no image.
Exit code 1, and nothing written, if anything is wrong.
"""
import argparse
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGES = ('index.html', 'pricing.html')
STORES = ('ios', 'android')


class QrError(Exception):
    """A reason not to write the image."""


def read(root, path):
    with open(os.path.join(root, path), encoding='utf-8') as fh:
        return fh.read()


def site_link(root, store):
    """The link main.js has for this store."""
    found = re.findall(r"^    %s: '([^']*)'" % store, read(root, 'assets/js/main.js'), re.M)
    if len(found) != 1:
        raise QrError('found %d STORE_LINKS.%s entries in assets/js/main.js, expected 1' % (len(found), store))
    return found[0]


def image_path(root, store):
    """The image path the pages use for this store. All pages must agree."""
    paths = set()
    for page in PAGES:
        found = re.findall(r'data-store="%s" data-qr="([^"]+)"' % store, read(root, page))
        if not found:
            raise QrError('%s has no data-qr for %s' % (page, store))
        paths.update(found)
    if len(paths) != 1:
        raise QrError('the pages name different %s images: %s' % (store, sorted(paths)))
    return paths.pop()


def check_url(root, store, url):
    link = site_link(root, store)
    if not link:
        raise QrError('the %s link is missing: STORE_LINKS.%s is empty in assets/js/main.js' % (store, store))
    if not url:
        raise QrError('the %s link is missing: the url given is empty' % store)
    if url != link:
        raise QrError('the url given is not the %s link in assets/js/main.js: %s' % (store, link))
    # The url goes into an SVG comment, where "--" is not allowed.
    if not re.fullmatch(r'https://[!-~]+', url) or '--' in url:
        raise QrError('the %s link must be an https url in plain ASCII, without "--": %s' % (store, ascii(url)))


def encode(url):
    """The code as rows of True (dark) and False, with the 4-module margin a scanner needs."""
    try:
        import qrcode
    except ImportError as err:
        raise QrError('the qrcode package is not installed (pip install qrcode): %s' % err) from err
    code = qrcode.QRCode(border=4)
    code.add_data(url)
    code.make(fit=True)
    return code.get_matrix()


def to_svg(url, matrix):
    size = len(matrix)
    dark = ''.join('M%d %dh1v1h-1z' % (x, y)
                   for y, row in enumerate(matrix) for x, on in enumerate(row) if on)
    # test-downloads.js looks for the "encodes" comment.
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" shape-rendering="crispEdges">\n'
            '<!-- encodes: %s -->\n'
            '<rect width="%d" height="%d" fill="#fff"/>\n'
            '<path d="%s"/>\n'
            '</svg>\n') % (size, size, url, size, size, dark)


def main(argv=None, root=ROOT, encoder=encode):
    parser = argparse.ArgumentParser(description='Make the QR image for a phone store link.')
    parser.add_argument('store', choices=STORES)
    parser.add_argument('url', help='the same link as in STORE_LINKS in assets/js/main.js')
    args = parser.parse_args(argv)
    try:
        check_url(root, args.store, args.url)
        path = image_path(root, args.store)
        svg = to_svg(args.url, encoder(args.url))
    except QrError as err:
        print('no image written: %s' % err, file=sys.stderr)
        return 1
    target = os.path.join(root, path)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, 'w', encoding='ascii', newline='\n') as fh:
        fh.write(svg)
    print('wrote %s for %s' % (path, args.url))
    return 0


if __name__ == '__main__':
    sys.exit(main())
