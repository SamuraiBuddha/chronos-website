// Loads assets/js/main.js under node with a stubbed DOM + fetch and checks how the
// download buttons come out. Run: node scripts/test-downloads.js
// Exit code is non-zero if any case fails.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'main.js'), 'utf8');
const RELEASES_PAGE = 'https://github.com/SamuraiBuddha/chronos-releases/releases/latest';
const MS_STORE = 'https://apps.microsoft.com/detail/9PK7F07904NP';
const ROOT = path.join(__dirname, '..');

// main.js with one store link set, for the cases that a link not yet live would take.
function withStoreLink(store, url) {
    const entry = new RegExp('^    ' + store + ": '[^']*',", 'm');
    if (!entry.test(SRC)) throw new Error('STORE_LINKS.' + store + ' entry not found in main.js');
    return SRC.replace(entry, '    ' + store + ": '" + url + "',");
}

// The "Chronos on your phone" block: two links, both hidden, no images yet.
function makeMobileBlock() {
    const blockAttrs = { hidden: '' };
    const links = ['ios', 'android'].map((store) => {
        const attrs = { hidden: '', 'data-store': store, 'data-qr': 'assets/img/qr-' + store + '.svg' };
        const children = [];
        return {
            attrs, children,
            getAttribute: (k) => (k in attrs ? attrs[k] : null),
            setAttribute: (k, v) => { attrs[k] = String(v); },
            removeAttribute: (k) => { delete attrs[k]; },
            hasAttribute: (k) => k in attrs,
            insertBefore: (el) => children.unshift(el),
            get firstChild() { return children[0] || null; },
            set href(v) { attrs.href = v; },
            get href() { return attrs.href; },
        };
    });
    return {
        links,
        hasAttribute: (k) => k in blockAttrs,
        removeAttribute: (k) => { delete blockAttrs[k]; },
        querySelectorAll: (sel) => (sel === '.mobile-store' ? links : []),
    };
}

function makeButton(platform) {
    const attrs = { href: RELEASES_PAGE, 'data-platform': platform };
    const classes = new Set(['btn-download-platform']);
    const listeners = [];
    const btn = {
        textContent: 'Download for ' + platform,
        classList: {
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
            toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
            contains: (c) => classes.has(c),
        },
        getAttribute: (k) => (k in attrs ? attrs[k] : null),
        setAttribute: (k, v) => { attrs[k] = String(v); },
        removeAttribute: (k) => { delete attrs[k]; },
        hasAttribute: (k) => k in attrs,
        addEventListener: (ev, fn) => listeners.push([ev, fn]),
        click() {
            let prevented = false;
            listeners.filter((l) => l[0] === 'click').forEach((l) => l[1]({ preventDefault() { prevented = true; } }));
            return prevented;
        },
    };
    Object.defineProperty(btn, 'href', {
        get: () => (attrs.href === undefined ? '' : attrs.href),
        set: (v) => { attrs.href = v; },
    });
    return btn;
}

async function runCase(name, fetchImpl, check, src = SRC) {
    const buttons = ['windows', 'macos', 'linux'].map(makeButton);
    const mobile = makeMobileBlock();
    const warnings = [];
    const store = {};
    // The hidden "Intel Mac?" paragraph and the link inside it.
    const intelAttrs = { hidden: '' };
    const intelLink = { href: '#' };
    const intel = {
        link: intelLink,
        hasAttribute: (k) => k in intelAttrs,
        removeAttribute: (k) => { delete intelAttrs[k]; },
        querySelector: (sel) => (sel === 'a' ? intelLink : null),
    };
    const infos = [];
    const document = {
        querySelectorAll: (sel) => (sel === '.btn-download-platform' ? buttons
            : sel === '.download-intel-mac' ? [intel]
            : sel === '.mobile-stores' ? [mobile] : []),
        querySelector: () => null,
        getElementById: () => null,
        createElement: (tag) => ({ tag }),
    };
    const ctx = {
        document,
        window: { addEventListener() {}, scrollTo() {}, pageYOffset: 0 },
        localStorage: {
            getItem: (k) => (k in store ? store[k] : null),
            setItem: (k, v) => { store[k] = String(v); },
        },
        fetch: fetchImpl,
        console: {
            warn: (m) => warnings.push(String(m)),
            info: (m) => infos.push(String(m)),
            log() {}, error() {}, debug() {},
        },
        location: { pathname: '/' },
        Date, JSON, Promise, Object, Array, Error, String, setTimeout,
    };
    vm.createContext(ctx);
    vm.runInContext(src, ctx, { filename: 'main.js' });
    // Let the fetch chain and the wiring .then settle.
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    let ok = false;
    let detail = '';
    try {
        check({ win: buttons[0], mac: buttons[1], lin: buttons[2], intel, mobile, warnings, infos, store, links: ctx.STORE_LINKS });
        ok = true;
    } catch (e) {
        detail = e.message;
    }
    console.log((ok ? '[PASS] ' : '[FAIL] ') + name + (detail ? ' -- ' + detail : ''));
    return ok;
}

function assert(cond, msg) { if (!cond) throw new Error(msg); }

function releaseResponse(names) {
    return () => Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({
            tag_name: 'vTEST',
            assets: names.map((n) => ({ name: n, browser_download_url: 'https://dl.example/' + n })),
        }),
    });
}

const WIN = 'Chronos-1.2.0.msi';
const MAC = 'Chronos-1.2.0-arm64.dmg';
const MACMAP = 'Chronos-1.2.0-arm64.dmg.blockmap';
const MACX64 = 'Chronos-1.2.0-x64.dmg';
const MACX64MAP = 'Chronos-1.2.0-x64.dmg.blockmap';
const WINEXE = 'Chronos-1.2.0-x64.exe';
const LIN = 'Chronos-1.2.0.AppImage';

(async () => {
    const results = [];

    results.push(await runCase('all three assets present', releaseResponse([WIN, MAC, MACMAP, LIN]), (t) => {
        assert(t.win.href === MS_STORE, 'windows must go to the Microsoft Store: ' + t.win.href);
        assert(t.mac.href === 'https://dl.example/' + MAC, 'macos href ' + t.mac.href);
        assert(t.lin.href === 'https://dl.example/' + LIN, 'linux href ' + t.lin.href);
        assert(t.mac.getAttribute('aria-disabled') === null, 'macos must not be disabled');
        assert(t.mac.textContent === 'Download for macos', 'macos text changed: ' + t.mac.textContent);
        assert(t.warnings.length === 0, 'unexpected warnings: ' + t.warnings.join(' | '));
        assert(t.intel.hasAttribute('hidden'), 'Intel link must stay hidden when the release has no Intel .dmg');
        assert(t.intel.link.href === '#', 'Intel link href must be untouched: ' + t.intel.link.href);
    }));

    results.push(await runCase('analytics off says so when no website id is set', releaseResponse([WIN, MAC, MACMAP, LIN]), (t) => {
        assert(t.infos.some((m) => /\[analytics\] off/.test(m)), 'expected the analytics-off line, got: ' + t.infos.join(' | '));
    }));

    results.push(await runCase('Intel .dmg present: link revealed, main macOS button stays Apple Silicon',
        releaseResponse([WIN, WINEXE, MACX64, MACX64MAP, MAC, MACMAP, LIN]), (t) => {
            assert(t.mac.href === 'https://dl.example/' + MAC, 'macos href ' + t.mac.href);
            assert(t.win.href === MS_STORE, 'windows must go to the Microsoft Store: ' + t.win.href);
            assert(!t.intel.hasAttribute('hidden'), 'Intel link must be revealed');
            assert(t.intel.link.href === 'https://dl.example/' + MACX64, 'Intel href ' + t.intel.link.href);
            assert(t.warnings.length === 0, 'unexpected warnings: ' + t.warnings.join(' | '));
        }));

    results.push(await runCase('Intel .dmg only (no Apple Silicon): macOS button disabled, Intel link still offered',
        releaseResponse([WIN, MACX64, LIN]), (t) => {
            assert(t.mac.getAttribute('aria-disabled') === 'true', 'macos must be disabled, never pointed at the Intel file');
            assert(t.intel.link.href === 'https://dl.example/' + MACX64, 'Intel href ' + t.intel.link.href);
        }));

    results.push(await runCase('API 403: Intel link stays hidden', () => Promise.resolve({
        ok: false, status: 403, json: () => Promise.resolve({ message: 'rate limit exceeded' }),
    }), (t) => {
        assert(t.intel.hasAttribute('hidden'), 'a failed lookup must not reveal the Intel link');
    }));

    results.push(await runCase('macOS asset missing (v1.2.0 situation)', releaseResponse([WIN, LIN]), (t) => {
        assert(t.win.href === MS_STORE, 'windows must go to the Microsoft Store: ' + t.win.href);
        assert(t.lin.href === 'https://dl.example/' + LIN, 'linux must still point at its file: ' + t.lin.href);
        assert(!t.mac.hasAttribute('href'), 'macos must have no href (no navigation)');
        assert(t.mac.getAttribute('aria-disabled') === 'true', 'macos must be aria-disabled');
        assert(t.mac.classList.contains('btn-unavailable'), 'macos must carry btn-unavailable');
        assert(/coming back soon/.test(t.mac.textContent), 'macos text: ' + t.mac.textContent);
        assert(t.mac.click() === true, 'macos click must be preventDefault-ed');
        assert(t.win.getAttribute('aria-disabled') === null && t.lin.getAttribute('aria-disabled') === null,
            'windows/linux must not be disabled');
        assert(t.warnings.some((w) => /no macos asset/.test(w)), 'expected a loud warning');
    }));

    results.push(await runCase('API 403 (rate limited)', () => Promise.resolve({
        ok: false, status: 403, json: () => Promise.resolve({ message: 'rate limit exceeded' }),
    }), (t) => {
        assert(t.win.href === MS_STORE, 'windows must go to the Microsoft Store: ' + t.win.href);
        [t.mac, t.lin].forEach((b) => {
            assert(b.href === RELEASES_PAGE, 'button must fall back to releases page: ' + b.href);
            assert(b.getAttribute('aria-disabled') === null, 'a failed lookup must not disable ' + b.getAttribute('data-platform'));
        });
        assert(t.warnings.some((w) => /HTTP 403/.test(w)), 'warning must carry the real status: ' + t.warnings.join(' | '));
        assert(!t.warnings.some((w) => /has no asset for/.test(w)), 'must not misreport as missing assets');
    }));

    results.push(await runCase('release with zero matching assets (still uploading)', releaseResponse([]), (t) => {
        assert(t.win.href === MS_STORE, 'windows must go to the Microsoft Store: ' + t.win.href);
        [t.mac, t.lin].forEach((b) => {
            assert(b.getAttribute('aria-disabled') === null, 'must not disable ' + b.getAttribute('data-platform'));
            assert(b.href === RELEASES_PAGE, 'must open releases page');
        });
    }));

    results.push(await runCase('macOS missing result is cached and replays disabled', releaseResponse([WIN, LIN]), (t) => {
        const cache = JSON.parse(t.store.chronos_downloads_cache_v2);
        assert(Array.isArray(cache.missing) && cache.missing.join() === 'macos', 'cache missing=' + JSON.stringify(cache.missing));
    }));

    results.push(await runCase('Windows store button: text, no Windows warning even with no Windows asset',
        releaseResponse([MAC, MACMAP, LIN]), (t) => {
            assert(t.win.textContent === 'Get it from the Microsoft Store', 'windows text: ' + t.win.textContent);
            assert(t.win.getAttribute('aria-disabled') === null, 'the store button must never be disabled');
            assert(!t.warnings.some((w) => /no windows asset/.test(w)), 'no Windows-asset warning: ' + t.warnings.join(' | '));
        }));

    results.push(await runCase('phone codes stay hidden while their links are empty',
        releaseResponse([WIN, MAC, MACMAP, LIN]), (t) => {
            assert(t.mobile.hasAttribute('hidden'), 'the phone block must stay hidden');
            t.mobile.links.forEach((l) => {
                assert(l.hasAttribute('hidden'), l.getAttribute('data-store') + ' must stay hidden');
                assert(l.children.length === 0, l.getAttribute('data-store') + ' must have no QR image');
            });
        }));

    results.push(await runCase('Mac App Store link set: macOS goes to the store, no Intel link',
        releaseResponse([WIN, MACX64, MACX64MAP, MAC, MACMAP, LIN]), (t) => {
            assert(t.mac.href === 'https://apps.apple.com/app/id1', 'macos href ' + t.mac.href);
            assert(t.mac.textContent === 'Get it on the Mac App Store', 'macos text ' + t.mac.textContent);
            assert(t.intel.hasAttribute('hidden'), 'Intel link must stay hidden: the Mac App Store serves Intel Macs');
            assert(t.lin.href === 'https://dl.example/' + LIN, 'linux stays a download: ' + t.lin.href);
        }, withStoreLink('macos', 'https://apps.apple.com/app/id1')));

    results.push(await runCase('iPhone link set: its code appears, Android stays hidden',
        releaseResponse([WIN, MAC, MACMAP, LIN]), (t) => {
            const [ios, android] = t.mobile.links;
            assert(!t.mobile.hasAttribute('hidden'), 'the phone block must be shown');
            assert(!ios.hasAttribute('hidden') && ios.href === 'https://apps.apple.com/app/id2', 'ios link ' + ios.href);
            assert(ios.children[0] && ios.children[0].src === 'assets/img/qr-ios.svg', 'ios QR image missing');
            assert(android.hasAttribute('hidden') && android.children.length === 0, 'android must stay hidden');
        }, withStoreLink('ios', 'https://apps.apple.com/app/id2')));

    // A live phone link needs a QR code that encodes exactly that link. The generator
    // writes the encoded URL into the SVG as a comment; a stale code fails here.
    results.push(await runCase('every live phone link has a QR code for that exact link',
        releaseResponse([WIN, MAC, MACMAP, LIN]), (t) => {
            ['ios', 'android'].forEach((store) => {
                const url = t.links[store];
                if (!url) return;
                const file = path.join(ROOT, 'assets', 'img', 'qr-' + store + '.svg');
                assert(fs.existsSync(file), store + ' link is set but ' + file + ' does not exist');
                const svg = fs.readFileSync(file, 'utf8');
                assert(svg.includes('<!-- encodes: ' + url + ' -->'), store + ' QR code does not encode ' + url);
            });
        }));

    const failed = results.filter((r) => !r).length;
    console.log(failed ? '\n' + failed + ' of ' + results.length + ' FAILED' : '\nall ' + results.length + ' passed');
    process.exit(failed ? 1 : 0);
})();
