'use strict';

/**
 * Watch together through a brief restart (off unless SURF_PARTY_RESUME_KEY is set).
 *
 * Surf keeps nothing durable. Instead each member's own browser keeps a sealed ticket for one party, in an httpOnly,
 * SameSite=Strict cookie scoped to `/watch/p/<id>`: the member's key and name, and for the host also the chat link and
 * the last play state. Only Surf can read or make one (AES-256-GCM under the key). A page in a party renews its ticket
 * every REFRESH_MS (and when its role changes), so the ticket always says who hosts now. A ticket is honoured only when
 * it was made before this process started, at most TICKET_FRESH_MS before it, and is used within RESUME_WINDOW_MS of
 * the start: it brings a party back after a brief restart, and never revives one that ended while Surf was running,
 * nor one whose window passed in an earlier restart (nobody renewed its tickets since). Leaving deletes the ticket, so
 * a share given up is not resumed; and since a person's other devices may still hold one, leaving within the window
 * also revokes this person's tickets for that party in this process (memory only, gone with the window).
 */
const crypto = require('crypto');
const { personOf, ID_RE } = require('./party');

const COOKIE = 'surf_party';
const RESUME_WINDOW_MS = 10 * 60 * 1000;
const REFRESH_MS = 2 * 60 * 1000;
// The last renewal before the stop, plus a restart of at most RESUME_WINDOW_MS.
const TICKET_FRESH_MS = RESUME_WINDOW_MS + REFRESH_MS;
const TICKET_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const AAD = Buffer.from('openvibe.surf party resume v1');
// Leaves remembered during the window. Past this many, no ticket counts any more (resume is off, never wrong).
const MAX_REVOKED = 20000;

function createResume({ key = '', now = () => Date.now(), secure = true } = {}) {
    const secret = String(key || '');
    const enabled = secret.length >= 32;
    const aesKey = enabled ? crypto.createHash('sha256').update(`surf-party-resume|${secret}`).digest() : null;
    const bootAt = now();
    const pathOf = (id) => `/watch/p/${id}`;
    const keyOf = (viewer) => { try { return personOf(viewer).key; } catch { return null; } };
    const within = () => now() - bootAt <= RESUME_WINDOW_MS;
    // `<party id> <person key>` of everyone who left a party since this process started (only while tickets count).
    let revoked = new Set();
    let overflow = false;

    function seal(value) {
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
        cipher.setAAD(AAD);
        const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
        return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
    }

    function unseal(text) {
        try {
            const raw = Buffer.from(String(text), 'base64url');
            if (raw.length < 29 || raw.length > 3000) return null;
            const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, raw.subarray(0, 12));
            decipher.setAAD(AAD);
            decipher.setAuthTag(raw.subarray(12, 28));
            const out = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
            return out && typeof out === 'object' ? out : null;
        } catch { return null; }
    }

    /** Give this person a fresh ticket for the party (on the page, each stream, each host write). */
    function remember(res, party, viewer) {
        const k = keyOf(viewer);
        const member = k && party.members.get(k);
        if (!enabled || !member) return;
        const ticket = { v: 1, p: party.id, k, n: member.name, iat: now() };
        if (party.hostId === k) {
            Object.assign(ticket, { h: 1, hs: party.hostSince, c: party.chatUrl, s: party.state, ca: party.createdAt });
        }
        res.cookie(COOKIE, seal(ticket), {
            path: pathOf(party.id), httpOnly: true, sameSite: 'strict', secure, maxAge: TICKET_MAX_AGE_MS,
        });
    }

    function forget(res, id) {
        if (enabled && ID_RE.test(String(id))) res.clearCookie(COOKIE, { path: pathOf(id), httpOnly: true, sameSite: 'strict', secure });
    }

    /**
     * This person left party `id` here: no ticket of theirs for it (on any device) brings them back into it again. Only
     * needed while tickets count; after the window the memory is let go.
     */
    function revoke(id, viewer) {
        const k = keyOf(viewer);
        if (!enabled || !k || !ID_RE.test(String(id))) return;
        if (!within()) { revoked = new Set(); return; }
        if (revoked.size >= MAX_REVOKED) { overflow = true; return; }
        revoked.add(`${id} ${k}`);
    }

    /** This person's ticket for party `id`, when it may still bring them back after the restart; else null. */
    function read(req, id, viewer) {
        if (!enabled || overflow) return null;
        if (!within()) { if (revoked.size) revoked = new Set(); return null; }
        const raw = req.cookies && req.cookies[COOKIE];
        const ticket = raw ? unseal(raw) : null;
        if (!ticket || ticket.v !== 1 || ticket.p !== String(id) || !ticket.k || ticket.k !== keyOf(viewer)) return null;
        if (revoked.has(`${ticket.p} ${ticket.k}`)) return null;
        if (typeof ticket.iat !== 'number' || ticket.iat >= bootAt || bootAt - ticket.iat > TICKET_FRESH_MS) return null;
        return ticket;
    }

    return { enabled, bootAt, refreshMs: enabled ? REFRESH_MS : 0, remember, forget, revoke, read };
}

module.exports = { createResume, COOKIE, MAX_REVOKED, RESUME_WINDOW_MS, REFRESH_MS, TICKET_FRESH_MS, TICKET_MAX_AGE_MS };
