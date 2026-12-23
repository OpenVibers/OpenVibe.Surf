'use strict';

/**
 * Starting soon: the streams OpenVibe.Today has on its public schedule for the next day, beside the Watch guide.
 *
 *   GET {OV_TODAY_INTERNAL_URL}/api/v1/events?from=&to=&limit=50   → { events: [...] }  (public, not cancelled)
 *
 * Today is the one schedule for the network, so Surf keeps nothing of its own: an entry is a Today event of kind
 * `stream` whose status is still `scheduled`. Cancelled, live and done events are left out (a stream that went live
 * is in the guide already). Nothing here plays: an entry links to its Today page, where Remind me lives.
 *
 * Off unless SURF_WATCH_SOON=1. The raw answer is cached 60 s (Today's own max-age), but what counts as "soon" and
 * the "Starts in …" words are worked out again on every read, so a cached entry that has started is gone. A Today
 * that fails, times out or answers without a list is `unavailable`, never an empty schedule, and is not cached.
 */
const LATE_MS = 15 * 60_000;      // a stream a little late still shows, as "Due now"
const AHEAD_MS = 24 * 60 * 60_000;
const MAX = 8;
const CACHE_MS = 60_000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const CHANNEL = /^[A-Za-z0-9_.-]{1,64}$/;

const clean = (v, max) => {
    const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
};

/** 25 min ahead → "Starts in 25 min"; 3 h → "Starts in 3 h"; started, up to 15 min ago → "Due now". */
function startsIn(ms) {
    if (ms <= 60_000) return 'Due now';
    const min = Math.round(ms / 60_000);
    if (min < 60) return `Starts in ${min} min`;
    return `Starts in ${Math.round(min / 60)} h`;
}

function createSoon({ config, fetchImpl = globalThis.fetch, log = console, now = () => Date.now() }) {
    const on = config.watchSoon === true;
    const timeout = config.watchSourceTimeoutMs || 2000;
    let cached = null;      // { at, events }
    let inflight = null;    // one Today call at a time; a second reader waits for the same answer

    async function load() {
        const t = now();
        const q = new URLSearchParams({ from: new Date(t - LATE_MS).toISOString(), to: new Date(t + AHEAD_MS).toISOString(), limit: '50' });
        const res = await fetchImpl(`${config.todayInternalUrl}/api/v1/events?${q}`, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(timeout),
        });
        if (!res.ok) throw new Error(`OpenVibe.Today answered ${res.status}`);
        let data = null;
        try { data = await res.json(); } catch { data = null; }
        if (!data || !Array.isArray(data.events)) throw new Error('OpenVibe.Today answered without a list');
        return data.events;
    }

    function shape(events, t) {
        const out = [];
        for (const e of events) {
            if (!e || typeof e !== 'object' || e.kind !== 'stream' || e.status !== 'scheduled' || e.visibility !== 'public') continue;
            if (typeof e.id !== 'string' || !ID.test(e.id)) continue;
            const channel = typeof e.channel === 'string' && CHANNEL.test(e.channel) ? e.channel : null;
            if (!channel) continue;
            const at = Date.parse(String(e.starts_at || ''));
            if (!Number.isFinite(at) || at < t - LATE_MS || at > t + AHEAD_MS) continue;
            out.push({
                key: `soon:${e.id}`,
                kind: 'soon',
                title: clean(e.title, 120) || 'A stream',
                channel: { username: channel },
                starts_at: new Date(at).toISOString(),
                page: `${config.todayPublicUrl}/e/${encodeURIComponent(e.id)}`,
                why: startsIn(at - t),
            });
        }
        return out.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at)).slice(0, MAX);
    }

    /**
     * { status: 'ok', items } or { status: 'unavailable', items: [] }; null when the switch is off. Never throws.
     */
    async function list() {
        if (!on) return null;
        let events = cached && now() - cached.at < CACHE_MS ? cached.events : null;
        if (!events) {
            if (!inflight) {
                inflight = load().then((ev) => { cached = { at: now(), events: ev }; return ev; })
                    .finally(() => { inflight = null; });
            }
            try { events = await inflight; } catch (err) {
                log.warn('[OpenVibe.Surf] Today schedule failed:', (err && err.message) || err);
                return { status: 'unavailable', items: [] };
            }
        }
        return { status: 'ok', items: shape(events, now()) };
    }

    return { list, on, clear() { cached = null; } };
}

module.exports = { createSoon, startsIn };
