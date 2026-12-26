'use strict';
/**
 * Watch-party resume (SURF_PARTY_RESUME_KEY) after the restart: a resume ticket never brings back someone who left in
 * this process (on another device, or while the party was not back yet), the page's ticket renewal never deletes a
 * ticket that still counts, and a full Surf says so instead of "the party has ended".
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

/** One SSE answer: the events until the server closes it, or until `until` sees what it waits for. */
function events(t, path, cookie, until = () => false) {
    return new Promise((resolve, reject) => {
        const out = [];
        let buffer = '';
        let timer = null;
        const req = http.get(`${t.base}${path}`, { headers: { cookie, accept: 'text/event-stream' } }, (res) => {
            res.setEncoding('utf8');
            const finish = () => { clearTimeout(timer); req.destroy(); resolve({ status: res.statusCode, out }); };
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
        // A stream that stays open without the awaited event is answered by what it sent so far.
        timer = setTimeout(() => { req.destroy(); resolve({ status: 0, out }); }, 3000);
    });
}
const hasState = (out) => out.some((e) => e.event === 'state');

(async () => {
    const env = { SURF_PARTY_RESUME_KEY: KEY };

    // Before the restart: kim hosts; ada watches on her laptop and on her phone (the same ticket on both).
    const a = await boot({ env });
    const [kim, ada, bob] = ['kim', 'ada', 'bob'].map((n) => a.network.addUser(n));
    const made = await a.get('/watch/party', { as: kim, method: 'POST', json: {}, headers: own });
    const path = made.json().url;
    const id = path.split('/').pop();
    const kimTicket = ticketOf(made);
    const adaTicket = ticketOf(await a.get(path, { as: ada }));
    const bobTicket = ticketOf(await a.get(path, { as: bob }));
    assert.ok(kimTicket && adaTicket && bobTicket);
    await a.close();

    const b = await boot({ env, at: a.clock.t + 60_000 });
    const as = (u, ticket) => {
        const same = b.network.addUser(u.username);
        same.subject = u.subject;
        return `${b.signIn(same)}${ticket ? `; surf_party=${ticket}` : ''}`;
    };

    await check('someone who left before the host was back is not brought in by the ticket on another device', async () => {
        // bob is back first, waits, and gives up on his laptop; his phone still holds the ticket.
        assert.deepStrictEqual((await events(b, `${path}/events`, as(bob, bobTicket))).out, [{ event: 'waiting', data: { reason: 'restart' } }]);
        const left = await b.get(`${path}/leave`, { cookie: as(bob, bobTicket), method: 'POST', json: {}, headers: own });
        assert.strictEqual(left.status, 404);
        assert.strictEqual(ticketOf(left), '');
        const host = await events(b, `${path}/events`, as(kim, kimTicket), hasState);
        assert.ok(hasState(host.out), JSON.stringify(host));
        const phone = await events(b, `${path}/events`, as(bob, bobTicket), hasState);
        assert.deepStrictEqual(phone.out, [{ event: 'ended', data: { reason: 'left' } }]);
        assert.strictEqual(b.ctx.parties.get(id).members.has(bob.subject), false);
    });

    await check('a renewal before the stream is back keeps a ticket that still counts and brings its person back', async () => {
        const renew = await b.get(`${path}/ticket`, { cookie: as(ada, adaTicket), method: 'POST', headers: own });
        assert.strictEqual(renew.status, 204, renew.text);
        assert.ok(ticketOf(renew), 'a fresh ticket, not a deleted one');
        assert.strictEqual(b.ctx.parties.get(id).members.size, 2);
    });

    await check('someone who left after coming back is not brought in again by the ticket on another device', async () => {
        // ada's laptop came back (the renewal above) and leaves; her phone reconnects with the ticket from before.
        const left = await b.get(`${path}/leave`, { cookie: as(ada), method: 'POST', json: {}, headers: own });
        assert.strictEqual(left.status, 200, left.text);
        const phone = await events(b, `${path}/events`, as(ada, adaTicket), hasState);
        assert.deepStrictEqual(phone.out, [{ event: 'ended', data: { reason: 'left' } }]);
        const renew = await b.get(`${path}/ticket`, { cookie: as(ada, adaTicket), method: 'POST', headers: own });
        assert.strictEqual(renew.status, 403);
        assert.strictEqual(b.ctx.parties.get(id).members.has(ada.subject), false);
        // Opening the party page is still joining it, as always.
        assert.strictEqual((await b.get(path, { cookie: as(ada, adaTicket) })).status, 200);
        assert.strictEqual(b.ctx.parties.get(id).members.has(ada.subject), true);
    });
    await b.close();

    await check('a Surf that is full says so to the returning host instead of "the party has ended"', async () => {
        const c = await boot({ env: { ...env, SURF_PARTY_MAX: '1' }, at: a.clock.t + 60_000 });
        try {
            const same = (u) => { const x = c.network.addUser(u.username); x.subject = u.subject; return x; };
            const fresh = await c.get('/watch/party', { as: c.network.addUser('zed'), method: 'POST', json: {}, headers: own });
            assert.strictEqual(fresh.status, 201, fresh.text);
            const cookie = `${c.signIn(same(kim))}; surf_party=${kimTicket}`;
            const page = await c.get(path, { cookie, headers: { accept: 'application/json' } });
            assert.strictEqual(page.status, 429, page.text);
            const stream = await events(c, `${path}/events`, cookie);
            assert.strictEqual(stream.status, 429);
            assert.ok(!stream.out.some((e) => e.event === 'ended'), JSON.stringify(stream));
            // The cap frees: the same ticket brings the party back.
            c.ctx.parties.clear();
            const back = await events(c, `${path}/events`, cookie, hasState);
            assert.ok(hasState(back.out), JSON.stringify(back));
        } finally { await c.close(); }
    });
    done();
})().catch((err) => { console.error(err); process.exit(1); });
