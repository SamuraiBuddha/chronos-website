// Smooth scrolling for navigation links
document.querySelectorAll('a[href^="#"]').forEach(anchor => {
    anchor.addEventListener('click', function (e) {
        e.preventDefault();
        const href = this.getAttribute('href');
        if (href === '#') {
            // A bare "#" (the logo) is not a valid selector -- querySelector('#') throws.
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }
        const target = document.querySelector(href);
        if (target) {
            target.scrollIntoView({
                behavior: 'smooth',
                block: 'start'
            });
        }
    });
});

// Fetch latest release download URLs from chronos-releases
// Uses localStorage cache (1hr TTL) to avoid GitHub API rate limits
// v2: the cache now stores { urls, missing } (v1 stored urls only, which cannot say
// which platforms had no asset, so old entries are ignored by the key change).
var CACHE_KEY = 'chronos_downloads_cache_v2';
var CACHE_TTL = 3600000; // 1 hour

function getCachedDownloads() {
    try {
        var raw = localStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        var cached = JSON.parse(raw);
        if (Date.now() - cached.ts > CACHE_TTL) return null;
        if (!cached.urls || !Array.isArray(cached.missing)) return null;
        return { urls: cached.urls, missing: cached.missing };
    } catch (e) {
        console.warn('[downloads] could not read the download cache (ignoring it): ' + e);
        return null;
    }
}

function setCachedDownloads(urls, missing) {
    try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), urls: urls, missing: missing }));
    } catch (e) {
        console.warn('[downloads] could not write the download cache: ' + e);
    }
}

// DO NOT put a versioned filename here. GitHub's /releases/latest/download/<name>
// route only resolves when that EXACT filename exists in the newest release, so a
// pinned name 404s the moment the next version ships. These were pinned to 1.0.14
// and had been dead since v1.0.15 (2026-07-01) -- silently, because the happy path
// below rewrites the hrefs from the API and nobody exercises the fallback.
//
// The releases page always resolves regardless of version, so it cannot rot. It is
// one extra click, which is the correct trade for a link that is only reached when
// the API call fails (unauthenticated rate limit, offline, or JS blocked).
var RELEASES_PAGE = 'https://github.com/SamuraiBuddha/chronos-releases/releases/latest';

var FALLBACK_DOWNLOADS = {
    windows: RELEASES_PAGE,
    macos: RELEASES_PAGE,
    linux: RELEASES_PAGE
};

// Resolves to { urls: {windows, macos, linux}, missing: [platform, ...] }.
// `missing` lists platforms the latest release really has no asset for. It is EMPTY
// when the lookup itself failed (rate limit, offline): then we do not know, so no
// button is declared unavailable -- every one just opens the releases page.
var latestDownloads = null;
var latestDownloadsPromise = (function () {
    var cached = getCachedDownloads();
    if (cached) {
        latestDownloads = cached.urls;
        return Promise.resolve(cached);
    }
    return fetch('https://api.github.com/repos/SamuraiBuddha/chronos-releases/releases/latest')
        .then(function (res) {
            if (!res.ok) {
                // e.g. 403 rate limit. Without this the JSON error body parses fine and
                // is misreported as "release has no asset for every platform".
                throw new Error('GitHub API responded HTTP ' + res.status);
            }
            return res.json();
        })
        .then(function (release) {
            var assets = release.assets || [];
            var urls = { windows: null, macos: null, linux: null };
            // The Intel Mac installer is an EXTRA, not a platform: the main macOS
            // button stays Apple Silicon (browsers cannot tell the two apart --
            // Safari reports "Intel" on both), and a small link beside it offers
            // this file. It is kept out of `urls` until after the missing-platform
            // pass so a release without it never disables or redirects anything.
            var macosIntel = null;
            assets.forEach(function (asset) {
                var name = asset.name;
                if (name.match(/\.msi$/)) {
                    urls.windows = asset.browser_download_url;
                } else if (name.match(/arm64\.dmg$/) && !name.match(/blockmap$/)) {
                    urls.macos = asset.browser_download_url;
                } else if (name.match(/x64\.dmg$/)) {
                    macosIntel = asset.browser_download_url;
                } else if (name.match(/\.AppImage$/)) {
                    urls.linux = asset.browser_download_url;
                }
            });
            // Per platform, never all-or-nothing. v1.2.0 shipped without a macOS
            // build, and the old "windows && macos && linux" check sent EVERY button
            // (Windows and Linux too) to the releases page instead of the file.
            // A platform missing from the release falls back alone, loudly.
            var missing = [];
            Object.keys(urls).forEach(function (platform) {
                if (!urls[platform]) {
                    missing.push(platform);
                    urls[platform] = RELEASES_PAGE;
                }
            });
            if (missing.length) {
                console.warn('[downloads] release ' + release.tag_name + ' has no asset for: ' +
                    missing.join(', ') + ' -- those buttons open the releases page');
            }
            // All three missing means the release exists but has no usable assets
            // (still uploading, or the asset naming changed). That is not a
            // per-platform outage, so do not declare any platform unavailable.
            if (macosIntel) {
                urls.macosIntel = macosIntel;
            }
            if (missing.length === 3) {
                console.warn('[downloads] release ' + release.tag_name + ' matched no installer assets at all');
                missing = [];
            } else {
                setCachedDownloads(urls, missing);
            }
            latestDownloads = urls;
            return { urls: urls, missing: missing };
        })
        .catch(function (err) {
            console.warn('[downloads] GitHub release lookup failed, all buttons open the releases page: ' + err);
            latestDownloads = FALLBACK_DOWNLOADS;
            return { urls: FALLBACK_DOWNLOADS, missing: [] };
        });
}());

// Mark a download button as unavailable: visibly disabled, announced as disabled,
// and with no href so it cannot navigate anywhere.
var UNAVAILABLE_TEXT = {
    macos: 'macOS build coming back soon'
};

function markUnavailable(btn, platform) {
    btn.removeAttribute('href');
    btn.setAttribute('aria-disabled', 'true');
    btn.setAttribute('tabindex', '-1');
    btn.classList.add('btn-unavailable');
    btn.textContent = UNAVAILABLE_TEXT[platform] || (platform + ' build coming back soon');
    btn.addEventListener('click', function (e) { e.preventDefault(); });
}

// Store pages. A platform with a store link here is sent to its store instead of a
// download: the store installs it, updates it, and (Mac, phones) bills for it. Linux
// stays a download, billed through the Stripe links below. Set a link only when the
// listing is LIVE; an empty link keeps the download (desktop) or hides the code (phone).
// A phone link also needs its QR code. Set the link here, then run:
// python scripts/make-store-qr.py <store> <url>   (needs: pip install qrcode)
var STORE_LINKS = {
    windows: 'https://apps.microsoft.com/detail/9PK7F07904NP', // live 2026-12-18
    macos: '',   // Mac App Store: in review
    ios: '',     // App Store, iPhone app (app id 6849570325): not submitted
    android: ''  // Google Play: not submitted
};
var STORE_TEXT = {
    windows: 'Get it from the Microsoft Store',
    macos: 'Get it on the Mac App Store'
};

function applyStoreLink(btn, platform) {
    btn.href = STORE_LINKS[platform];
    btn.setAttribute('rel', 'noopener');
    btn.textContent = STORE_TEXT[platform];
}

// Wire up trial download buttons to latest release URLs
function applyDownloads(buttons, result) {
    buttons.forEach(function (btn) {
        var platform = btn.getAttribute('data-platform');
        if (!platform) return;
        if (STORE_LINKS[platform]) {
            // A store build is never "missing" from a GitHub release.
            applyStoreLink(btn, platform);
        } else if (result.missing.indexOf(platform) !== -1) {
            console.warn('[downloads] no ' + platform + ' asset in the latest release -- button disabled');
            markUnavailable(btn, platform);
        } else if (result.urls[platform]) {
            btn.href = result.urls[platform];
        }
    });
}

var downloadButtons = document.querySelectorAll('.btn-download-platform');
if (downloadButtons.length > 0) {
    latestDownloadsPromise.then(function (result) {
        applyDownloads(downloadButtons, result);
    });
}

// The "Intel Mac?" links ship hidden and are revealed only when the latest release
// really carries an Intel .dmg. No fallback href: a link that opened the releases
// page, or the Apple Silicon file, would hand an Intel owner the wrong thing.
var intelMacLinks = document.querySelectorAll('.download-intel-mac');
if (intelMacLinks.length > 0) {
    latestDownloadsPromise.then(function (result) {
        var url = result.urls.macosIntel;
        // The Mac App Store serves both kinds of Mac; there is no separate Intel build.
        if (!url || STORE_LINKS.macos) return;
        intelMacLinks.forEach(function (wrap) {
            var link = wrap.querySelector('a');
            if (!link) return;
            link.href = url;
            wrap.removeAttribute('hidden');
        });
    });
}

// Phone app QR codes. Each code appears only when its store link is set; the block
// around them appears only when at least one does.
document.querySelectorAll('.mobile-stores').forEach(function (block) {
    var shown = 0;
    block.querySelectorAll('.mobile-store').forEach(function (link) {
        var store = link.getAttribute('data-store');
        var url = STORE_LINKS[store];
        if (!url) return;
        var img = document.createElement('img');
        img.src = link.getAttribute('data-qr');
        img.width = 120;
        img.height = 120;
        img.alt = 'QR code: Chronos on ' + (store === 'ios' ? 'the App Store' : 'Google Play');
        link.insertBefore(img, link.firstChild);
        link.href = url;
        link.setAttribute('rel', 'noopener');
        link.removeAttribute('hidden');
        shown++;
    });
    if (shown > 0) block.removeAttribute('hidden');
});

// Add active state to navigation on scroll
const sections = document.querySelectorAll('section[id]');
const navLinks = document.querySelectorAll('.nav-menu a[href^="#"]');

function markActiveSection() {
    let current = '';
    sections.forEach(section => {
        const sectionTop = section.offsetTop;
        if (window.pageYOffset >= sectionTop - 200) {
            current = section.getAttribute('id');
        }
    });

    navLinks.forEach(link => {
        link.classList.remove('active');
        if (link.getAttribute('href') === `#${current}`) {
            link.classList.add('active');
        }
    });
}

// Scroll events can arrive several times per frame; measure layout once per frame.
let scrollFramePending = false;
window.addEventListener('scroll', () => {
    if (scrollFramePending) return;
    scrollFramePending = true;
    window.requestAnimationFrame(() => {
        scrollFramePending = false;
        markActiveSection();
    });
}, { passive: true });

// --- Stripe subscription Payment Links -------------------------------------
// Paste the live Payment Link URLs created in the Stripe dashboard here.
// Buttons carry data-stripe="<key>"; any key left empty keeps its HTML href
// fallback (the sales mailto), so checkout never lands on a dead link.
// See docs/STRIPE-SETUP.md for how to create these links.
var STRIPE_LINKS = {
    proMonthly: 'https://buy.stripe.com/4gMeVf6a6bh67qo3lpao800', // Pro $9.99/mo (live)
    proAnnual: 'https://buy.stripe.com/3cI6oJ6a65WMfWU2hlao801'   // Pro $99.99/yr (live)
};

document.querySelectorAll('[data-stripe]').forEach(function (el) {
    var url = STRIPE_LINKS[el.getAttribute('data-stripe')];
    if (url) {
        el.setAttribute('href', url);
        el.setAttribute('rel', 'noopener');
    }
});

// --- Legal consent gate ----------------------------------------------------
// Buttons marked [data-requires-consent] are blocked until the #legal-consent
// checkbox is ticked. When accepted we record the event in localStorage
// (timestamp + document versions) as a client-side trail. The AUTHORITATIVE
// record of acceptance should also be captured at checkout -- enable
// "Require customers to accept your terms of service" on the Stripe Payment
// Link, which stamps consent on the Checkout Session server-side.
(function () {
    var LEGAL_VERSION = '2026-06-13'; // bump when terms/disclaimer/privacy change
    var CONSENT_KEY = 'chronos_legal_consent';

    var checkbox = document.getElementById('legal-consent');
    var errorEl = document.getElementById('consent-error');
    var gated = document.querySelectorAll('[data-requires-consent]');
    if (!gated.length) return; // nothing to gate on this page

    function setDisabled(disabled) {
        gated.forEach(function (btn) {
            btn.classList.toggle('btn-disabled', disabled);
            btn.setAttribute('aria-disabled', disabled ? 'true' : 'false');
        });
    }

    function recordConsent() {
        try {
            localStorage.setItem(CONSENT_KEY, JSON.stringify({
                accepted: true,
                at: new Date().toISOString(),
                version: LEGAL_VERSION,
                documents: ['terms', 'disclaimer', 'privacy'],
                page: location.pathname
            }));
        } catch (e) {
            // Storage unavailable: the gate is still enforced in-session, only the trail is lost.
            console.warn('[consent] could not record consent to localStorage: ' + e);
        }
    }

    // Initialize from any prior acceptance of the current version.
    var prior = null;
    try {
        prior = JSON.parse(localStorage.getItem(CONSENT_KEY) || 'null');
    } catch (e) {
        console.warn('[consent] could not read prior consent from localStorage (treating as none): ' + e);
    }
    if (checkbox && prior && prior.accepted && prior.version === LEGAL_VERSION) {
        checkbox.checked = true;
    }
    setDisabled(!(checkbox && checkbox.checked));

    if (checkbox) {
        checkbox.addEventListener('change', function () {
            setDisabled(!checkbox.checked);
            if (errorEl) errorEl.hidden = checkbox.checked;
            if (checkbox.checked) recordConsent();
        });
    }

    gated.forEach(function (btn) {
        btn.addEventListener('click', function (e) {
            if (!checkbox || !checkbox.checked) {
                e.preventDefault();
                if (errorEl) errorEl.hidden = false;
                if (checkbox) {
                    checkbox.focus();
                    var gate = checkbox.closest('.consent-gate');
                    if (gate) {
                        gate.classList.remove('consent-shake');
                        // reflow so the animation can replay on each blocked click
                        void gate.offsetWidth;
                        gate.classList.add('consent-shake');
                    }
                }
                return;
            }
            recordConsent(); // refresh timestamp at the moment of checkout
        });
    });
})();

// --- Site analytics (Umami Cloud: cookieless, no personal data) -------------
// Counts page views plus the few actions that tell us whether a post or an ad worked:
// store-click (Microsoft Store / Mac App Store button), download (installer button, by
// platform), checkout-click (Stripe), demo-play (a <video> starting). Off until
// UMAMI_WEBSITE_ID is set; data-domains keeps local previews out of the numbers.
(function () {
    var UMAMI_WEBSITE_ID = ''; // from the Umami Cloud dashboard: Settings > Websites > Edit
    var SITE_DOMAINS = 'chronos-timekeeping.com,www.chronos-timekeeping.com';

    if (!UMAMI_WEBSITE_ID) {
        console.info('[analytics] off: no Umami website id set in assets/js/main.js');
        return;
    }
    var s = document.createElement('script');
    s.defer = true;
    s.src = 'https://cloud.umami.is/script.js';
    s.setAttribute('data-website-id', UMAMI_WEBSITE_ID);
    s.setAttribute('data-domains', SITE_DOMAINS);
    s.onerror = function () {
        // Blocked by an ad blocker or the service is down: the site works, only the count is lost.
        console.warn('[analytics] Umami script failed to load; this visit is not counted');
    };
    document.head.appendChild(s);

    function track(name, data) {
        if (window.umami && typeof window.umami.track === 'function') {
            window.umami.track(name, data);
        } else {
            console.debug('[analytics] ' + name + ' not sent: tracker not loaded yet (or blocked)');
        }
    }

    function page() { return location.pathname.replace(/\/$/, '/index.html'); }

    document.addEventListener('click', function (e) {
        var a = e.target.closest ? e.target.closest('a') : null;
        if (!a) return;
        var href = a.getAttribute('href') || '';
        if (/apps\.microsoft\.com|apps\.apple\.com/.test(href)) {
            track('store-click', { store: /apple/.test(href) ? 'mac' : 'microsoft', page: page() });
        } else if (a.classList.contains('btn-download-platform') || a.classList.contains('download-intel-mac')) {
            track('download', { platform: a.getAttribute('data-platform') || 'macos-intel', page: page() });
        } else if (/buy\.stripe\.com/.test(href)) {
            track('checkout-click', { plan: a.getAttribute('data-stripe') || 'unknown', page: page() });
        }
    }, true);

    document.querySelectorAll('video').forEach(function (v) {
        var sent = false;
        v.addEventListener('play', function () {
            if (sent) return; // one per page view, not one per pause/resume
            sent = true;
            var src = v.currentSrc || '';
            track('demo-play', { video: src.split('/').pop() || 'unknown', page: page() });
        });
    });
})();
