'use strict';
// The home rests when nobody is there (12-28; the rule on openvibe.design/rules: a home page at rest does nothing). On
// openvibe.surf, 15 s after opening and then 10 s untouched, nine speed lines and the Web scene's ring below the screen
// still ran, and the run's timer laid the page out 212 times. Real Chrome on Surf's own home, at 1280 and 390 px:
//   - just opened, the speed lines run, and nothing of the page's own (sf-*) runs off the screen;
//   - left alone, nothing of it runs, every speed line has finished its round (its end pose, not cut off), the timer
//     holds its time, and 4 s cost at most 2 layouts;
//   - a mouse move (1280) or a touch (390) wakes it: the lines go on from the pose they rest in, the timer from its time;
//   - scrolled down, the speed lines off the screen hold, and back up they run again.
// Skipped (exit 0) without Chrome or with OV_SKIP_BROWSER=1.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const h = require('openvibe-shared/browser-harness');
const { boot } = require('./helpers/boot');

if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) { console.log('home-rests-chrome: skipped (no Chrome; set CHROME_BIN)'); process.exit(0); }

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const eventually = async (fn, ms = 15000) => { const t0 = Date.now(); for (;;) { try { return await fn(); } catch (e) { if (Date.now() - t0 > ms) throw e; await wait(150); } } };

// The page's own loops that run now, and whether each is on the screen.
const LOOPS = `document.getAnimations().filter((a) => /^sf-/.test(a.animationName || '') && a.playState === 'running').map((a) => {
    const r = a.effect.target.getBoundingClientRect(); return a.animationName + (r.bottom > 0 && r.top < innerHeight ? '' : ' (off screen)'); })`;
const LINES = `document.getAnimations().filter((a) => a.animationName === 'sf-speed').map((a) => ({ state: a.playState, progress: a.effect.getComputedTiming().progress, opacity: Number(getComputedStyle(a.effect.target).opacity) }))`;
const TIMER = `document.querySelector('[data-sf-timer]').textContent`;
// From now until the lines run again: the brightest line on that first frame (a jump shows as a bright line at once).
const FIRST_FRAME = `window.__sfFirst = new Promise((done) => { const look = () => {
    const a = document.getAnimations().filter((x) => x.animationName === 'sf-speed');
    if (a.some((x) => x.playState === 'running')) done(String(Math.max(...a.map((x) => Number(getComputedStyle(x.effect.target).opacity)))));
    else requestAnimationFrame(look); }; requestAnimationFrame(look); }); 1`;
const secs = (s) => { const [m, rest] = String(s).split(':'); return Number(m) * 60 + Number(rest); };
const speed = (list) => list.filter((n) => n === 'sf-speed').length;

async function width(browser, base, w) {
    const label = `${w}px`;
    const p = await h.openPage(browser, await browser.newContext(), { width: w, height: w < 700 ? 844 : 860 });
    try {
        await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
        if (w < 700) await p.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
        await p.send('Performance.enable');
        await p.goto(base + '/');
        assert.equal(await p.evaluate('document.visibilityState'), 'visible', `${label}: the page is in front`);

        await eventually(async () => assert.equal(speed(await p.evaluate(LOOPS)), 9, `${label}: just opened, the nine speed lines run`), 5000);
        await eventually(async () => {
            const off = (await p.evaluate(LOOPS)).filter((n) => n.endsWith('(off screen)'));
            assert.deepEqual(off, [], `${label}: nothing of the page's own runs off the screen`);
        }, 3000);

        // Left alone (no input since opening), the home rests within REST_MS (8 s) and one round (1.4 s).
        await eventually(async () => assert.deepEqual(await p.evaluate(LOOPS), [], `${label}: at rest nothing of the page's own runs`), 14000);
        assert.ok(await p.evaluate(`!!document.querySelector('[data-sf-run][data-sf-rest]')`), `${label}: the run motif says it rests`);
        for (const l of await p.evaluate(LINES)) {
            assert.equal(l.state, 'finished', `${label}: each speed line finished its round`);
            assert.equal(l.progress, 1, `${label}: each speed line holds its end pose, not a pose cut off in the middle`);
            assert.equal(l.opacity, 0, `${label}: a line at rest has faded out, as at the end of every round`);
        }
        const t1 = await p.evaluate(TIMER);
        const a = await p.metrics();
        await wait(4000);
        const b = await p.metrics();
        const t2 = await p.evaluate(TIMER);
        assert.equal(t2, t1, `${label}: the timer holds its time at rest`);
        assert.ok(b.LayoutCount - a.LayoutCount <= 2, `${label}: nothing lays out at rest (${b.LayoutCount - a.LayoutCount} layouts in 4 s)`);

        // Someone is back: the lines go on from where they rest (no bright line on the first frame) and the timer from
        // the time it shows (not the seconds it rested).
        await p.evaluate(FIRST_FRAME);
        if (w < 700) {
            // On the title, not a link: a tap there opens nothing.
            const at = await p.evaluate(`(() => { const r = document.querySelector('.sc-room-hero h1').getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) }; })()`);
            await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
            await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else {
            await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 300 });
        }
        const first = Number(await p.evaluate('window.__sfFirst', 5000));
        assert.ok(first < 0.3, `${label}: woken, no line jumps in bright (${first})`);
        await eventually(async () => assert.equal(speed(await p.evaluate(LOOPS)), 9, `${label}: woken, the speed lines run again`), 3000);
        assert.ok(await p.evaluate(`!document.querySelector('[data-sf-run][data-sf-rest]')`), `${label}: the run motif is awake`);
        if (w >= 760) {
            const t3 = await eventually(async () => { const t = await p.evaluate(TIMER); assert.notEqual(t, t2, `${label}: woken, the timer ticks`); return t; }, 3000);
            const step = secs(t3) - secs(t2);
            assert.ok(step > 0 && step < 2, `${label}: the timer goes on from ${t2}, not from the time it rested (${t3})`);
        }

        // Scrolled down (someone is here), the lines off the screen hold; back up, they run.
        await p.evaluate('window.scrollTo(0, document.documentElement.scrollHeight); 1');
        await eventually(async () => assert.equal(speed(await p.evaluate(LOOPS).then((l) => l.map((n) => n.replace(' (off screen)', '')))), 0, `${label}: off the screen the speed lines hold`), 3000);
        await p.evaluate('window.scrollTo(0, 0); 1');
        await eventually(async () => assert.equal(speed(await p.evaluate(LOOPS)), 9, `${label}: back on the screen they run`), 3000);
    } finally {
        await p.close();
    }
}

(async () => {
    const t = await boot();
    const browser = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'surf-home-rests-')) });
    try {
        await Promise.all([width(browser, t.base, 1280), width(browser, t.base, 390)]);
        console.log('home-rests-chrome: the home rests at 390 and 1280 px, and wakes where it stopped');
    } finally {
        await browser.close();
        await t.close();
    }
})().catch((err) => { console.error(err); process.exit(1); });
