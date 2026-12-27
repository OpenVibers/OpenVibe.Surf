'use strict';
/**
 * With JavaScript off, every Watch guide tile still says what it is when its picture is missing or does not load
 * (plan card 83, PLATFORM-04: Surf /watch's media fallback). Before, a tile with no picture, or a picture that 404s,
 * was an empty grey box; a clip with no length showed nothing at all. Also records the /ride/surf_lagoon proof: the
 * page loads as a document with its own canonical link.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { parseHTML } = require('linkedom');
const { boot, check, done } = require('./helpers/boot');

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'surf.css'), 'utf8');
const tiles = (html) => [...html.matchAll(/<li class="sf-ch[^"]*"[^>]*data-sf-kind="(\w+)"[^>]*>[\s\S]*?<span class="sf-ch-thumb">([\s\S]*?)<span class="sf-ch-body">/g)]
    .map((m) => ({ kind: m[1], thumb: m[2] }));

(async () => {
    const t = await boot();

    await check('every live, clip and moment tile names itself under its picture, with or without one', async () => {
        t.ctx.feed.clear();
        const clips = t.upstreams.state.clips;
        // One clip with no picture and no length: the case that used to be a blank box.
        t.upstreams.state.clips = [{ ...clips[0], thumbnail_url: null, duration_seconds: null }, clips[1]];
        const r = await t.get('/watch');
        t.upstreams.state.clips = clips;
        t.ctx.feed.clear();
        assert.strictEqual(r.status, 200, r.text);
        assert.match(r.text, /data-sf-channel="ada"[^>]*data-sf-display-name="Ada"/);
        assert.match(r.text, /@Ada/);
        assert.ok(!r.text.includes('data-sf-channel="Ada"'), 'navigation keeps the lowercase handle');
        const list = tiles(r.text);
        assert.deepStrictEqual([...new Set(list.map((x) => x.kind))].sort(), ['clip', 'live', 'moment'], 'the guide has every kind');
        const label = { live: 'Live', clip: 'Clip', moment: 'AI moment' };
        for (const { kind, thumb } of list) {
            const fallback = thumb.search(/<span class="sf-ch-none(?: is-clear-(?:top|bottom))?" aria-hidden="true">/);
            assert.ok(fallback >= 0, `a ${kind} tile has its no-picture face`);
            assert.match(thumb, new RegExp(`<svg[^>]*>[\\s\\S]*?</svg><span>${label[kind]}</span></span>`), `a ${kind} tile says ${label[kind]}`);
            const img = thumb.indexOf('<img');
            if (img >= 0) assert.ok(img > fallback, 'the picture comes after its fallback, so it covers it when it loads');
        }
        const bare = list.filter((x) => !x.thumb.includes('<img'));
        assert.strictEqual(bare.length, 1, 'the clip with no picture has no img');
        assert.match(bare[0].thumb, /<span>Clip<\/span>/);
    });

    await check('blank-display-falls-back-to-handle: a known handle with a blank display name is labelled by its handle', async () => {
        // The review's case: a known channel whose display name is blank came out of the feed as 'Unknown channel', so
        // the TV, the guide and every later channel change read "@Unknown channel" over a link to /@sample.
        t.ctx.feed.clear();
        const clips = t.upstreams.state.clips;
        t.upstreams.state.clips = [
            { ...clips[0], key: 'clip:301', id: 301, href: '/clip/301', created_at: '2026-10-28T12:00:00.000Z', channel: { username: 'sample', display_name: '   ', avatar_url: null } },
            { ...clips[0], key: 'clip:302', id: 302, href: '/clip/302', created_at: '2026-10-28T11:00:00.000Z', channel: { username: 'sample2', display_name: 'Sample', avatar_url: null } },
            { ...clips[0], key: 'clip:303', id: 303, href: '/clip/303', created_at: '2026-10-28T10:00:00.000Z', channel: null },
        ];
        const r = await t.get('/watch?topic=clips');
        t.upstreams.state.clips = clips;
        t.ctx.feed.clear();
        assert.strictEqual(r.status, 200, r.text);

        // Server-rendered: the TV's label and the guide row for the blank one read @sample; the link is unchanged.
        const meta = /<p class="sf-tv-meta" data-sf-meta>([\s\S]*?)<\/p>/.exec(r.text);
        assert.ok(meta, 'the TV has its channel line');
        assert.strictEqual(meta[1], '<a href="https://openvibe.live/@sample">@sample</a>');
        const row = (key) => { const m = new RegExp(`<li class="sf-ch[^"]*"[^>]*data-sf-key="${key}">[\\s\\S]*?</li>`).exec(r.text); assert.ok(m, `${key} is in the guide`); return m[0]; };
        assert.match(row('clip:301'), /data-sf-channel="sample" data-sf-display-name="sample"/);
        assert.match(row('clip:301'), /<small>@sample · /);
        assert.match(row('clip:302'), /data-sf-channel="sample2" data-sf-display-name="Sample"/, 'a known display name keeps its spelling');
        assert.match(row('clip:302'), /<small>@Sample · /);
        assert.match(row('clip:303'), /data-sf-channel="" data-sf-display-name=""/, 'a card with no identity has no channel');
        assert.doesNotMatch(row('clip:303'), /<small>@/);
        assert.doesNotMatch(r.text, /Unknown channel/, 'no known handle is called Unknown channel');

        // In the page: changing channel draws the same labels over the same canonical links.
        const w = parseHTML(r.text);
        const doc = w.document;
        const make = doc.createElement.bind(doc);
        doc.createElement = (tag, ...rest) => {
            const e = make(tag, ...rest);
            if (String(tag).toLowerCase() === 'video') { e.canPlayType = () => 'maybe'; e.play = () => Promise.resolve(); e.pause = () => {}; }
            return e;
        };
        const surfJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'surf.js'), 'utf8');
        vm.runInContext(surfJs, vm.createContext({
            window: w, document: doc, console, fetch: () => new Promise(() => {}),
            setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
            performance: { now: () => 0 },
        }));
        const click = (sel) => doc.querySelector(sel).dispatchEvent(new w.Event('click', { bubbles: true, cancelable: true }));
        const label = () => { const a = doc.querySelector('[data-sf-meta] a'); return a ? [a.textContent, a.getAttribute('href')] : null; };
        const on = () => doc.querySelector('.sf-ch.is-on').getAttribute('data-sf-key');
        click('[data-sf-next]');
        assert.strictEqual(on(), 'clip:302');
        assert.deepStrictEqual(label(), ['@Sample', 'https://openvibe.live/@sample2']);
        click('[data-sf-next]');
        assert.strictEqual(on(), 'clip:303');
        assert.strictEqual(label(), null, 'a card with no identity has no channel link');
        click('.sf-ch[data-sf-key="clip:301"] .sf-ch-link');
        assert.strictEqual(on(), 'clip:301');
        assert.deepStrictEqual(label(), ['@sample', 'https://openvibe.live/@sample']);
    });

    await check('the picture is laid over the fallback, so a broken one shows the fallback without a script', () => {
        assert.match(css, /\.sf-ch-thumb img \{ position: absolute; inset: 0;/);
        assert.match(css, /\.sf-ch-none \{ position: absolute; inset: 0; display: flex;[^}]*color: var\(--text-secondary/);
    });

    await check('the fallback keeps clear of the length and LIVE badges, picture or no picture, on the same tile', async () => {
        // The review's case: the 18-second AI moment's 0:18 sat on its "AI moment" label while the picture was absent,
        // pending or broken. Every badge has its own band and the label stays out of it.
        t.ctx.feed.clear();
        const moments = t.upstreams.state.moments;
        t.upstreams.state.moments = [moments[0], { ...moments[0], key: 'clip:202', id: 202, title: 'No picture yet', thumbnail_url: null }];
        const r = await t.get('/watch');
        t.upstreams.state.moments = moments;
        t.ctx.feed.clear();
        assert.strictEqual(r.status, 200, r.text);
        const list = tiles(r.text);
        const shortMoments = list.filter((x) => x.kind === 'moment' && x.thumb.includes('<span class="sf-ch-len">0:18</span>'));
        assert.strictEqual(shortMoments.length, 2, 'both 18-second moments are in the guide');
        assert.deepStrictEqual(shortMoments.map((x) => x.thumb.includes('<img')).sort(), [false, true], 'one with a picture, one without');
        for (const { kind, thumb } of list) {
            const face = /<span class="sf-ch-none( is-clear-(?:top|bottom))?" aria-hidden="true">/.exec(thumb);
            assert.ok(face, `a ${kind} tile has its no-picture face`);
            const want = thumb.includes('class="sf-ch-len"') ? ' is-clear-bottom' : thumb.includes('class="sf-ch-live"') ? ' is-clear-top' : undefined;
            assert.strictEqual(face[1], want, `a ${kind} tile's label keeps clear of its badge`);
        }

        // The band each badge takes, from the stylesheet, against the room the label is given, at two root sizes.
        const rule = (sel) => { const m = new RegExp(`(?:^|\\n)${sel.replace(/[.[\]]/g, '\\$&')} \\{([^}]*)\\}`).exec(css); assert.ok(m, `${sel} has a rule`); return m[1]; };
        const len = (v, rem) => { const s = v.trim(); let m; if ((m = /^calc\((.+)\)$/.exec(s))) return m[1].split('+').reduce((a, p) => a + len(p, rem), 0); if ((m = /^([\d.]+)px$/.exec(s))) return +m[1]; if ((m = /^([\d.]+)rem$/.exec(s))) return m[1] * rem; throw new Error(`length ${s}`); };
        const prop = (body, name) => { const m = new RegExp(`(?:^|[;{\\s])${name}: ([^;]+);`).exec(body); assert.ok(m, `${name} is set`); return m[1].trim(); };
        const badge = rule('.sf-ch-len, .sf-ch-live');
        const live = rule('.sf-ch-live');
        const none = rule('.sf-ch-none');
        assert.doesNotMatch(none, /flex-direction: column/, 'icon and name sit on one row');
        assert.match(none, /white-space: nowrap/);
        assert.match(rule('.sf-ch-link'), /grid-template-columns: 112px /, 'the tile keeps its 112px width');
        assert.match(rule('.sf-ch-thumb'), /aspect-ratio: 16 \/ 9;/, 'and its 16:9 shape');
        const tileH = 112 * 9 / 16;
        for (const rem of [16, 20]) {
            const badgeH = len(prop(badge, 'font-size'), rem) * Number(prop(badge, 'line-height'));
            const bottomBand = len(prop(badge, 'bottom'), rem) + badgeH;
            const topBand = len(prop(live, 'top'), rem) + badgeH;
            const padTop = len(prop(none, 'padding').split(' ')[0], rem);
            const clearBottom = len(prop(rule('.sf-ch-none.is-clear-bottom'), 'padding-bottom'), rem);
            const clearTop = len(prop(rule('.sf-ch-none.is-clear-top'), 'padding-top'), rem);
            assert.ok(clearBottom >= bottomBand, `at ${rem}px the label stays above the length badge (${clearBottom} >= ${bottomBand})`);
            assert.ok(clearTop >= topBand, `at ${rem}px the label stays below the LIVE badge (${clearTop} >= ${topBand})`);
            const row = Math.max(len(prop(rule('.sf-ch-none .ovk-i'), 'height'), rem), len(prop(none, 'font-size'), rem) * Number(prop(none, 'line-height')));
            assert.ok(tileH - clearBottom - padTop >= row, `at ${rem}px the label still fits above the length badge`);
            assert.ok(tileH - clearTop - padTop >= row, `at ${rem}px the label still fits below the LIVE badge`);
        }
    });

    await check('/ride/surf_lagoon is a real page with its own canonical link', async () => {
        const r = await t.get('/ride/surf_lagoon?from=share');
        assert.strictEqual(r.status, 200, r.text);
        assert.match(r.text, /<h1>Surf Lagoon<\/h1>/);
        assert.match(r.text, /<link rel="canonical" href="https:\/\/openvibe\.surf\/ride\/surf_lagoon">/);
        assert.match(r.text, /id="sf-embed"/);
    });

    await t.close();
    done();
})().catch((err) => { console.error(err); process.exit(1); });
