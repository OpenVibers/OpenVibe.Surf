'use strict';
/**
 * Watch together through a brief restart (SURF_PARTY_RESUME_KEY): the host's sealed ticket brings the party back with
 * its host, chat link and play position, the members' tickets bring them back into it, and a member who arrives first
 * is told to wait. Nothing comes back without the key, for someone who left, for another person, after the window, or
 * for a party that ended while Surf kept running.
 *
 * "A restart" is a second Surf (same key, same Network subjects) booted after the first.
 */
const assert = require('assert');
const http = require('http');
const { boot, check, done } = require('./helpers/boot');

const KEY = 'resume-key-for-tests-only-0123456789abcdef';
const own = { origin: 'https://openvibe.surf', 'sec-fetch-site': 'same-origin', accept: 'application/json' };

/** The surf_party value a response set ('' when it was cleared, null when untouched). */
function ticketOf(res) {
    const line = res.headers.getSetCookie().find((c) => c.startsWith('surf_party='));
    return line == null ? null : decodeURIComponent(line.slice('surf_party='.length).split(';')[0]);
}

/** Reads one SSE answer until the server closes it, or until `until` sees what it waits for. */
function events(t, path, cookie, until = () => false) {
    return new Promise((resolve, reject) => {
        const out = [];
        let buffer = '';
        const req = http.get(`${t.base}${path}`, { headers: { cookie, accept: 'text/event-stream' } }, (res) => {
            res.setEncoding('utf8');
            const finish = () => { req.destroy(); resolve(out); };
            res.on('data', (chunk) => {
                buffer += chunk;
                let at;
                while ((at = buffer.indexOf('\n\n')) >= 0) {
                    const block = buffer.slice(0, at);
                    buffer = buffer.slice(at + 2);
                    const ev = /^event: (.+)$/m.exec(block);
                    const data = /^data: (.+)$/m.exec(block);
                    if (ev && data) out.push({ event: ev[1], data: JSON.parse(data[1]) });
                }
                if (until(out)) finish();
            });
            res.on('end', finish);
        });
        req.on('error', reject);
        setTimeout(() => { req.destroy(); resolve(out); }, 3000);
    });
}
const hasState = (out) => out.some((e) => e.event === 'state');

(async () => {
    const env = { SURF_PARTY_RESUME_KEY: KEY };

    await check('off by default: no resume ticket is handed out without the key', async () => {
        const t = await boot();
        try {
            const res = await t.get('/watch/party', { as: t.network.addUser('kim'), method: 'POST', json: {}, headers: own });
            assert.strictEqual(res.status, 201, res.text);
            assert.strictEqual(ticketOf(res), null);
            const page = await t.get(res.json().url, { as: t.network.addUser('ada') });
            assert.strictEqual(page.headers.getSetCookie().length, 0);
            assert.doesNotMatch(page.text, /data-sf-party-resume/, 'the page renews no ticket');
            const renew = await t.get(`${res.json().url}/ticket`, { as: t.network.addUser('kim'), method: 'POST', headers: own });
            assert.strictEqual(renew.status, 404);
            assert.strictEqual(ticketOf(renew), null);
        } finally { await t.close(); }
    });

    // Before the restart: kim hosts two parties; ada joined the first; bob joined and left it.
    const a = await boot({ env });
    const [kim, ada, bob, carl] = ['kim', 'ada', 'bob', 'carl'].map((n) => a.network.addUser(n));
    const made = await a.get('/watch/party', { as: kim, method: 'POST', json: {}, headers: own });
    const path = made.json().url;
    const page = await a.get(path, { as: ada });
    assert.strictEqual(page.status, 200);
    assert.match(page.text, /data-sf-party-resume="120000"/, 'the page renews its ticket every 2 minutes');
    const adaTicket = ticketOf(page);
    assert.ok(adaTicket && !adaTicket.includes(ada.subject), 'a sealed ticket, no subject in sight');
    assert.match(page.headers.getSetCookie().find((c) => c.startsWith('surf_party=')), /Path=\/watch\/p\/[\w-]+; .*HttpOnly; SameSite=Strict/);
    assert.ok(ticketOf(await a.get(path, { as: bob })));
    const left = await a.get(`${path}/leave`, { as: bob, method: 'POST', json: {}, headers: own });
    assert.strictEqual(ticketOf(left), '', 'leaving deletes the ticket');
    const cmd = { channel_key: 'clip:101', position_s: 42, playing: false, at: a.clock.t };
    assert.strictEqual((await a.get(`${path}/command`, { as: kim, method: 'POST', json: cmd, headers: own })).status, 200);
    const chat = await a.get(`${path}/chat`, { as: kim, method: 'POST', json: { chat_url: 'https://openvibe.chat/room/x' }, headers: own });
    const kimTicket = ticketOf(chat);
    assert.ok(kimTicket);
    const other = await a.get('/watch/party', { as: kim, method: 'POST', json: {}, headers: own });
    const otherPath = other.json().url;
    const otherTicket = ticketOf(other);

    await check('a party that ended while Surf kept running is not revived by a ticket', async () => {
        a.ctx.parties.clear();
        const out = await events(a, `${path}/events`, `${a.signIn(kim)}; surf_party=${kimTicket}`);
        assert.deepStrictEqual(out, [{ event: 'ended', data: { reason: 'ended' } }]);
    });
    await a.close();

    // The restart: a new Surf with the same key; the Network knows the same people.
    const b = await boot({ env });
    b.clock.t += 60_000;
    const as = (u, ticket) => {
        const same = b.network.addUser(u.username);
        same.subject = u.subject;
        return `${b.signIn(same)}${ticket ? `; surf_party=${ticket}` : ''}`;
    };

    await check('a member who comes back before the host is told to wait', async () => {
        const out = await events(b, `${path}/events`, as(ada, adaTicket));
        assert.deepStrictEqual(out, [{ event: 'waiting', data: { reason: 'restart' } }]);
        const res = await b.get(path, { cookie: as(ada, adaTicket) });
        assert.strictEqual(res.status, 503);
        assert.match(res.text, /Waiting for the host/);
    });

    await check('another person, or a ticket made for another party, brings nothing back', async () => {
        assert.deepStrictEqual(await events(b, `${path}/events`, as(carl, kimTicket)), [{ event: 'ended', data: { reason: 'ended' } }]);
        assert.deepStrictEqual(await events(b, `${otherPath}/events`, as(kim, kimTicket)), [{ event: 'ended', data: { reason: 'ended' } }]);
        assert.strictEqual(b.ctx.parties.size, 0);
    });

    await check('the host\'s ticket brings back the host, chat link and position; members come back into it', async () => {
        const host = await events(b, `${path}/events`, as(kim, kimTicket), hasState);
        const s = host.find((e) => e.event === 'state').data;
        assert.strictEqual(s.host, 'kim');
        assert.strictEqual(s.is_host, true);
        assert.strictEqual(s.chat_url, 'https://openvibe.chat/room/x');
        assert.deepStrictEqual([s.channel_key, s.position_s, s.playing, s.at], ['clip:101', 42, false, cmd.at]);
        const member = await events(b, `${path}/events`, as(ada, adaTicket), hasState);
        const m = member.find((e) => e.event === 'state').data;
        assert.strictEqual(m.is_host, false);
        assert.strictEqual(m.members, 2);
        assert.strictEqual(m.position_s, 42);
    });

    await check('someone who left before the restart is not resumed', async () => {
        const out = await events(b, `${path}/events`, as(bob));
        assert.deepStrictEqual(out, [{ event: 'ended', data: { reason: 'left' } }]);
        assert.strictEqual(b.ctx.parties.get(path.split('/').pop()).members.size, 2);
    });

    await check('after the 10-minute window a ticket brings nothing back', async () => {
        b.clock.t += 11 * 60_000;
        const out = await events(b, `${otherPath}/events`, as(kim, otherTicket));
        assert.deepStrictEqual(out, [{ event: 'ended', data: { reason: 'ended' } }]);
    });

    await b.close();

    // ── Later restarts, a promoted host, a host on two devices, odd ids ──
    const restart = async (at) => {
        const t = await boot({ env, at });
        t.as = (u, ticket) => {
            const same = t.network.addUser(u.username);
            same.subject = u.subject;
            return `${t.signIn(same)}${ticket ? `; surf_party=${ticket}` : ''}`;
        };
        return t;
    };
    const T0 = Date.now() - 6 * 60 * 60_000;
    const c = await restart(T0);
    const [dan, eve, fay] = ['dan', 'eve', 'fay'].map((n) => c.network.addUser(n));
    const quiet = await c.get('/watch/party', { as: dan, method: 'POST', json: {}, headers: own });
    const quietPath = quiet.json().url;
    const quietTicket = ticketOf(quiet);
    // dan hosts on two devices; on the first he leaves, so eve is promoted and her page renews her ticket.
    const two = await c.get('/watch/party', { as: dan, method: 'POST', json: {}, headers: own });
    const twoPath = two.json().url;
    const danOtherDevice = ticketOf(two);
    const eveMember = ticketOf(await c.get(twoPath, { as: eve }));
    // fay joins after eve, so eve is the one promoted (with equal join times the random subjects would decide).
    c.clock.t += 1000;
    assert.ok(ticketOf(await c.get(twoPath, { as: fay })));
    c.clock.t += 1000;
    assert.strictEqual((await c.get(`${twoPath}/leave`, { as: dan, method: 'POST', json: {}, headers: own })).status, 200);

    await check('a page renews its ticket only from this site, signed in, and only while its person is in the party', async () => {
        assert.strictEqual((await c.get(`${twoPath}/ticket`, { as: eve, method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
        assert.strictEqual((await c.get(`${twoPath}/ticket`, { method: 'POST', headers: own })).status, 401);
        const gone = await c.get(`${quietPath.replace(/[\w-]{6}$/, 'zzzzzz')}/ticket`, { as: eve, method: 'POST', headers: own });
        assert.strictEqual(gone.status, 404);
        assert.strictEqual(ticketOf(gone), null, 'a party that is not (yet) here leaves the ticket alone');
        const left = await c.get(`${twoPath}/ticket`, { as: dan, method: 'POST', headers: own });
        assert.strictEqual(left.status, 403);
        assert.strictEqual(ticketOf(left), '', 'someone who left loses the ticket on this device too');
    });

    const renewed = await c.get(`${twoPath}/ticket`, { as: eve, method: 'POST', headers: own });
    assert.strictEqual(renewed.status, 204);
    const eveHost = ticketOf(renewed);
    assert.ok(eveHost && eveHost !== eveMember);
    c.clock.t += 1000;
    const eveCmd = { channel_key: 'clip:102', position_s: 7, playing: false, at: c.clock.t };
    const cmdRes = await c.get(`${twoPath}/command`, { as: eve, method: 'POST', json: eveCmd, headers: own });
    assert.strictEqual(cmdRes.status, 200, cmdRes.text);
    const eveLatest = ticketOf(cmdRes);

    await check('leaving a party with an id that could never be one is a 404, not a server error', async () => {
        const res = await c.get('/watch/p/a%3Bb/leave', { as: eve, method: 'POST', json: {}, headers: own });
        assert.strictEqual(res.status, 404, res.text);
        assert.strictEqual(ticketOf(res), null);
    });
    await c.close();

    // A restart a minute later.
    const d = await restart(T0 + 60_000);
    await check('a host promoted before the restart brings the party back with their own play state', async () => {
        const out = await events(d, `${twoPath}/events`, d.as(eve, eveHost), hasState);
        const s = out.find((e) => e.event === 'state');
        assert.ok(s, JSON.stringify(out));
        assert.strictEqual(s.data.is_host, true);
        assert.strictEqual(s.data.host, 'eve');
        d.ctx.parties.clear();
    });
    await check('the host who left on one device does not take the party back with the ticket on another', async () => {
        // dan's other device is first back and brings the party up with him as host; eve, the later host, takes it.
        const first = await events(d, `${twoPath}/events`, d.as(dan, danOtherDevice), hasState);
        assert.strictEqual(first.find((e) => e.event === 'state').data.is_host, true);
        const out = await events(d, `${twoPath}/events`, d.as(eve, eveLatest), hasState);
        const s = out.find((e) => e.event === 'state').data;
        assert.strictEqual(s.is_host, true);
        assert.strictEqual(s.host, 'eve');
        assert.deepStrictEqual([s.channel_key, s.position_s, s.playing], ['clip:102', 7, false]);
        const page = await d.get(twoPath, { cookie: d.as(fay) });
        assert.match(page.text, /host <b data-sf-party-host-name>eve<\/b>/);
        // An older host ticket than the present host's changes nothing.
        await events(d, `${twoPath}/events`, d.as(dan, danOtherDevice), hasState);
        assert.strictEqual(d.ctx.parties.get(twoPath.split('/').pop()).hostName, 'eve');
    });
    // Nobody comes back to dan's quiet party within the window: it has ended.
    d.clock.t += 11 * 60_000;
    assert.deepStrictEqual(await events(d, `${quietPath}/events`, d.as(dan, quietTicket)), [{ event: 'ended', data: { reason: 'ended' } }]);
    await d.close();

    // Another restart two hours later.
    const e = await restart(T0 + 2 * 60 * 60_000);
    await check('a party whose window passed in an earlier restart does not come back in a later one', async () => {
        const out = await events(e, `${quietPath}/events`, e.as(dan, quietTicket), hasState);
        assert.deepStrictEqual(out, [{ event: 'ended', data: { reason: 'ended' } }]);
        const res = await e.get(quietPath, { cookie: e.as(dan, quietTicket) });
        assert.strictEqual(res.status, 404);
        assert.strictEqual(e.ctx.parties.size, 0);
    });
    await e.close();
    done();
})().catch((err) => { console.error(err); process.exit(1); });
