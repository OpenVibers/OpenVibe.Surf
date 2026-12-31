'use strict';
// The Watch page normally owns Up and Down. In TV mode they must move focus, not change the channel as well.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const h = require('openvibe-shared/browser-harness');
const { boot } = require('./helpers/boot');

if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) {
    console.log('watch-tv-remote: skipped (no Chrome)');
    process.exit(0);
}

(async () => {
    const t = await boot();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'surf-remote-'));
    let browser;
    try {
        browser = await h.launch({ tmpDir, args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
        for (const tv of [true, false]) {
            const p = await h.openPage(browser, await browser.newContext(), { width: 1920, height: 1080, block: ['https://*'] });
            await p.goto(t.base + '/watch?tv=' + Number(tv));
            if (tv) await h.eventually(async () => assert.ok(await p.evaluate("!!document.__ovTv && document.documentElement.classList.contains('ov-tv')")));
            const key = async (name, code) => {
                for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code });
            };
            const state = () => p.evaluate(`[...document.querySelectorAll('.sf-ch-link')].reduce((a, link, i) => {
                if (link === document.activeElement) a.focus = i;
                if (link.closest('.sf-ch').classList.contains('is-on')) a.playing = i;
                return a;
            }, { focus: -1, playing: -1 })`);
            const n = await p.evaluate("document.querySelectorAll('.sf-ch-link').length");
            assert.ok(n > 1);
            await p.evaluate("document.querySelector('.sf-ch-link').focus(), 1");
            assert.deepEqual(await state(), { focus: 0, playing: 0 });
            await key('ArrowDown', 40);
            if (tv) {
                assert.deepEqual(await state(), { focus: 1, playing: 0 }, 'Down browses without tuning');
                await key('Enter', 13);
                assert.deepEqual(await state(), { focus: 1, playing: 1 }, 'Enter tunes');
                for (let i = 2; i < n; i++) {
                    await key('ArrowDown', 40);
                    assert.deepEqual(await state(), { focus: i, playing: 1 });
                }
                for (let i = n - 2; i >= 0; i--) {
                    await key('ArrowUp', 38);
                    assert.deepEqual(await state(), { focus: i, playing: 1 });
                }
            } else {
                assert.deepEqual(await state(), { focus: 0, playing: 1 }, 'without TV mode Down still tunes');
            }
            await p.close();
        }
        console.log('watch-tv-remote: ok');
    } finally {
        if (browser) await browser.close();
        await t.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
})().catch((err) => { console.error(err); process.exit(1); });
