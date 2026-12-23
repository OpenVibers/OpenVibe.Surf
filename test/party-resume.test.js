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
            assert.strictEqual((await t.get(res.json().url, { as: t.network.addUser('ada') })).headers.getSetCookie().length, 0);
        } finally { await t.close(); }
    });

    // Before the restart: kim hosts two parties; ada joined the first; bob joined and left it.
    const a = await boot({ env });
    const [kim, ada, bob, carl] = ['kim', 'ada', 'bob', 'carl'].map((n) => a.network.addUser(n));
    const made = await a.get('/watch/party', { as: kim, method: 'POST', json: {}, headers: own });
    const path = made.json().url;
    const page = await a.get(path, { as: ada });
    assert.strictEqual(page.status, 200);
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
    done();
})().catch((err) => { console.error(err); process.exit(1); });
