'use strict';
/**
 * Watch together across a reconnect: a stream that reconnects gets the host, members, chat link and position back;
 * leaving cuts off that person's other open streams (a share they gave up is not resumed); and a browser whose party
 * is gone (a restart) or who left is told so with one `ended` event instead of reconnecting forever.
 *
 * The party page's script (public/js/surf.js) runs here too, in linkedom with a stand-in EventSource, fetch and clock:
 * - authoritative-role-and-clip: every `state` (so every reconnect) sets the page's role and channel, and a channel the
 *   guide does not have is shown as unavailable instead of playing another clip at the host's position;
 * - terminal-fence: after `ended` the next step stays on screen; a guide tap, a late Chat or command answer and a seek
 *   that waited for a video's metadata change nothing;
 * - transport-lifecycle: every error counts against the same bounded retries, and a TV that left the page stops its
 *   stream, its queued retry and its timer.
 */
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const pathLib = require('path');
const vm = require('vm');
const { parseHTML } = require('linkedom');
const { boot, check, done } = require('./helpers/boot');

const surfJs = fs.readFileSync(pathLib.join(__dirname, '..', 'public', 'js', 'surf.js'), 'utf8');

/** Runs surf.js on a server-rendered page; the clock only moves when the test says so (no real waiting). */
function browse(html) {
    const w = parseHTML(html);
    const doc = w.document;
    const timers = [];
    const sources = [];
    const fetches = [];
    let clock = 0;
    let seq = 0;
    class EventSource {
        constructor(url) { this.url = url; this.readyState = 0; this.on = {}; sources.push(this); }
        addEventListener(name, fn) { (this.on[name] = this.on[name] || []).push(fn); }
        close() { this.readyState = 2; }
        emit(name, data) {
            if (this.readyState === 2) return;   // a closed EventSource dispatches nothing
            if (name === 'open') this.readyState = 1;
            for (const fn of this.on[name] || []) fn({ data: data === undefined ? '' : JSON.stringify(data) });
        }
        fail(readyState) {
            if (this.readyState === 2) return;
            this.readyState = readyState;
            for (const fn of this.on.error || []) fn({});
        }
    }
    const make = doc.createElement.bind(doc);
    doc.createElement = (tag, ...rest) => {
        const e = make(tag, ...rest);
        if (String(tag).toLowerCase() === 'video') {
            Object.assign(e, { paused: true, currentTime: 0, readyState: 0 });
            e.canPlayType = () => 'maybe';
            e.play = () => { e.paused = false; return Promise.resolve(); };
            e.pause = () => { e.paused = true; };
        }
        return e;
    };
    const later = (fn, ms, every) => { const id = ++seq; timers.push({ id, fn, at: clock + (Number(ms) || 0), every: every ? Math.max(1, Number(ms) || 0) : 0 }); return id; };
    const cancel = (id) => { const i = timers.findIndex((x) => x.id === id); if (i >= 0) timers.splice(i, 1); };
    const fetch = (url, opts) => new Promise((resolve, reject) => fetches.push({
        url, opts,
        answer: (status, body) => resolve({ ok: status < 400, status, json: async () => body }),
        fail: () => reject(new Error('offline')),
    }));
    vm.runInContext(surfJs, vm.createContext({
        window: w, document: doc, EventSource, fetch, console,
        setTimeout: (fn, ms) => later(fn, ms, false), clearTimeout: cancel,
        setInterval: (fn, ms) => later(fn, ms, true), clearInterval: cancel,
        performance: { now: () => clock },
    }));
    const q = (sel) => doc.querySelector(sel);
    return {
        w, doc, q, sources, fetches,
        party: q('[data-sf-party]'),
        last: () => sources[sources.length - 1],
        status: () => q('[data-sf-party-status]'),
        video: () => q('[data-sf-screen] video'),
        on: () => q('.sf-ch.is-on').getAttribute('data-sf-key'),
        keys: () => [...doc.querySelectorAll('.sf-ch')].map((c) => c.getAttribute('data-sf-key')),
        click: (node) => node.dispatchEvent(new w.Event('click', { bubbles: true, cancelable: true })),
        pending: () => timers.length,
        advance(ms) {
            const end = clock + ms;
            for (;;) {
                timers.sort((a, b) => (a.at - b.at) || (a.id - b.id));
                const next = timers[0];
                if (!next || next.at > end) break;
                clock = next.at;
                if (next.every) next.at += next.every; else timers.shift();
                next.fn();
            }
            clock = end;
        },
    };
}
const settle = () => new Promise((r) => setImmediate(r));

const own = { origin: 'https://openvibe.surf', 'sec-fetch-site': 'same-origin' };

/** An EventSource-like reader: collects events and notes when the server closes the stream. */
function stream(t, path, cookie) {
    const out = { events: [], ended: false, status: 0 };
    let buffer = '';
    out.ready = new Promise((resolve, reject) => {
        out.req = http.get(`${t.base}${path}`, { headers: { cookie, accept: 'text/event-stream' } }, (res) => {
            out.status = res.statusCode;
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
                buffer += chunk;
                let at;
                while ((at = buffer.indexOf('\n\n')) >= 0) {
                    const block = buffer.slice(0, at);
                    buffer = buffer.slice(at + 2);
                    let event = 'message';
                    let data = '';
                    for (const line of block.split('\n')) {
                        if (line.startsWith('event:')) event = line.slice(6).trim();
                        else if (line.startsWith('data:')) data += line.slice(5).trim();
                    }
                    if (data) out.events.push({ event, data: JSON.parse(data) });
                }
            });
            res.on('end', () => { out.ended = true; });
            res.on('close', () => { out.ended = true; });
            resolve();
        });
        out.req.on('error', reject);
    });
    out.waitFor = async (test, what) => {
        const started = Date.now();
        while (!test()) {
            if (Date.now() - started > 3000) throw new Error(`timed out waiting for ${what}; got ${out.events.map((e) => e.event).join(', ')}`);
            await new Promise((r) => setTimeout(r, 20));
        }
    };
    out.event = (name) => out.events.find((e) => e.event === name);
    out.close = () => out.req && out.req.destroy();
    opened.push(out);
    return out;
}

const opened = [];
const closeAll = () => { for (const s of opened.splice(0)) s.close(); };

(async () => {
    const t = await boot();
    const hostCookie = t.signIn(t.network.addUser('kim'));
    const memberCookie = t.signIn(t.network.addUser('ada'));
    const made = await t.get('/watch/party', { cookie: hostCookie, method: 'POST', json: {}, headers: { ...own, accept: 'application/json' } });
    assert.strictEqual(made.status, 201, made.text);
    const path = made.json().url;
    assert.strictEqual((await t.get(path, { cookie: memberCookie })).status, 200);

    await check('a reconnecting member gets the host, members, chat link and play position back', async () => { try {
        const first = stream(t, `${path}/events`, memberCookie);
        await first.ready;
        await first.waitFor(() => first.event('state'), 'state');
        first.close();
        const cmd = { channel_key: 'clip:101', position_s: 42, playing: false, at: Date.now() };
        assert.strictEqual((await t.get(`${path}/command`, { cookie: hostCookie, method: 'POST', json: cmd, headers: own })).status, 200);
        assert.strictEqual((await t.get(`${path}/chat`, { cookie: hostCookie, method: 'POST', json: { chat_url: 'https://openvibe.chat/room/x' }, headers: own })).status, 200);
        const again = stream(t, `${path}/events`, memberCookie);
        await again.ready;
        await again.waitFor(() => again.event('state'), 'state');
        const s = again.event('state').data;
        again.close();
        assert.strictEqual(s.host, 'kim');
        assert.strictEqual(s.members, 2);
        assert.strictEqual(s.is_host, false);
        assert.strictEqual(s.chat_url, 'https://openvibe.chat/room/x');
        assert.deepStrictEqual([s.channel_key, s.position_s, s.playing, s.at], [cmd.channel_key, 42, false, cmd.at]);
    } finally { closeAll(); } });

    await check('leaving cuts off that member\'s other open streams, and a reconnect is told "left"', async () => { try {
        const tabA = stream(t, `${path}/events`, memberCookie);
        const tabB = stream(t, `${path}/events`, memberCookie);
        const hostTab = stream(t, `${path}/events`, hostCookie);
        await Promise.all([tabA.ready, tabB.ready, hostTab.ready]);
        await tabB.waitFor(() => tabB.event('state'), 'state');
        await hostTab.waitFor(() => hostTab.event('state'), 'state');
        const left = await t.get(`${path}/leave`, { cookie: memberCookie, method: 'POST', json: {}, headers: own });
        assert.strictEqual(left.status, 200, left.text);
        await tabB.waitFor(() => tabB.ended, 'the left member\'s stream to close');
        assert.deepStrictEqual(tabB.event('ended').data, { reason: 'left' });
        assert.ok(tabA.event('ended'), 'every tab of that member is told');
        await t.get(`${path}/command`, { cookie: hostCookie, method: 'POST', json: { channel_key: 'live:bo', position_s: 0, playing: true }, headers: own });
        await hostTab.waitFor(() => hostTab.event('command'), 'the host still in the party');
        assert.ok(!tabB.event('command'), 'no host command reaches a member who left');
        hostTab.close();

        const back = stream(t, `${path}/events`, memberCookie);
        await back.ready;
        await back.waitFor(() => back.ended, 'the reconnect to close');
        assert.strictEqual(back.status, 200);
        assert.deepStrictEqual(back.events.map((e) => e.event), ['ended']);
        assert.deepStrictEqual(back.event('ended').data, { reason: 'left' });
        const plain = await t.get(`${path}/events`, { cookie: memberCookie });
        assert.strictEqual(plain.status, 403, 'a non-stream client still gets the problem');
    } finally { closeAll(); } });

    // A fresh party: kim hosts, ada has joined through the page.
    const newParty = async () => {
        const res = await t.get('/watch/party', { cookie: hostCookie, method: 'POST', json: {}, headers: { ...own, accept: 'application/json' } });
        assert.strictEqual(res.status, 201, res.text);
        const url = res.json().url;
        assert.strictEqual((await t.get(url, { cookie: memberCookie })).status, 200);
        return url;
    };
    const open = async (url, cookie) => {
        const res = await t.get(url, { cookie });
        assert.strictEqual(res.status, 200, res.text);
        return browse(res.text);
    };
    const stateOf = (over) => ({ id: 'x', host: 'kim', members: 2, chat_url: null, channel_key: 'clip:101', position_s: 0, playing: false, at: Date.now(), ...over });

    await check('authoritative-role-and-clip: a reconnect takes the role and the channel Surf says, or says the clip is unavailable', async () => { try {
        const url = await newParty();

        // Surf itself sends the current role on every connect: ada, promoted while away, is told is_host: true.
        await t.get(`${url}/leave`, { cookie: hostCookie, method: 'POST', json: {}, headers: own });
        const promoted = stream(t, `${url}/events`, memberCookie);
        await promoted.ready;
        await promoted.waitFor(() => promoted.event('state'), 'state');
        assert.strictEqual(promoted.event('state').data.is_host, true);
        assert.strictEqual(promoted.event('state').data.host, 'ada');
        closeAll();

        // The page: ada opened it as a member, lost the stream, and reconnects as the host.
        const party = await newParty();
        const m = await open(party, memberCookie);
        const [prev, next] = [m.q('[data-sf-prev]'), m.q('[data-sf-next]')];
        assert.strictEqual(next.disabled, true, 'a member cannot change the channel');
        m.last().emit('open');
        m.last().fail(2);
        m.advance(30_000);
        assert.strictEqual(m.sources.length, 2, 'the page reconnected');
        m.last().emit('open');
        m.last().emit('state', stateOf({ host: 'ada', members: 1, is_host: true, channel_key: m.on() }));
        assert.strictEqual(m.party.getAttribute('data-sf-party-is-host'), '1', 'the reconnect promoted this page');
        assert.strictEqual(next.disabled, false);
        assert.strictEqual(prev.disabled, false);
        m.click(next);
        assert.ok(m.fetches.some((f) => f.url === `${party}/command`), 'the new host commands the party');

        // kim's page, demoted while away (Surf moved the host), follows the host's channel again.
        const h = await open(party, hostCookie);
        assert.ok(h.q('[data-sf-party-chat-form]') && !h.q('[data-sf-party-chat-form]').hidden);
        const other = h.keys().find((k) => k !== h.on());
        h.last().emit('open');
        h.last().emit('state', stateOf({ host: 'ada', is_host: false, channel_key: other }));
        assert.strictEqual(h.party.getAttribute('data-sf-party-is-host'), '0', 'the reconnect demoted this page');
        assert.strictEqual(h.q('[data-sf-next]').disabled, true);
        assert.strictEqual(h.q('[data-sf-party-chat-form]').hidden, true, 'no chat form for a member');
        assert.strictEqual(h.on(), other, 'the demoted page follows the host\'s channel');

        // A channel this page's guide does not have: no other clip is played at the host's position.
        const u = await open(party, memberCookie);
        const shown = u.on();
        u.video().readyState = 1;
        u.last().emit('open');
        u.last().emit('state', stateOf({ channel_key: 'clip:999', position_s: 42 }));
        assert.strictEqual(u.party.getAttribute('data-sf-party-unavailable'), 'clip:999');
        assert.strictEqual(u.video().currentTime, 0, 'the clip on screen did not take the host\'s position');
        assert.strictEqual(u.video().paused, true);
        assert.match(u.status().textContent, /not in your guide/);
        assert.strictEqual(u.status().querySelector('a').getAttribute('href'), party);
        u.last().emit('command', stateOf({ channel_key: shown, position_s: 5 }));
        assert.strictEqual(u.party.hasAttribute('data-sf-party-unavailable'), false, 'a channel in the guide is followed again');
        assert.strictEqual(u.on(), shown);

        // The same on a fresh page load: the host is on a clip the guide no longer has.
        assert.strictEqual((await t.get(`${party}/command`, { cookie: hostCookie, method: 'POST', json: { channel_key: 'clip:999', position_s: 42, playing: false }, headers: own })).status, 200);
        const late = await open(party, memberCookie);
        assert.strictEqual(late.party.getAttribute('data-sf-party-unavailable'), 'clip:999', 'a page opened later says so too');
        assert.strictEqual(late.video().paused, true);
    } finally { closeAll(); } });

    await check('terminal-fence: after `ended` the next step stays, and nothing stale lands', async () => { try {
        const party = await newParty();
        const m = await open(party, memberCookie);
        m.last().emit('open');
        m.last().emit('state', stateOf({ channel_key: m.on() }));
        m.last().emit('command', stateOf({ channel_key: m.on(), position_s: 50 }));   // waits for the video's metadata
        const v = m.video();
        const source = m.last();
        source.emit('ended', { reason: 'left' });
        const cta = () => [m.status().textContent, (m.status().querySelector('a') || { getAttribute: () => null }).getAttribute('href')];
        assert.deepStrictEqual(cta(), ['You left this party. Rejoin', party]);
        assert.strictEqual(m.party.getAttribute('data-sf-party-ended'), 'left');
        assert.strictEqual(source.readyState, 2, 'the stream is closed');
        v.readyState = 1;
        v.dispatchEvent(new m.w.Event('loadedmetadata'));
        assert.strictEqual(v.currentTime, 0, 'a seek queued before the end does not land');
        const other = m.keys().find((k) => k !== m.on());
        m.click(m.q(`.sf-ch[data-sf-key="${other}"] .sf-ch-link`));
        assert.deepStrictEqual(cta(), ['You left this party. Rejoin', party], 'a guide tap keeps the next step');
        assert.strictEqual(m.on(), other, 'the TV is this page\'s own again');
        m.advance(120_000);
        assert.strictEqual(m.sources.length, 1, 'no reconnect after the end');

        const h = await open(party, hostCookie);
        h.last().emit('open');
        h.last().emit('state', stateOf({ is_host: true, channel_key: h.on() }));
        h.click(h.q('[data-sf-next]'));
        const form = h.q('[data-sf-party-chat-form]');
        form.querySelector('input').value = 'https://openvibe.chat/room/late';
        form.dispatchEvent(new h.w.Event('submit', { cancelable: true }));
        const [cmd, chat] = [h.fetches.find((f) => f.url.endsWith('/command')), h.fetches.find((f) => f.url.endsWith('/chat'))];
        assert.ok(cmd && chat, 'a command and a chat link are in flight');
        h.last().emit('ended', { reason: 'ended' });
        cmd.fail();
        chat.answer(200, { ok: true, chat_url: 'https://openvibe.chat/room/late' });
        await settle(); await settle();
        assert.strictEqual(h.status().textContent, 'This party has ended: a restart or 30 quiet minutes ends a party. Start a new one');
        assert.strictEqual(h.status().querySelector('a').getAttribute('href'), '/watch');
        assert.ok(!h.q('[data-sf-party-chat] a'), 'a late Chat answer does not link a room');
        assert.strictEqual(form.hidden, true, 'the chat form is gone');
        const sent = h.fetches.length;
        form.dispatchEvent(new h.w.Event('submit', { cancelable: true }));
        h.click(h.q('[data-sf-next]'));
        assert.strictEqual(h.fetches.length, sent, 'nothing is sent to an ended party');
    } finally { closeAll(); } });

    await check('transport-lifecycle: every error counts against bounded retries; a detached TV stops for good', async () => { try {
        const party = await newParty();
        const m = await open(party, memberCookie);
        // The connection keeps failing while it is connecting (the browser would retry on its own forever).
        for (let i = 0; i < 20; i++) { m.last().fail(0); m.advance(30_000); }
        assert.match(m.status().textContent, /not answering\. Reload/);
        assert.ok(m.sources.length <= 9, `at most 8 retries, not ${m.sources.length}`);
        assert.ok(m.sources.every((s) => s.readyState === 2), 'every stream the page gave up is closed');
        const tried = m.sources.length;
        m.advance(600_000);
        assert.strictEqual(m.sources.length, tried, 'no retry after giving up');

        // A CLOSED stream queued a retry, then the TV left the page (a Boost navigation).
        const d = await open(party, memberCookie);
        d.last().emit('open');
        d.last().fail(2);
        d.q('[data-sf-tv]').remove();
        d.advance(120_000);
        assert.strictEqual(d.sources.length, 1, 'the queued retry did not open a stream for a page that is gone');
        assert.strictEqual(d.pending(), 0, 'no timer is left running');

        // A connecting stream errors after the TV left: it is closed, nothing is queued.
        const c = await open(party, memberCookie);
        c.q('[data-sf-tv]').remove();
        c.last().fail(0);
        assert.strictEqual(c.last().readyState, 2);
        c.advance(120_000);
        assert.strictEqual(c.sources.length, 1);
        assert.strictEqual(c.pending(), 0);
    } finally { closeAll(); } });

    await check('waiting-for-host: `waiting` keeps "Waiting for the host" and asks every 5 s without using up the 8 tries', async () => { try {
        const party = await newParty();
        const m = await open(party, memberCookie);
        const waiting = /^Surf restarted\. Waiting for the host to come back…$/;
        m.last().emit('open');
        m.last().emit('state', stateOf({ channel_key: m.on() }));
        m.last().fail(2);                   // Surf went away
        m.advance(30_000);
        assert.strictEqual(m.sources.length, 2);
        // Surf is back but the host is not: each stream says `waiting` once and Surf closes it.
        for (let i = 0; i < 20; i++) {
            const s = m.last();
            s.emit('open');
            if (i) assert.match(m.status().textContent, waiting, `connect ${i} keeps the words while it opens`);
            s.emit('waiting', { reason: 'restart' });
            assert.match(m.status().textContent, waiting);
            assert.strictEqual(m.status().classList.contains('is-bad'), false, 'waiting is not an error');
            s.fail(0);                      // the browser would reconnect on its own; the page closes it and asks itself
            assert.strictEqual(s.readyState, 2);
            assert.match(m.status().textContent, waiting, `close ${i} keeps the words`);
            const before = m.sources.length;
            m.advance(4_999);
            assert.strictEqual(m.sources.length, before, 'not sooner than 5 s');
            m.advance(1);
            assert.strictEqual(m.sources.length, before + 1, 'again after 5 s');
        }
        // 20 waits later the 8 tries are all there: a Surf that stops answering still gets 8 retries, then "Reload".
        const tried = m.sources.length;
        for (let i = 0; i < 8; i++) { m.last().fail(0); m.advance(30_000); }
        assert.strictEqual(m.sources.length, tried + 8, 'all 8 retries were left');
        assert.match(m.status().textContent, /^Reconnecting/);
        m.last().fail(0);
        assert.match(m.status().textContent, /not answering\. Reload/);

        // The host brings the party back: the page follows again, and a later error counts as a try once more.
        const b = await open(party, memberCookie);
        b.last().emit('open');
        b.last().emit('waiting', { reason: 'restart' });
        b.last().fail(0);
        b.advance(5_000);
        b.last().emit('open');
        b.last().emit('state', stateOf({ channel_key: b.on() }));
        assert.strictEqual(b.status().textContent, 'Following the host.');
        b.last().fail(2);
        assert.match(b.status().textContent, /^Reconnecting/, 'no longer waiting: an error is a try again');
        b.advance(2_000);
        b.last().emit('open');
        assert.strictEqual(b.status().textContent, 'Following the host.', 'a plain reconnect says so again');

        // Waiting is bounded too (Surf says `ended` long before), and a TV that left stops its queued ask.
        const w = await open(party, memberCookie);
        for (let i = 0; i <= 180; i++) { w.last().emit('open'); w.last().emit('waiting', {}); w.last().fail(0); w.advance(5_000); }
        assert.match(w.status().textContent, /host has not come back\. Reload/);
        const asked = w.sources.length;
        w.advance(600_000);
        assert.strictEqual(w.sources.length, asked, 'no ask after giving up');
        const d = await open(party, memberCookie);
        d.last().emit('open');
        d.last().emit('waiting', {});
        d.last().fail(0);
        d.q('[data-sf-tv]').remove();
        d.advance(60_000);
        assert.strictEqual(d.sources.length, 1, 'a TV that left asks nothing more');
        assert.strictEqual(d.pending(), 0);
    } finally { closeAll(); } });

    await check('after a restart the stream says the party ended instead of failing silently', async () => { try {
        t.ctx.parties.clear();
        const back = stream(t, `${path}/events`, hostCookie);
        await back.ready;
        await back.waitFor(() => back.ended, 'the stream to close');
        assert.deepStrictEqual(back.events, [{ event: 'ended', data: { reason: 'ended' } }]);
        const plain = await t.get(`${path}/events`, { cookie: hostCookie });
        assert.strictEqual(plain.status, 404);
        const page = await t.get(path, { cookie: hostCookie });
        assert.strictEqual(page.status, 404);
        assert.match(page.text, /A restart or 30 quiet minutes ends a party/);
        const signedOut = stream(t, `${path}/events`, '');
        await signedOut.ready;
        await signedOut.waitFor(() => signedOut.ended, 'the stream to close');
        assert.deepStrictEqual(signedOut.event('ended').data, { reason: 'ended' });
    } finally { closeAll(); } });

    await t.close();
    done();
})().catch((err) => { console.error(err); process.exit(1); });
