'use strict';
/**
 * Watch · Starting soon: OpenVibe.Today's public schedule under the TV. Off by default; only Today streams still
 * scheduled (cancelled, live, done, followers-only and plain events left out); nothing in it plays; a schedule Today
 * could not give is said to be unavailable, never an empty day; the 60 s cache never shows a stream that has started.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');

const MIN = 60_000;

(async () => {
    const off = await boot();

    await check('off by default: no route, no section, Today never asked', async () => {
        const r = await off.get('/api/v1/watch/soon');
        assert.strictEqual(r.status, 404, r.text);
        assert.strictEqual(r.json().code, 'watch.soon_off');
        const page = await off.get('/watch');
        assert.strictEqual(page.status, 200);
        assert.ok(!page.text.includes('id="sf-soon"'), 'no Starting soon section while the switch is off');
        assert.strictEqual(off.upstreams.state.counts.today, 0);
    });
    await off.close();

    const t = await boot({ env: { SURF_WATCH_SOON: '1' } });
    const today = t.upstreams.state.today;
    const at = (ms) => new Date(t.clock.now() + ms).toISOString();
    const ev = (id, o) => ({ id, owner_subject: 'usr_01JSECRETOWNER0000000000000', kind: 'stream', channel: id.slice(4), title: `Show ${id}`, description: 'private notes', starts_at: at(25 * MIN), ends_at: null, tz: 'Europe/Berlin', status: 'scheduled', visibility: 'public', url: 'https://example.com/x', seq: 0, ...o });
    const fresh = () => {
        t.ctx.soon.clear();
        t.ctx.feed.clear();
        today.status = 200; today.delay = 0; today.raw = null; today.likeToday = false;
        today.events = [
            ev('tev_dee', { starts_at: at(25 * MIN) }),
            ev('tev_eve', { starts_at: at(3 * 60 * MIN) }),
            ev('tev_fay', { starts_at: at(10 * MIN), status: 'cancelled' }),
            ev('tev_gus', { starts_at: at(-5 * MIN), status: 'live' }),
            ev('tev_hal', { starts_at: at(40 * MIN), status: 'done' }),
            ev('tev_ida', { starts_at: at(50 * MIN), kind: 'event', channel: null }),
            ev('tev_jo', { starts_at: at(55 * MIN), visibility: 'followers' }),
            ev('tev_bo', { starts_at: at(30 * MIN) }),                       // bo is live in the guide right now
            ev('tev_kim', { starts_at: at(-(14 * MIN + 30_000)) }),          // a little late: still due
            ev('tev_lu', { starts_at: at(-40 * MIN) }),                      // long past its time
            ev('tev_max', { starts_at: at(2 * 24 * 60 * MIN) }),             // not within the day
        ];
    };

    await check('the API lists only scheduled public streams, soonest first, with its own shape and no owner', async () => {
        fresh();
        const r = await t.get('/api/v1/watch/soon');
        assert.strictEqual(r.status, 200, r.text);
        assert.strictEqual(r.headers.get('cache-control'), 'public, max-age=60');
        const b = r.json();
        assert.strictEqual(b.status, 'ok');
        assert.deepStrictEqual(b.items.map((i) => i.key), ['soon:tev_kim', 'soon:tev_dee', 'soon:tev_bo', 'soon:tev_eve']);
        assert.deepStrictEqual(b.items.map((i) => i.why), ['Due now', 'Starts in 25 min', 'Starts in 30 min', 'Starts in 3 h']);
        const dee = b.items[1];
        assert.deepStrictEqual(dee, { key: 'soon:tev_dee', kind: 'soon', title: 'Show tev_dee', channel: { username: 'dee' }, starts_at: today.events[0].starts_at, page: 'https://openvibe.today/e/tev_dee', why: 'Starts in 25 min' });
        assert.ok(!r.text.includes('usr_') && !r.text.includes('private notes') && !r.text.includes('example.com'), 'no owner, description or foreign link leaves Surf');
        const q = t.upstreams.lastFor('/api/v1/events').query;
        assert.strictEqual(q.limit, '100');
        assert.strictEqual(Date.parse(q.to) - Date.parse(q.from), 24 * 60 * MIN + 15 * MIN);
    });

    await check('/watch shows them under the TV, apart from the guide, and leaves out a channel that is live', async () => {
        fresh();
        const r = await t.get('/watch');
        assert.strictEqual(r.status, 200);
        const at0 = r.text.indexOf('id="sf-soon"');
        assert.ok(at0 > 0, 'the section is drawn');
        const section = r.text.slice(at0, r.text.indexOf('</section>', at0));
        assert.match(section, /<h2 id="sf-soon-h">Starting soon<\/h2>/);
        assert.match(section, /href="https:\/\/openvibe\.today\/e\/tev_dee"/);
        assert.match(section, /<time datetime="[^"]+">Starts in 25 min<\/time>/);
        assert.ok(!section.includes('tev_bo'), 'bo is on now, so not also starting soon');
        assert.ok(!section.includes('tev_fay') && !section.includes('tev_gus') && !section.includes('tev_jo'), 'cancelled, live and followers-only are left out');
        assert.ok(!section.includes('data-sf-i') && !/class="sf-ch[" ]/.test(section), 'nothing here is a channel the keys can tune to');
        const guide = r.text.slice(r.text.indexOf('id="sf-watch-feed"'), r.text.indexOf('</ol>', r.text.indexOf('id="sf-watch-feed"')));
        assert.ok(!guide.includes('soon:'), 'the playable guide holds no scheduled stream');
        assert.ok(at0 > r.text.indexOf('id="sf-watch-feed"'), 'after the TV');
    });

    await check('the cache never shows a stream past its time, and the words follow the clock', async () => {
        fresh();
        await t.get('/api/v1/watch/soon');
        const calls = t.upstreams.state.counts.today;
        t.clock.advance(50_000);
        const b = (await t.get('/api/v1/watch/soon')).json();
        assert.strictEqual(t.upstreams.state.counts.today, calls, 'still the cached answer');
        assert.ok(!b.items.some((i) => i.key === 'soon:tev_kim'), 'more than 15 min late now: gone');
        assert.strictEqual(b.items[0].why, 'Starts in 24 min');
    });

    await check('a Today that fails, stalls or answers without a list is unavailable, not an empty day', async () => {
        for (const [what, set] of [['503', () => { today.status = 503; }], ['not JSON', () => { today.raw = 'nope'; }],
            ['no list', () => { today.raw = '{"count":0}'; }], ['too slow', () => { today.delay = 800; }]]) {
            fresh();
            set();
            const r = await t.get('/api/v1/watch/soon');
            assert.strictEqual(r.status, 200, `${what}: ${r.text}`);
            assert.deepStrictEqual(r.json(), { status: 'unavailable', items: [] }, what);
            assert.strictEqual(r.headers.get('cache-control'), 'no-store', what);
            const page = await t.get('/watch');
            assert.ok(page.text.includes('id="sf-soon-off"') && page.text.includes('The schedule is not available right now.'), what);
            assert.ok(!page.text.includes('id="sf-soon-none"'), what);
        }
        // A failure is not kept: the next read asks Today again and gets the schedule.
        today.status = 200; today.delay = 0; today.raw = null;
        const again = (await t.get('/api/v1/watch/soon')).json();
        assert.strictEqual(again.status, 'ok');
        assert.ok(again.items.length > 0);
    });

    await check('an empty schedule says so; Clips and later pages draw no section', async () => {
        fresh();
        today.events = [];
        const r = await t.get('/watch');
        assert.ok(r.text.includes('id="sf-soon-none"') && r.text.includes('Nothing is on the schedule for the next day.'));
        fresh();
        assert.ok(!(await t.get('/watch?topic=clips')).text.includes('id="sf-soon"'));
        assert.ok((await t.get('/watch?topic=live')).text.includes('id="sf-soon"'));
    });

    // Today's list is every public row, soonest first, at most `limit`: the streams live now (started hours ago), the
    // holidays of 25 countries and other imports come before an evening stream. Christmas fills a page on its own.
    const crowd = () => [
        ...Array.from({ length: 6 }, (_, i) => ev(`tev_on${i}`, { owner_subject: 'sys:live', status: 'live', starts_at: at(-(3 * 60 + i) * MIN) })),
        ...Array.from({ length: 140 }, (_, i) => ev(`tev_hol${String(i).padStart(3, '0')}`, { owner_subject: 'sys:holidays', kind: 'holiday', channel: null, starts_at: at((60 + i) * MIN) })),
    ];

    await check('a stream after a full page of Today rows is still listed (the next page is read)', async () => {
        fresh();
        today.likeToday = true;
        today.events = [...crowd(), ev('tev_zed', { starts_at: at(5 * 60 * MIN) })];
        const r = await t.get('/api/v1/watch/soon');
        assert.strictEqual(r.status, 200, r.text);
        assert.deepStrictEqual(r.json().items.map((i) => i.key), ['soon:tev_zed'], 'the evening stream behind the holidays');
        const page = await t.get('/watch');
        assert.ok(page.text.includes('href="https://openvibe.today/e/tev_zed"'), 'on the page too');
        assert.ok(!page.text.includes('id="sf-soon-none"'), 'not "nothing is on the schedule"');
    });

    await check('a schedule Today cannot page to its end is unavailable, not an empty day', async () => {
        fresh();
        today.likeToday = true;
        // More live rows than any page holds: every page is the same live rows, so the reading never gets past them.
        today.events = [...Array.from({ length: 220 }, (_, i) => ev(`tev_on${String(i).padStart(3, '0')}`, { status: 'live', starts_at: at(-(60 + i) * MIN) })),
            ev('tev_zed', { starts_at: at(2 * 60 * MIN) })];
        const before = t.upstreams.state.counts.today;
        const r = await t.get('/api/v1/watch/soon');
        assert.deepStrictEqual(r.json(), { status: 'unavailable', items: [] });
        assert.strictEqual(r.headers.get('cache-control'), 'no-store');
        assert.ok(t.upstreams.state.counts.today - before <= 5, 'a bounded number of pages');
        assert.ok((await t.get('/watch')).text.includes('id="sf-soon-off"'));
    });

    // More rows than five pages hold: live rows, then a stream on a channel live in the guide (bo), then 600 holidays.
    const long = (...extra) => [
        ...Array.from({ length: 6 }, (_, i) => ev(`tev_on${i}`, { status: 'live', starts_at: at(-(3 * 60 + i) * MIN) })),
        ev('tev_bo', { starts_at: at(2 * MIN) }),
        ...extra,
        ...Array.from({ length: 600 }, (_, i) => ev(`tev_hol${String(i).padStart(3, '0')}`, { kind: 'holiday', channel: null, starts_at: at((10 + 2 * i) * MIN) })),
    ];

    await check('partial-after-live-filter-not-empty: a part-read schedule whose only stream is live now is unavailable', async () => {
        fresh();
        today.likeToday = true;
        today.events = long();
        const api = await t.get('/api/v1/watch/soon');
        assert.deepStrictEqual(api.json(), { status: 'partial', items: [api.json().items[0]] }, api.text);
        assert.strictEqual(api.json().items[0].key, 'soon:tev_bo');
        assert.strictEqual(api.headers.get('cache-control'), 'no-store', 'a part-read schedule is not cached downstream');
        const page = await t.get('/watch');
        assert.ok(page.text.includes('id="sf-soon-off"'), 'the schedule is said to be unavailable');
        assert.ok(!page.text.includes('id="sf-soon-none"'), 'not "nothing is on the schedule": the rest was never read');
        assert.ok(!page.text.includes('tev_bo'), 'bo is on now, so not also starting soon');
    });

    await check('a part-read schedule with a stream left shows it and says the rest was not read', async () => {
        fresh();
        today.likeToday = true;
        today.events = long(ev('tev_dee', { starts_at: at(4 * MIN) }));
        const page = await t.get('/watch');
        const at0 = page.text.indexOf('id="sf-soon"');
        const section = page.text.slice(at0, page.text.indexOf('</section>', at0));
        assert.match(section, /href="https:\/\/openvibe\.today\/e\/tev_dee"/);
        assert.ok(section.includes('id="sf-soon-partial"'), 'a partial warning beside what was read');
        assert.ok(!section.includes('tev_bo') && !section.includes('id="sf-soon-none"'));
        // Read to the end, the same schedule has no warning.
        fresh();
        today.events = [ev('tev_dee', { starts_at: at(4 * MIN) })];
        assert.ok(!(await t.get('/watch')).text.includes('id="sf-soon-partial"'));
    });

    await check('two readers at once share one Today call', async () => {
        fresh();
        today.delay = 150;
        const before = t.upstreams.state.counts.today;
        const [a, b] = await Promise.all([t.get('/api/v1/watch/soon'), t.get('/api/v1/watch/soon')]);
        assert.strictEqual(t.upstreams.state.counts.today - before, 1);
        assert.deepStrictEqual(a.json(), b.json());
    });

    await t.close();
    done();
})();
