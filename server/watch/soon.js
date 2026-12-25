'use strict';

/**
 * Starting soon: the streams OpenVibe.Today has on its public schedule for the next day, beside the Watch guide.
 *
 *   GET {OV_TODAY_INTERNAL_URL}/api/v1/events?from=&to=&limit=100  → { events: [...] }  (public, not cancelled)
 *
 * Today's list is every public row, soonest first: every stream that is live now (however long ago it started), the
 * holidays of every imported country, plans, quests and events, then the streams. One page can be full before the
 * first scheduled stream, so a full page is followed by the next one (from the last start on, the same rows dropped by
 * id), all within one deadline. A schedule not read to its end is never "nothing scheduled": what was read is the
 * soonest part and is shown as `partial`; when it holds no stream the schedule is `unavailable`.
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
const PAGE = 100;                 // Today's documented largest page
const PAGES = 5;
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
    let cached = null;      // { at, got: { events, complete } }
    let inflight = null;    // one Today call at a time; a second reader waits for the same answer

    /** The window's rows: { events, complete }. complete false: Today has more than PAGES pages, or does not move on. */
    async function load() {
        const t = now();
        const to = new Date(t + AHEAD_MS).toISOString();
        const signal = AbortSignal.timeout(timeout);   // one deadline for every page
        const seen = new Map();
        let from = new Date(t - LATE_MS).toISOString();
        for (let n = 0; n < PAGES; n++) {
            const q = new URLSearchParams({ from, to, limit: String(PAGE) });
            const res = await fetchImpl(`${config.todayInternalUrl}/api/v1/events?${q}`, { headers: { Accept: 'application/json' }, signal });
            if (!res.ok) throw new Error(`OpenVibe.Today answered ${res.status}`);
            let data = null;
            try { data = await res.json(); } catch { data = null; }
            if (!data || !Array.isArray(data.events)) throw new Error('OpenVibe.Today answered without a list');
            let last = null;
            for (const e of data.events) {
                if (!e || typeof e !== 'object') continue;
                if (typeof e.id === 'string' && !seen.has(e.id)) seen.set(e.id, e);
                const at = Date.parse(String(e.starts_at || ''));
                if (Number.isFinite(at) && (last == null || at > last)) last = at;
            }
            if (data.events.length < PAGE) return { events: [...seen.values()], complete: true };
            // The next page starts at the last start on this one; a page that does not get past `from` is the end.
            if (last == null || last <= Date.parse(from)) break;
            from = new Date(last).toISOString();
        }
        return { events: [...seen.values()], complete: false };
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
     * { status: 'ok', items } (read to the end), { status: 'partial', items } (read only in part: the soonest part),
     * or { status: 'unavailable', items: [] }; null when the switch is off. Never throws.
     */
    async function list() {
        if (!on) return null;
        let got = cached && now() - cached.at < CACHE_MS ? cached.got : null;
        if (!got) {
            if (!inflight) {
                inflight = load().then((g) => { cached = { at: now(), got: g }; return g; })
                    .finally(() => { inflight = null; });
            }
            try { got = await inflight; } catch (err) {
                log.warn('[OpenVibe.Surf] Today schedule failed:', (err && err.message) || err);
                return { status: 'unavailable', items: [] };
            }
        }
        return settle(shape(got.events, now()), got.complete);
    }

    return { list, on, clear() { cached = null; } };
}

/**
 * The answer for what is left: read to the end → 'ok' (an empty list is a truly empty day); read only in part →
 * 'partial' with what was read, or 'unavailable' when nothing of it is left. A schedule read only in part is never an
 * empty day, whatever removed its last entry.
 */
function settle(items, complete) {
    if (complete) return { status: 'ok', items };
    return items.length ? { status: 'partial', items } : { status: 'unavailable', items: [] };
}

/**
 * A channel that is on now is not also starting soon: `out` without the entries on `channels` (usernames). Dropping
 * entries from a schedule read only in part keeps it partial, so its last entry going leaves it 'unavailable', never
 * "nothing is on the schedule".
 */
function without(out, channels) {
    if (!out || out.status === 'unavailable') return out;
    const items = out.items.filter((it) => !channels.has(it.channel.username));
    return settle(items, out.status === 'ok');
}

module.exports = { createSoon, startsIn, without };
