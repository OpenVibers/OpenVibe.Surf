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
        const list = tiles(r.text);
        assert.deepStrictEqual([...new Set(list.map((x) => x.kind))].sort(), ['clip', 'live', 'moment'], 'the guide has every kind');
        const label = { live: 'Live', clip: 'Clip', moment: 'AI moment' };
        for (const { kind, thumb } of list) {
            const fallback = thumb.indexOf('<span class="sf-ch-none" aria-hidden="true">');
            assert.ok(fallback >= 0, `a ${kind} tile has its no-picture face`);
            assert.match(thumb, new RegExp(`<svg[^>]*>[\\s\\S]*?</svg><span>${label[kind]}</span></span>`), `a ${kind} tile says ${label[kind]}`);
            const img = thumb.indexOf('<img');
            if (img >= 0) assert.ok(img > fallback, 'the picture comes after its fallback, so it covers it when it loads');
        }
        const bare = list.filter((x) => !x.thumb.includes('<img'));
        assert.strictEqual(bare.length, 1, 'the clip with no picture has no img');
        assert.match(bare[0].thumb, /<span>Clip<\/span>/);
    });

    await check('the picture is laid over the fallback, so a broken one shows the fallback without a script', () => {
        assert.match(css, /\.sf-ch-thumb img \{ position: absolute; inset: 0;/);
        assert.match(css, /\.sf-ch-none \{ position: absolute; inset: 0; display: flex;[^}]*color: var\(--text-secondary/);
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
