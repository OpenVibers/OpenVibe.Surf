'use strict';
const assert = require('node:assert/strict');
const { boot, check, done } = require('./helpers/boot');

const at = Date.parse('2026-12-24T12:00:00Z');
const hour = 3600000;
function item(id, username, created_at) {
    return { id, channel: { username }, created_at, title: 'Fixture ' + id,
        preview_url: 'https://media.example.test/fixture.m3u8', href: '/clip/' + id };
}
function row(html, key) {
    const start = html.indexOf('data-sf-key="' + key + '"');
    assert.notEqual(start, -1, 'guide contains ' + key);
    return html.slice(start, html.indexOf('</li>', start)).match(/<small>(.*?)<\/small>/s)[1];
}
(async () => {
    const t = await boot({ at });
    const state = t.upstreams.state;
    const ago = (ms) => new Date(at - ms).toISOString();
    state.streams = [];
    state.moments = [item(1, 'a', ago(hour))];
    state.clips = [item(2, 'a', ago(2 * hour)), item(3, 'b', ago(3 * hour))];
    try {
        await check('the guide shows each age, and names variety only on the row pulled forward', async () => {
            const page = await t.get('/watch');
            assert.equal(page.status, 200);
            assert.equal(row(page.text, 'moment:1'), '@a · Top AI moment this week · 1 h ago');
            assert.equal(row(page.text, 'clip:3'), '@b · New clip · 3 h ago · Moved up to avoid repeating a channel');
            assert.equal(row(page.text, 'clip:2'), '@a · New clip · 2 h ago');
            assert.ok(page.text.indexOf('data-sf-key="clip:3"') < page.text.indexOf('data-sf-key="clip:2"'));
            const api = (await t.get('/api/v1/watch/feed')).json().items;
            assert.deepEqual(api.map(i => i.why), ['Top AI moment this week', 'New clip', 'New clip']);
            assert.ok(api.every(i => !('created_at' in i) && !('promoted' in i)), 'no guide metadata on the wire');
        });
        await check('a live/content boundary promotion is explained; a single-channel filter needs no explanation', async () => {
            state.streams = [{ username: 'a', title: 'Live', viewer_count: 2 }];
            state.clips = [item(3, 'b', ago(3 * hour))]; // no adjacent content repeat by itself
            t.ctx.feed.clear();
            const page = (await t.get('/watch')).text;
            assert.equal(row(page, 'live:a'), '@a · Live now · 2 watching');
            assert.match(row(page, 'clip:3'), /Moved up to avoid repeating a channel$/);
            assert.ok(page.indexOf('data-sf-key="clip:3"') < page.indexOf('data-sf-key="moment:1"'));
            assert.doesNotMatch(row(page, 'moment:1'), /Moved up/);
            assert.doesNotMatch(row((await t.get('/watch?topic=moments')).text, 'moment:1'), /Moved up/);
        });
        await check('unknown, future and unparseable creation times are not fresh; clock boundaries use the guide clock', async () => {
            state.clips = [null, 'not a date', ago(-1000), ago(0), ago(hour), ago(24 * hour), '0', '2026-02-30T01:00:00Z'].map((ts, i) => item(i + 10, 'a', ts));
            t.ctx.feed.clear();
            const page = (await t.get('/watch?topic=clips')).text;
            for (const id of [10, 11, 12, 16, 17]) assert.match(row(page, 'clip:' + id), /age unknown$/);
            assert.match(row(page, 'clip:13'), /just now$/);
            assert.match(row(page, 'clip:14'), /1 h ago$/);
            assert.match(row(page, 'clip:15'), /1 day ago$/);
        });
    } finally { await t.close(); }
    done();
})().catch(err => { console.error(err); process.exit(1); });
