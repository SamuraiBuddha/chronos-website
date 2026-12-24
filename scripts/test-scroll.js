// Loads assets/js/main.js under node with a stubbed DOM and checks the scroll
// handler that marks the active nav link. Run: node scripts/test-scroll.js
// Exit code is non-zero if any case fails.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'main.js'), 'utf8');

function load() {
    const reads = { offsetTop: 0, clientHeight: 0 };
    const sections = [['how-it-works', 600], ['features', 1400], ['download', 2600]].map(([id, top]) => ({
        getAttribute: (k) => (k === 'id' ? id : null),
        get offsetTop() { reads.offsetTop++; return top; },
        get clientHeight() { reads.clientHeight++; return 500; },
    }));
    const links = ['how-it-works', 'features'].map((id) => {
        const classes = new Set();
        return {
            id,
            classes,
            classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
            getAttribute: (k) => (k === 'href' ? '#' + id : null),
        };
    });
    const scrollListeners = [];
    const frames = [];
    const window = {
        pageYOffset: 0,
        addEventListener: (ev, fn, opts) => { if (ev === 'scroll') scrollListeners.push({ fn, opts }); },
        requestAnimationFrame: (fn) => frames.push(fn),
        scrollTo() {},
    };
    const ctx = {
        window,
        document: {
            querySelectorAll: (sel) => (sel === 'section[id]' ? sections
                : sel === '.nav-menu a[href^="#"]' ? links : []),
            querySelector: () => null,
            getElementById: () => null,
            createElement: (tag) => ({ tag }),
        },
        localStorage: { getItem: () => null, setItem() {} },
        fetch: () => new Promise(() => {}),
        console: { warn() {}, info() {}, log() {}, error() {}, debug() {} },
        location: { pathname: '/' },
        setTimeout,
    };
    vm.createContext(ctx);
    vm.runInContext(SRC, ctx, { filename: 'main.js' });
    const scroll = () => scrollListeners.forEach((l) => l.fn());
    const paint = () => frames.splice(0).forEach((fn) => fn());
    return {
        reads, frames, scrollListeners, scroll, paint,
        // Scroll to y, let the frame run, and return the ids of the active links.
        activeAt(y) {
            window.pageYOffset = y;
            scroll();
            paint();
            return links.filter((l) => l.classes.has('active')).map((l) => l.id).join();
        },
    };
}

function assert(cond, msg) { if (!cond) throw new Error(msg); }

const cases = [
    ['active link follows the scroll position', (p) => {
        // A section becomes current 200 px before its top.
        [[0, ''], [399, ''], [400, 'how-it-works'], [1199, 'how-it-works'], [1200, 'features'],
            [2400, ''], [1300, 'features'], [0, '']].forEach(([y, want]) => {
            const got = p.activeAt(y);
            assert(got === want, 'at ' + y + ' px expected "' + want + '", got "' + got + '"');
        });
    }],
    ['many scroll events in one frame measure layout once', (p) => {
        for (let i = 0; i < 10; i++) p.scroll();
        assert(p.reads.offsetTop === 0, 'layout was read inside the scroll event');
        assert(p.frames.length === 1, 'expected 1 frame request, got ' + p.frames.length);
        p.paint();
        assert(p.reads.offsetTop === 3, 'expected 3 offsetTop reads, got ' + p.reads.offsetTop);
        p.scroll();
        assert(p.frames.length === 1, 'the next scroll must request a new frame');
    }],
    ['the scroll listener is passive', (p) => {
        assert(p.scrollListeners.length === 1, 'expected 1 scroll listener, got ' + p.scrollListeners.length);
        const opts = p.scrollListeners[0].opts;
        assert(opts && opts.passive === true, 'listener options: ' + JSON.stringify(opts));
    }],
    ['section height is not measured', (p) => {
        p.activeAt(1300);
        assert(p.reads.offsetTop > 0, 'the handler did not run');
        assert(p.reads.clientHeight === 0, 'clientHeight was read ' + p.reads.clientHeight + ' times');
    }],
];

let failed = 0;
cases.forEach(([name, check]) => {
    let detail = '';
    try {
        check(load());
    } catch (e) {
        failed++;
        detail = ' -- ' + e.message;
    }
    console.log((detail ? '[FAIL] ' : '[PASS] ') + name + detail);
});
console.log(failed ? '\n' + failed + ' of ' + cases.length + ' FAILED' : '\nall ' + cases.length + ' passed');
process.exit(failed ? 1 : 0);
