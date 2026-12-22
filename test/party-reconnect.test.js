'use strict';
/**
 * Watch together across a reconnect: a stream that reconnects gets the host, members, chat link and position back;
 * leaving cuts off that person's other open streams (a share they gave up is not resumed); and a browser whose party
 * is gone (a restart) or who left is told so with one `ended` event instead of reconnecting forever.
 */
const assert = require('assert');
const http = require('http');
const { boot, check, done } = require('./helpers/boot');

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
