'use strict';
/**
 * TV mode (plan 178): every page tells the shared navbar `tv: true`, so a browser that opts in with ?tv=1 gets
 * openvibe-shared's ov-tv.js (remote-control focus, larger text). The page itself loads nothing new: the navbar
 * decides in the browser, and a browser that never opted in sees the page as before.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');

// The two places a page hands the navbar its config: the shell's OpenVibeNavbar.init(…) and window.__OV_PAGE.navbar.
function navbarConfigs(html) {
    const init = html.match(/OpenVibeNavbar\.init\((\{[\s\S]*?\})\); OVWebRuntime/);
    const page = html.match(/window\.__OV_PAGE = (\{[\s\S]*?\});\n/);
    assert.ok(init, 'the page initialises the shared navbar');
    assert.ok(page, 'the page carries window.__OV_PAGE');
    return { init: JSON.parse(init[1]), page: JSON.parse(page[1]).navbar };
}

(async () => {
    const t = await boot();
    const user = t.network.addUser('tv');
    const pages = ['/', '/ride', '/watch', '/web', '/developers', '/no-such-page'];

    await check('every page turns TV mode on in both navbar configs, signed out and signed in', async () => {
        for (const p of pages) {
            for (const as of [undefined, user]) {
                const r = await t.get(p, { as });
                assert.ok(r.status === 200 || r.status === 404, `${p}: ${r.status}`);
                const { init, page } = navbarConfigs(r.text);
                assert.strictEqual(init.tv, true, `${p} (${as ? 'signed in' : 'signed out'}): OpenVibeNavbar.init has tv: true`);
                assert.strictEqual(page.tv, true, `${p} (${as ? 'signed in' : 'signed out'}): __OV_PAGE.navbar has tv: true`);
                assert.strictEqual(init.service, 'surf');
            }
        }
    });

    await check('a page asked for with ?tv=1 is the same page: the server adds no TV script or class', async () => {
        const plain = await t.get('/watch');
        const tv = await t.get('/watch?tv=1');
        assert.strictEqual(tv.status, 200);
        for (const r of [plain, tv]) {
            assert.ok(!/ov-tv\.(js|css)/.test(r.text), 'ov-tv.js loads only from the navbar, in a browser that opted in');
            assert.ok(!/class="[^"]*\bov-tv\b/.test(r.text), 'no page starts in TV mode');
        }
    });

    await check('the CSP lets ov-tv.js and ov-tv.css load from where the navbar comes from', async () => {
        const r = await t.get('/');
        const src = (r.text.match(/<script src="([^"]*\/navbar\.js[^"]*)"/) || [])[1];
        assert.ok(src, 'the page loads the shared navbar.js');
        const origin = new URL(src, t.base).origin;
        const csp = r.headers.get('content-security-policy') || '';
        const directive = (name) => (csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) || '').split(/\s+/).slice(1);
        const allows = (name) => directive(name).some((s) => s === origin || (s === "'self'" && origin === t.base));
        assert.ok(allows('script-src'), `script-src allows ${origin}`);
        assert.ok(allows('style-src'), `style-src allows ${origin}`);
    });

    await t.close();
    done();
})();
