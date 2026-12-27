'use strict';
/**
 * The Surf room's pages (plan 2026-10-28 §5.5, v1): one room, three surfs. Server-rendered and whole without
 * JavaScript; public/js/surf.js adds the TV (HLS in the page, ↑ ↓ and swipe to change channel), the Web form's
 * in-page start, and the home's ticking timer.
 *
 *   home({ feed })                  the front door: the run motif, three tiles under one Start, scenes, questions
 *   ride({ maps, games })           every map as a card, and the first one to play
 *   map({ id, map, top, games })    one map: tier, stages, author, the game, its fastest runs
 *   watch({ feed, topic, soon })    the TV: what is on now, the guide (up next), topics, starting soon (Today)
 *   web({ me, query })              Surf with Vibe: ask, and an agent browses for you on a private desk
 *   developers()                    the API
 *   notFound()
 */
const layoutLib = require('../render/layout');
const kit = require('openvibe-shared/kit');
const seo = require('openvibe-shared/seo');
const S = require('./short');
const sc = require('openvibe-shared/showcase');
const rooms = require('openvibe-shared/rooms');

const { layout, esc } = layoutLib;
const ROOM = rooms.get('surf');

const TIER = { 1: 'Beginner', 2: 'Intermediate', 3: 'Hard', 4: 'Advanced', 5: 'Expert', 6: 'Elite' };
const tierLabel = (t) => (TIER[t] ? `Tier ${t} · ${TIER[t]}` : t ? `Tier ${t}` : 'Unrated');
const idSafe = (v) => String(v == null ? '' : v).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
/** 61234 → "1:01.234"; 9870 → "9.870". */
function runTime(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || v === null) return null;
    const m = Math.floor(n / 60000), s = Math.floor((n % 60000) / 1000), x = String(Math.round(n % 1000)).padStart(3, '0');
    return m ? `${m}:${String(s).padStart(2, '0')}.${x}` : `${s}.${x}`;
}
const clipLen = (v) => { const n = Number(v); if (!Number.isFinite(n) || v === null) return null; const m = Math.floor(n / 60), s = Math.round(n % 60); return m ? `${m}:${String(s).padStart(2, '0')}` : `0:${String(s).padStart(2, '0')}`; };
const signedInName = (me) => (me && me.signedIn && me.user && (me.user.display_name || me.user.username)) || null;

/** The run motif: a first-person view down two ramps, speed lines, the timer and the speed. */
function runMotif() {
    // Each line turns on its own holder and only moves inside it, so the compositor draws the motion (2026-11-28: the turn
    // inside the keyframes read --i, which kept nine lines repainting the whole page every frame).
    const lines = Array.from({ length: 9 }, (_, i) => `<b style="--i:${i}"><i></i></b>`).join('');
    return `<div class="sf-run" aria-hidden="true" data-sf-run>
<svg class="sf-run-ramps" viewBox="0 0 400 260" preserveAspectRatio="none"><defs><linearGradient id="sf-rampL" x1="0" x2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".55"/><stop offset="1" stop-color="currentColor" stop-opacity=".12"/></linearGradient><linearGradient id="sf-rampR" x1="1" x2="0"><stop offset="0" stop-color="currentColor" stop-opacity=".55"/><stop offset="1" stop-color="currentColor" stop-opacity=".12"/></linearGradient></defs>
<path d="M0 260 L170 112 L178 118 L40 260 Z" fill="url(#sf-rampL)"/><path d="M400 260 L230 112 L222 118 L360 260 Z" fill="url(#sf-rampR)"/>
<path d="M170 112 L200 96 L230 112" fill="none" stroke="currentColor" stroke-opacity=".35" stroke-width="2"/></svg>
<span class="sf-run-speed">${lines}</span>
<span class="sf-run-hud"><b data-sf-timer>0:12.384</b><small><span data-sf-speed>1 284</span> u/s · stage 2/4</small></span>
</div>`;
}

const TV_PREVIEW_MAX = 3;
const previewKind = (it) => (it && it.kind === 'moment' ? 'moment' : it && it.kind === 'clip' ? 'clip' : 'live');
const PREVIEW_PILL = { live: 'LIVE', clip: 'CLIP', moment: 'AI MOMENT' };
const previewPage = (it) => (it && it.play && /^https?:\/\//.test(String(it.play.page || '')) ? it.play.page : '/watch');

/**
 * The Watch scene on the home: the same real Live guide as /watch, cut to its first cards. Nothing is invented: a
 * card is only rendered for an item the feed returned, and every card links to the item's own Live or Video page.
 * With no live streams but clips to show it says so ("Nobody is live right now") and shows the latest clip; with
 * nothing at all it says that, honestly, instead of inventing a channel.
 */
function homeWatch(feed) {
    const items = feed && Array.isArray(feed.items) ? feed.items.slice(0, TV_PREVIEW_MAX) : [];
    if (!items.length) {
        const missing = !feed || !feed.sources || feed.sources.live !== 'ok';
        const note = missing
            ? 'OpenVibe.Live did not answer just now. Watch again in a moment.'
            : 'Nobody is live right now, and there is no clip up yet. Check Watch again in a moment.';
        return `<div class="sf-demo-tv" id="sf-home-watch"><div class="sf-demo-screen"><span class="sf-pill-live">${missing ? 'OFFLINE' : 'OFF AIR'}</span><span>${esc(note)}</span></div><ul><li><a href="/watch"><b>Open Watch</b> Live streams, clips and AI moments</a></li></ul></div>`;
    }
    const first = items[0];
    const k = previewKind(first);
    const who = first.channel && first.channel.username ? `@${first.channel.username}` : '';
    const liveAnswered = !!(feed.sources && feed.sources.live === 'ok');
    const quiet = k !== 'live' && liveAnswered ? 'Nobody is live right now · ' : '';
    const screen = `<a class="sf-demo-screen" href="${esc(previewPage(first))}"><span class="sf-pill-live sf-pill-live--${esc(k)}">${PREVIEW_PILL[k]}</span><span>${esc(quiet)}${who ? `${esc(who)} · ` : ''}${esc(first.title || '')}</span></a>`;
    const rows = items.slice(1).map((it) => {
        const rwho = it.channel && it.channel.username ? `@${it.channel.username} · ` : '';
        return `<li><a href="${esc(previewPage(it))}"><b>Up next</b> ${esc(rwho)}${esc(it.title || '')}</a></li>`;
    }).join('');
    return `<div class="sf-demo-tv" id="sf-home-watch">${screen}${rows ? `<ul>${rows}</ul>` : ''}</div>`;
}

function home({ feed = null } = {}) {
    const tiles = `<ul class="sf-tiles" id="sf-tiles">
<li class="sf-tile" id="sf-tile-ride" data-sf-surf="ride"><a href="/ride"><span class="sf-tile-ic">${kit.icon('game')}</span><b>Ride</b><span>CS-style surf in the browser: ramps, a millisecond timer, your ghost and the record.</span><span class="sf-tile-go">Ride a map${kit.icon('chevron')}</span></a></li>
<li class="sf-tile" id="sf-tile-web" data-sf-surf="web"><a href="/web"><span class="sf-tile-ic">${kit.icon('globe')}</span><b>Web</b><span>Surf with Vibe: say what you want, an agent browses for you and reports back with its sources.</span><span class="sf-tile-go">Ask Vibe${kit.icon('chevron')}</span></a></li>
<li class="sf-tile" id="sf-tile-watch" data-sf-surf="watch"><a href="/watch"><span class="sf-tile-ic">${kit.icon('play')}</span><b>Watch</b><span>Lean back: live streams, clips and the week's AI moments, one swipe or the up and down keys to change channel.</span><span class="sf-tile-go">Start watching${kit.icon('chevron')}</span></a></li>
</ul>`;
    // The tiles sit right under the hero (sc.room's own html slot comes after the scenes), so they go in before the scenes.
    const room = sc.room({
        room: 'surf',
        hero: {
            title: ROOM.line,
            lede: 'Ride surf maps in the browser and race the clock, send an agent to surf the web for you, or lean back and surf what is on across OpenVibe.',
            start: { href: '/ride', label: 'Start riding' },
            motif: runMotif(),
        },
        scenes: [
            { title: 'Press play, you are on the ramp', text: 'Air-strafe into the ramp, hold your speed, hit the next one. The timer counts to the millisecond, your best run rides beside you as a ghost, and every finished run lands on the map\'s board.',
                html: `<div class="sf-demo-run"><div class="sf-demo-hud"><span>Stage 3/4</span><b>0:41.207</b><span class="is-good">−0.384</span></div><div class="sf-demo-bar"><i style="width:72%"></i></div><p>Personal best 0:41.591 · World record 0:38.902</p></div>`,
                action: { href: '/ride', label: 'Pick a map' } },
            { title: 'Surf the web with Vibe', text: 'Say what you want: a cheap flight and three things to do, or what people say about a shoe. The agent searches, reads the pages that matter on a private desk, keeps its sources, and finishes with a report you can check.',
                html: `<ol class="sf-demo-steps"><li class="is-done">Searched the web for “Lisbon in March, cheap flights”</li><li class="is-done">Read 4 pages · compared prices on 2 sites</li><li class="is-now">Writing the report with its sources…</li></ol>`,
                action: { href: '/web', label: 'Ask Vibe' } },
            { title: 'Lean back and surf what is on', text: 'Live streams first, then the clips people cut and the AI moments of the week, each saying why it is on. Swipe on a phone or press the up and down keys on a keyboard.',
                html: homeWatch(feed),
                action: { href: '/watch', label: 'Start watching' } },
        ],
        explore: { title: 'More on Surf', items: [
            { title: 'Ride', text: 'Maps, the timer, records', href: '/ride', icon: 'ov:games' },
            { title: 'Surf with Vibe', text: 'An agent browses for you', href: '/web', icon: 'ov:actor' },
            { title: 'The API', text: 'Feeds, maps and tasks as JSON', href: '/developers', icon: 'ov:code' },
        ] },
        faq: { items: [
            ['Do I need to install anything to ride?', 'No. The maps run in your browser on OpenVibe.Games: a keyboard and mouse (pointer lock); phones get a touch ramp trainer.'],
            ['Does the agent use my accounts?', 'No. It browses on its own private desk, stops at logins and anything that would spend money, and hands over to you. Its steps and sources stay in your Actor tasks.'],
            ['What plays in Watch?', 'OpenVibe.Live: who is live now, the clips people cut and the week\'s AI moments. Live streams open on their channel; clips and moments play right here.'],
        ] },
    });
    const at = room.indexOf('<section class="sc-room-scenes"');
    let body = at < 0 ? room.replace(/<\/div>$/, `${tiles}</div>`) : room.slice(0, at) + tiles + room.slice(at);
    // The home on a phone (the owner, 2026-10-31: never hide content to shorten a page): the three scenes are all shown,
    // the chips jump to them, and the questions are a counted fold.
    body = S.pickScenes(body, { key: 'scenes', label: 'What you can do', head: 'What you can do', labels: ['Ride maps', 'Surf the web', 'Watch'] });
    body = S.foldSection(body, 'id="sc-questions"', 'questions-fold');
    return layout({ title: null, path: '/', body: `<div class="sf-wrap">${body}</div>`, active: '/', jsonLd: [seo.jsonLd.website({ name: 'OpenVibe.Surf', url: 'https://openvibe.surf/', description: 'Ride maps, surf the web, surf what\'s on. Ride CS-style surf maps in the browser, surf what is live on OpenVibe.Live, and let an agent browse the web for you.' }), seo.jsonLd.organization()] });
}

function mapCard(m) {
    const id = String(m.id || '');
    const wr = runTime(m.wrMs);
    return `<li class="sf-map" id="sf-map-${esc(idSafe(id))}" data-sf-map-id="${esc(id)}" data-tier="${esc(m.tier || '')}">
<a class="sf-map-link" href="/ride/${encodeURIComponent(id)}">
<span class="sf-map-art" aria-hidden="true"><i></i><i></i><i></i></span>
<span class="sf-map-body"><span class="sf-tier">${esc(tierLabel(m.tier))}</span><b>${esc(m.name || id || 'Surf map')}</b>
<span class="sf-map-meta">${m.stages == null ? '' : `${esc(m.stages)} stage${Number(m.stages) === 1 ? '' : 's'}`}${m.records != null ? ` · ${esc(m.records)} run${Number(m.records) === 1 ? '' : 's'}` : ''}</span>
<span class="sf-wr">${wr ? `Record <b>${esc(wr)}</b>${m.wrHolder ? ` · ${esc(m.wrHolder)}` : ''}` : 'No record yet: set the first one'}</span></span>
</a></li>`;
}

function gameFrame(m, name) {
    if (!m || !m.embed_url) return '';
    return `<div class="sf-game" id="sf-embed" data-sf-embed data-sf-map-id="${esc(m.id || '')}">
<iframe src="${esc(m.embed_url)}" title="${esc(`${name}: play in OpenVibe.Games`)}" loading="lazy" allow="fullscreen; gamepad; pointer-lock" referrerpolicy="strict-origin-when-cross-origin"></iframe>
</div><p class="sf-fine sf-game-help"><span class="sf-help-keys">Click the game to start: <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> and the mouse to strafe, <kbd>R</kbd> to restart, <kbd>G</kbd> for your ghost.</span><span class="sf-help-touch">Tap the game to start: hold <b>◀ left</b> or <b>right ▶</b> to strafe into the ramp, drag anywhere else to look, and <b>Restart</b> to go again.</span> <a href="${esc(m.embed_url.replace(/[?&]embed=1/, ''))}">Open it full screen</a></p>`;
}

const gamesNote = (games) => (games === 'not_ready' ? 'OpenVibe.Games is building the surf maps right now. They appear here the moment they are ready.'
    : games === 'unavailable' ? 'OpenVibe.Games did not answer just now. Try again in a moment.' : 'No maps are listed right now.');

function ride({ maps = [], games = 'ready' } = {}) {
    const list = Array.isArray(maps) ? maps : [];
    const first = list[0] || null;
    const body = `<div class="sf-wrap sf-page-pad">
<header class="sf-page-h"><p class="sf-kicker">Ride</p><h1>Pick a ramp</h1>
<p class="sf-lede">Counter-Strike-style surf in the browser. Each map has stages, a millisecond timer and a board of the fastest runs${first ? '; the first one is ready to play below' : ''}.</p></header>
<section id="sf-ride" aria-labelledby="sf-maps-h"><h2 id="sf-maps-h" class="sf-sr">Maps</h2>
${list.length ? `<ul class="sf-maps" id="sf-maps">${list.map(mapCard).join('')}</ul>` : `<div class="sf-empty" id="sf-maps-empty">${kit.icon('game')}<p>${esc(gamesNote(games))}</p></div>`}
</section>
${first ? `<section id="sf-ride-embed" aria-labelledby="sf-embed-h" class="sf-play"><div class="sf-head-row"><h2 id="sf-embed-h">${esc(first.name || 'Play')}</h2><a class="sf-more" href="/ride/${encodeURIComponent(first.id)}">Records${kit.icon('chevron')}</a></div>${gameFrame(first, first.name || 'Surf map')}</section>` : ''}
</div>`;
    return layout({ title: 'Ride', description: 'Counter-Strike-style surf maps in the browser: stages, a millisecond timer, ghosts and records.', path: '/ride', body, active: '/ride' });
}

function map({ id, map: m = null, top = [], games = 'ready' } = {}) {
    const one = m || { id };
    const name = one.name || String(id || '');
    const mapPath = `/ride/${encodeURIComponent(id || one.id || '')}`;
    const rows = (Array.isArray(top) ? top : []).map((r, i) => `<tr${i === 0 ? ' class="is-wr"' : ''}><td>${esc(r.rank == null ? i + 1 : r.rank)}</td><td>${esc(r.name || '')}</td><td class="sf-time">${esc(runTime(r.timeMs) || '')}</td></tr>`).join('');
    const body = `<div class="sf-wrap sf-page-pad">
<header class="sf-page-h sf-map-h" id="sf-map" data-sf-map-id="${esc(id || one.id || '')}"><p class="sf-kicker"><a href="/ride">Ride</a> · ${esc(tierLabel(one.tier))}</p><h1>${esc(name)}</h1>
<p class="sf-lede">${one.stages == null ? '' : `${esc(one.stages)} stage${Number(one.stages) === 1 ? '' : 's'}`}${one.records != null ? ` · ${esc(one.records)} run${Number(one.records) === 1 ? '' : 's'}` : ''}${one.author ? ` · by ${esc(one.author)}` : ''}${one.wrMs != null ? ` · record <b>${esc(runTime(one.wrMs))}</b>${one.wrHolder ? ` by ${esc(one.wrHolder)}` : ''}` : ''}</p>
<p>${kit.share({ title: name, url: `${layoutLib.baseUrl()}${mapPath}`, text: `${name}: a surf map you ride in the browser, with stages, a millisecond timer and records.` })}</p></header>
${games === 'not_ready' ? `<p class="sf-note" id="sf-ride-not-ready">${esc(gamesNote(games))}</p>` : ''}
<div class="sf-map-grid">
<section id="sf-map-embed" aria-label="Play">${gameFrame(one, name) || `<div class="sf-empty">${kit.icon('game')}<p>This map cannot be played here right now.</p></div>`}</section>
<section id="sf-map-records" class="sf-card" aria-labelledby="sf-records-h"><h2 id="sf-records-h">${kit.icon('trophy')}Fastest runs</h2>
${rows ? `<table class="sf-board" id="sf-top"><thead><tr><th scope="col">#</th><th scope="col">Rider</th><th scope="col">Time</th></tr></thead><tbody>${rows}</tbody></table>`
        : `<p class="sf-fine" id="sf-top-empty">${games === 'ready' ? 'No runs yet. Finish it once and you hold the record.' : esc(gamesNote(games))}</p>`}
</section></div>
</div>`;
    return layout({ title: `${name}: Ride`, description: `${name}: a surf map you ride in the browser, with stages, a millisecond timer and records.`, path: `/ride/${encodeURIComponent(id || one.id || '')}`, body, active: '/ride' });
}

const TV_LABEL = { live: 'Live', clip: 'Clip', moment: 'AI moment' };
const kindOf = (it) => (it.kind === 'moment' ? 'moment' : it.kind === 'clip' ? 'clip' : 'live');

/**
 * What a guide tile shows under its picture: the kind's icon and name. The picture is laid over it, so when there is
 * no picture, or it does not load (a 404, a slow media edge, a blocked image), the tile still says what it is, with
 * no script needed. It is decoration (the row's text already names the kind), so readers skip it. A badge on the
 * tile (LIVE at the top, a length at the bottom) keeps its own band: `badge` names that edge and the label stays out of
 * it, so both read on the same 16:9 tile.
 */
const TILE_ICON = { live: 'live', clip: 'film', moment: 'spark' };
const noPicture = (k, badge) => `<span class="sf-ch-none${badge === 'top' || badge === 'bottom' ? ` is-clear-${badge}` : ''}" aria-hidden="true">${kit.icon(TILE_ICON[k] || 'play')}<span>${esc(TV_LABEL[k] || 'Clip')}</span></span>`;

/** The TV itself, shared by /watch and the party page: selected channel first, then the whole guide. */
function tvBlock({ feed = null, selectedKey = null, empty = null } = {}) {
    const items = feed && Array.isArray(feed.items) ? feed.items : [];
    const first = (selectedKey && items.find((it) => it.key === selectedKey)) || items[0] || null;
    const start = first ? items.indexOf(first) : 0;
    if (!first) {
        return `<div class="sf-empty" id="sf-watch-empty">${kit.icon('play')}<p>${esc(empty || (feed ? 'Nothing on this channel right now. Try another, or come back soon.' : 'OpenVibe.Live did not answer. Try again in a moment.'))}</p></div>`;
    }
    const k = kindOf(first);
    const p = first.play || {};
    const media = p.type === 'hls' && p.src
        ? `<video class="sf-tv-video" data-sf-video playsinline controls preload="none" poster="${esc(first.thumbnail || '')}" src="${esc(p.src)}"></video>`
        : `${first.thumbnail ? `<img class="sf-tv-poster" src="${esc(first.thumbnail)}" alt="" loading="eager">` : '<span class="sf-tv-poster"></span>'}<a class="sf-tv-out" href="${esc(p.page || '#')}">${kit.icon('play')}${k === 'live' ? 'Watch live on OpenVibe.Live' : 'Play on OpenVibe.Live'}</a>`;
    const stage = `<div class="sf-tv-main"><div class="sf-tv-screen" data-sf-screen>${media}</div>
<div class="sf-tv-info"><p class="sf-tv-kind"><span class="sf-pill sf-pill--${esc(k)}">${esc(TV_LABEL[k])}</span><span data-sf-why>${esc(first.why || '')}</span></p>
<h2 data-sf-title>${esc(first.title || '')}</h2>
<p class="sf-tv-meta" data-sf-meta>${first.channel && first.channel.username ? `<a href="https://openvibe.live/@${encodeURIComponent(first.channel.username)}">@${esc(first.channel.display_name || first.channel.username)}</a>` : ''}</p>
<p class="sf-tv-keys"><button type="button" class="ovk-btn ovk-btn--quiet ovk-btn--small" data-sf-prev aria-label="Previous channel">${kit.icon('up')}</button><button type="button" class="ovk-btn ovk-btn--quiet ovk-btn--small" data-sf-next aria-label="Next channel">${kit.icon('down')}</button><span class="sf-fine">Swipe, or press <kbd>${kit.icon('up')}</kbd> <kbd>${kit.icon('down')}</kbd></span></p></div></div>`;
    const rows = items.map((it, i) => {
        const rowKind = kindOf(it);
        const rowPlay = it.play || {};
        const on = it === first;
        const hasLen = rowKind !== 'live' && it.duration_seconds != null;
        return `<li class="sf-ch${on ? ' is-on' : ''}" id="sf-item-${esc(idSafe(it.key))}" data-sf-i="${i}" data-sf-kind="${esc(rowKind)}" data-sf-play-type="${esc(rowPlay.type || '')}"${rowPlay.src ? ` data-sf-src="${esc(rowPlay.src)}"` : ''} data-sf-page="${esc(rowPlay.page || '')}" data-sf-thumb="${esc(it.thumbnail || '')}" data-sf-why="${esc(it.why || '')}" data-sf-channel="${esc((it.channel && it.channel.username) || '')}" data-sf-display-name="${esc((it.channel && it.channel.username && (it.channel.display_name || it.channel.username)) || '')}" data-sf-key="${esc(it.key || '')}">
<a class="sf-ch-link" href="${esc(rowPlay.page || '#')}">
<span class="sf-ch-thumb">${noPicture(rowKind, hasLen ? 'bottom' : rowKind === 'live' ? 'top' : '')}${it.thumbnail ? `<img src="${esc(it.thumbnail)}" alt="" loading="lazy" decoding="async">` : ''}${hasLen ? `<span class="sf-ch-len">${esc(clipLen(it.duration_seconds))}</span>` : ''}${rowKind === 'live' ? '<span class="sf-ch-live">LIVE</span>' : ''}</span>
<span class="sf-ch-body"><b>${esc(it.title || '')}</b><small>${it.channel && it.channel.username ? `@${esc(it.channel.display_name || it.channel.username)} · ` : ''}${esc(it.why || TV_LABEL[rowKind])}</small></span>
</a></li>`;
    }).join('');
    return `<div class="sf-tv" id="sf-tv" data-sf-tv data-sf-start="${start}">${stage}<aside class="sf-guide" aria-labelledby="sf-guide-h"><h2 id="sf-guide-h">Up next</h2><ol class="sf-chs" id="sf-watch-feed">${rows}</ol>
${feed && feed.next ? `<a class="sf-more" id="sf-watch-next" href="/watch?topic=${esc(feed.topic || 'all')}&amp;cursor=${esc(feed.next)}">More${kit.icon('chevron')}</a>` : ''}</aside></div>`;
}

/**
 * Starting soon, from OpenVibe.Today: streams on the public schedule, under the TV and apart from the guide, so the
 * channel keys never land on one (nothing here plays yet). Each links to its Today page. A schedule Today could not
 * give says so, and one read only in part ('partial') says that beside what was read; neither is ever shown as an
 * empty day. `soon` null (the switch off) draws nothing.
 */
function soonBlock(soon) {
    if (!soon) return '';
    const head = `<h2 id="sf-soon-h">Starting soon</h2>`;
    if (soon.status !== 'ok' && soon.status !== 'partial') return `<section class="sf-soon" id="sf-soon" aria-labelledby="sf-soon-h">${head}<p class="sf-note" id="sf-soon-off">The schedule is not available right now. Try again in a moment.</p></section>`;
    const items = Array.isArray(soon.items) ? soon.items : [];
    if (!items.length) return `<section class="sf-soon" id="sf-soon" aria-labelledby="sf-soon-h">${head}<p class="sf-fine" id="sf-soon-none">Nothing is on the schedule for the next day.</p></section>`;
    const rows = items.map((it) => `<li class="sf-soon-row" id="sf-soon-${esc(idSafe(it.key))}"><a href="${esc(it.page)}"><span class="sf-pill">Soon</span><span class="sf-ch-body"><b>${esc(it.title)}</b><small>@${esc(it.channel.display_name || it.channel.username)} · <time datetime="${esc(it.starts_at)}">${esc(it.why)}</time></small></span></a></li>`).join('');
    const part = soon.status === 'partial' ? '<p class="sf-note" id="sf-soon-partial">Only the start of the schedule could be read; more may be on it.</p>' : '';
    return `<section class="sf-soon" id="sf-soon" aria-labelledby="sf-soon-h">${head}${part}<ul class="sf-soon-list">${rows}</ul><p class="sf-fine">From the OpenVibe.Today schedule. Open one to get a reminder.</p></section>`;
}

function watch({ feed = null, topic = 'all', soon = null } = {}) {
    const items = feed && Array.isArray(feed.items) ? feed.items : [];
    const tabs = [['all', 'All'], ['live', 'Live'], ['clips', 'Clips'], ['moments', 'AI moments']].map(([id, label]) =>
        `<a class="sf-topic" href="/watch?topic=${id}"${id === topic ? ' aria-current="page"' : ''}>${label}</a>`).join('');
    const missing = feed && feed.sources ? Object.entries(feed.sources).filter(([, v]) => v !== 'ok').map(([k]) => k) : [];
    const body = `<div class="sf-wrap sf-page-pad">
<header class="sf-page-h sf-watch-h"><div><p class="sf-kicker">Watch</p><h1>Surf what's on</h1></div><div class="sf-watch-tools"><nav class="sf-topics" id="sf-topics" aria-label="What to watch">${tabs}</nav>
<form class="sf-party-start" method="post" action="/watch/party"><button class="ovk-btn ovk-btn--quiet ovk-btn--small" type="submit">${kit.icon('play')}Watch together</button></form></div></header>
${missing.length ? `<p class="sf-note" id="sf-sources">Some of OpenVibe.Live did not answer (${esc(missing.join(', '))}); the rest is here.</p>` : ''}
${tvBlock({ feed })}
${soonBlock(soon)}
</div>`;
    return layout({ title: 'Watch', description: 'Lean-back channel surfing over OpenVibe.Live: who is live, clips and the week\'s AI moments in one feed.', path: '/watch', body, active: '/watch' });
}

/** The party bar: members, host, Share, Leave, and the optional OpenVibe.Chat room link (a link only). */
function partyBar({ party = {}, isHost = false, partyPath = '', resumeMs = 0 } = {}) {
    const chat = party.chat_url ? String(party.chat_url) : null;
    const chatLink = chat
        ? `<p class="sf-party-chat" data-sf-party-chat><a href="${esc(chat)}" target="_blank" rel="noopener noreferrer">${kit.icon('globe')}Chat in OpenVibe.Chat</a></p>`
        : '<p class="sf-party-chat" data-sf-party-chat hidden></p>';
    const chatForm = isHost
        ? `<form class="sf-party-chat-form" data-sf-party-chat-form action="${esc(partyPath)}/chat" method="post"><label for="sf-party-chat-url" class="sf-fine">OpenVibe.Chat room link (optional)</label><input id="sf-party-chat-url" name="chat_url" type="url" inputmode="url" maxlength="500" placeholder="https://openvibe.chat/..." value="${esc(chat || '')}"><button class="ovk-btn ovk-btn--quiet ovk-btn--small" type="submit">Set</button></form>`
        : '';
    return `<section class="sf-party" id="sf-party" data-sf-party data-sf-party-id="${esc(party.id || '')}" data-sf-party-is-host="${isHost ? '1' : '0'}" data-sf-party-channel="${esc(party.channel_key || '')}" data-sf-party-position="${esc(party.position_s == null ? 0 : party.position_s)}" data-sf-party-playing="${party.playing === false ? '0' : '1'}" data-sf-party-at="${esc(party.at || 0)}" data-sf-party-url="${esc(partyPath)}"${resumeMs ? ` data-sf-party-resume="${esc(resumeMs)}"` : ''}>
<div class="sf-party-bar">
<p class="sf-party-who"><span class="sf-party-dot" aria-hidden="true"></span>Watch together · <b data-sf-party-members>${esc(party.members == null ? 1 : party.members)}</b> here · host <b data-sf-party-host-name>${esc(party.host || 'the host')}</b></p>
<div class="sf-party-actions">${kit.share({ title: 'Watch together on OpenVibe.Surf', url: `${layoutLib.baseUrl()}${partyPath}`, text: 'Watch the same OpenVibe.Live channel at the same moment with friends.' })}
<form method="post" action="${esc(partyPath)}/leave"><button type="submit" class="ovk-btn ovk-btn--quiet ovk-btn--small" data-sf-party-leave>Leave</button></form></div>
</div>
<p class="sf-status" data-sf-party-status role="status"></p>
${chatLink}${chatForm}
</section>`;
}

function party({ feed = null, party: p = {}, selectedKey = null, isHost = false, partyPath = '', resumeMs = 0 } = {}) {
    const body = `<div class="sf-wrap sf-page-pad sf-party-page">
<header class="sf-page-h sf-watch-h"><div><p class="sf-kicker">Watch · Together</p><h1>Watch together</h1></div><a class="sf-more" href="/watch">Back to Watch${kit.icon('chevron')}</a></header>
${partyBar({ party: p, isHost, partyPath, resumeMs })}
${tvBlock({ feed, selectedKey, empty: "This party's channel is not in the guide right now, or OpenVibe.Live did not answer. Try again in a moment." })}
</div>`;
    return layout({ title: 'Watch together', description: 'Watch the same OpenVibe.Live channel at the same moment with friends: the host picks, everyone follows.', path: partyPath, robots: 'noindex, nofollow', body, active: '/watch' });
}

const EXAMPLES = ['A cheap flight to Lisbon in March and three things to do', 'What do runners say about the Pegasus 42?', 'Compare three hosting plans under $10 a month'];

function web({ me = {}, query = '' } = {}) {
    const who = signedInName(me);
    const body = `<div class="sf-wrap sf-page-pad sf-narrow">
<header class="sf-page-h"><p class="sf-kicker">Web · Surf with Vibe</p><h1>Tell it what to find</h1>
<p class="sf-lede">An agent surfs the web for you: it searches, reads the pages that matter on a private desk when a page needs a real browser, keeps its sources, and finishes with a short report that cites them.</p></header>
<section id="sf-web" class="sf-card" aria-labelledby="sf-web-h"><h2 id="sf-web-h" class="sf-sr">What should Vibe find?</h2>
<form class="sf-web-form" id="sf-web-form" data-sf-web-form action="/web/go" method="post">
<label for="sf-web-query" class="sf-sr">What should Vibe find?</label>
<textarea id="sf-web-query" name="q" rows="3" minlength="3" maxlength="500" required spellcheck="true" placeholder="e.g. a cheap flight to Lisbon in March and three things to do">${esc(query)}</textarea>
<div class="sf-web-row"><span class="sf-fine" id="sf-web-who">${who ? `Runs as <b>${esc(who)}</b>, on your OpenVibe allowance.` : 'You will be asked to sign in first.'}</span>
<button class="ovk-btn ovk-btn--primary" id="sf-web-submit" type="submit">${kit.icon('globe')}Surf it</button></div>
</form>
<p class="sf-status" id="sf-web-status" role="status"></p>
<div class="sf-examples" aria-label="Try one">${EXAMPLES.map((x) => `<button type="button" class="sf-ex" data-sf-example="${esc(x)}">${esc(x)}</button>`).join('')}</div>
</section>
<section id="sf-web-how" aria-labelledby="sf-web-how-h"><h2 id="sf-web-how-h">What happens next</h2>
<ol class="sf-how">
<li><b>It searches.</b><span>The web first through OpenVibe's Search Fabric, so it starts with what is known and cited.</span></li>
<li><b>It reads.</b><span>It opens the pages that matter, and a private desk when a page needs a real browser. You can watch the desk live and take over.</span></li>
<li><b>It reports.</b><span>A short answer with every source it used, in your Actor tasks and in the Action Center.</span></li>
</ol>
<p class="sf-fine">It never signs in or pays for you: at a login, a captcha or a checkout it stops and hands over. OpenVibe.Surf keeps neither your question nor the report; the task is yours at OpenVibe.Actor.</p></section>
</div>`;
    return layout({ title: 'Surf with Vibe', description: 'Ask an agent to surf the web for you: it searches, reads pages on a private desk when needed, keeps its sources and reports back with citations.', path: '/web', body, active: '/web' });
}

const safeWebUrl = (value) => {
    try {
        const u = new URL(String(value));
        return /^https?:$/.test(u.protocol) ? u.href : null;
    } catch { return null; }
};
const deskUrl = (value) => {
    const url = safeWebUrl(value);
    return url && new URL(url).origin === 'https://openvibe.link' && /^\/machines\/dev_[0-9A-HJKMNP-TV-Z]{26}\/screen$/.test(new URL(url).pathname) ? url : null;
};

// The words a person reads for each state (the same in surf.js).
const TASK_STATE = { queued: 'Getting ready', running: 'Working', verifying: 'Checking the answer', succeeded: 'Done', done: 'Done', failed: 'Did not finish', stopped: 'Stopped', cancelled: 'Stopped' };
const sourceChip = (url) => {
    const u = new URL(url);
    const path = `${u.pathname}${u.search}`.replace(/\/$/, '');
    return `<li><a href="${esc(url)}" target="_blank" rel="nofollow noopener noreferrer"><b>${esc(u.hostname.replace(/^www\./, ''))}</b>${path ? `<span>${esc(path.length > 48 ? `${path.slice(0, 47)}…` : path)}</span>` : ''}</a></li>`;
};

/**
 * One web task (plan Z, 11-07: "Surf and computer and actor all kinda go hand in hand … clear interfaces"). The same
 * three things every agent surface shows, in the same order: what it is doing (one line), where it works, and what you
 * can do (take over, watch). Then the answer with its sources; every step sits behind a count. surf.js keeps it live.
 */
function webTask({ task, actorUrl } = {}) {
    const id = String(task.id);
    const actor = `${String(actorUrl).replace(/\/+$/, '')}/tasks/${encodeURIComponent(id)}`;
    const desk = deskUrl(task.desk && task.desk.url);
    // The one Computer (plan 2026-11-07): the same object the task record and the Dock's step carry.
    const computer = task.computer && typeof task.computer === 'object' ? task.computer : null;
    const driving = !!(computer && computer.driving);
    const sources = task.result && Array.isArray(task.result.sources) ? task.result.sources.map(safeWebUrl).filter(Boolean) : [];
    const report = task.result && typeof task.result.answer === 'string' ? task.result.answer : '';
    const state = String(task.state || 'queued');
    const open = ['queued', 'running', 'verifying'].includes(state);
    const where = computer
        ? `On ${computer.machine}${computer.cost_hint ? ` · ${computer.cost_hint}` : ''}`
        : desk ? 'On a private desk: a real browser of its own' : open ? 'Searching and reading; no desk open' : 'Searched and read the web';
    const body = `<div class="sf-wrap sf-page-pad sf-narrow sf-desk-page sf-task" data-sf-desk-task="${esc(id)}" data-sf-desk-open="${open ? '1' : '0'}" data-state="${esc(state)}">
<header class="sf-task-head"><p class="sf-kicker">Surf with Vibe</p><h1 class="sf-task-q">${esc(task.task || 'Your web task')}</h1></header>
<section class="sf-task-card" aria-label="What your agent is doing">
<p class="sf-task-now"><span class="sf-task-dot" aria-hidden="true"></span><b data-sf-desk-state role="status">${esc(TASK_STATE[state] || state)}</b><span class="sf-task-latest" data-sf-desk-latest>${open ? 'Your agent is on it.' : ''}</span></p>
<p class="sf-task-where">${kit.icon('globe')}<span data-sf-desk-note>${esc(where)}</span></p>
<figure class="sf-task-screen"><a class="sf-task-screen-open" data-sf-desk-screen${desk ? ` href="${esc(desk)}"` : ''} target="_blank" rel="noopener noreferrer"><img class="ov-task-still" data-sf-desk-still data-src="/api/v1/web/tasks/${esc(id)}/still" alt="Your agent's screen now" width="320" height="180" hidden></a><figcaption><span class="sf-task-live">Live</span><span>Your agent’s screen</span></figcaption></figure>
<p class="sf-task-needs" data-sf-desk-needs${task.needs_you ? '' : ' hidden'}>${esc(task.needs_you && task.needs_you.what || '')}</p>
<form class="sf-task-takeover" method="post" action="/api/v1/web/tasks/${esc(id)}/takeover" data-sf-desk-takeover-form${desk && open && !driving ? '' : ' hidden'}><button class="ovk-btn ovk-btn--primary sf-desk-takeover" type="submit" data-sf-desk-takeover>Take over</button></form>
<form class="sf-task-giveback" method="post" action="/api/v1/web/tasks/${esc(id)}/giveback" data-sf-desk-giveback-form${driving ? '' : ' hidden'}><button class="ovk-btn sf-desk-takeover" type="submit" data-sf-desk-giveback>Give it back</button></form>
<p class="sf-task-acts" data-sf-desk-links${desk ? '' : ' hidden'}><a class="ovk-btn sf-desk-watch" data-sf-desk-watch href="${esc(desk || '#')}" target="_blank" rel="noopener noreferrer">Watch the desk</a></p>
<p class="sf-task-more"><a href="${esc(actor)}" target="_blank" rel="noopener noreferrer">Open in Actor</a><span aria-hidden="true">·</span><a href="/web">Ask another</a></p>
</section>
<section class="sf-card sf-desk-report sf-task-answer" aria-labelledby="sf-desk-report-h"><h2 id="sf-desk-report-h">The answer</h2>
<div class="sf-desk-report-text" data-sf-desk-report>${esc(report)}</div><p class="sf-task-wait" data-sf-desk-report-empty${report ? ' hidden' : ''}>${open ? 'It appears here when your agent finishes, with every source it used.' : 'Your agent finished without an answer. Every step below shows how far it got.'}</p>
<div class="sf-task-cites"><h3>Sources</h3><ul class="sf-task-sources" data-sf-desk-sources>${sources.map(sourceChip).join('')}</ul><p class="sf-task-wait" data-sf-desk-sources-empty${sources.length ? ' hidden' : ''}>None yet.</p></div>
<p class="sf-task-answer-acts" data-sf-answer-acts${report ? '' : ' hidden'}><button class="ovk-btn ovk-btn--primary" type="button" data-sf-answer-copy>Copy the answer</button><a class="ovk-btn ovk-btn--quiet" href="/web?q=${encodeURIComponent(`Following up on \u201c${String(task.task || 'my last task').slice(0, 200)}\u201d: `)}">Ask a follow-up</a></p>
</section>
<details class="sf-card sf-desk-steps sf-task-steps"${open ? ' open' : ''}><summary>Every step <span class="sf-task-count" data-sf-desk-count></span></summary><ol data-sf-desk-steps></ol><p class="sf-fine" data-sf-desk-steps-note>Connecting to the agent’s live steps…</p></details>
<p class="sf-fine sf-task-rule">It never signs in or pays for you: at a login, a captcha or a checkout it stops and hands over.</p></div>`;
    return layout({ title: 'Surf task', path: `/web/t/${encodeURIComponent(id)}`, robots: 'noindex, nofollow', body, active: '/web' });
}

function webTaskError({ notFound = false } = {}) {
    return layout({ title: 'Surf task', path: '/web', robots: 'noindex, nofollow', body: `<div class="sf-wrap sf-page-pad sf-narrow"><h1>${notFound ? 'Task not found' : 'The task is unavailable'}</h1><p>${notFound ? 'This task is unavailable to your account.' : 'Actor did not answer. Try this page again in a moment.'}</p><p><a href="/web">Back to Surf with Vibe</a></p></div>`, active: '/web' });
}

function developers() {
    const rows = [
        ['GET /api/v1/watch/feed?topic=all|live|clips|moments&amp;cursor=', 'The merged OpenVibe.Live feed: who is live (by viewers), then clips and AI moments by freshness, never two from one channel in a row. Each item says why it is on. Cached 30 s; a source that did not answer is named in <code>sources</code>.'],
        ['GET /api/v1/ride/maps', 'The surf maps from OpenVibe.Games: id, name, tier, stages, author, runs, the record. Cached 60 s.'],
        ['GET /api/v1/ride/maps/:id', 'One map, its fastest runs and its <code>embed_url</code>.'],
        ['POST /api/v1/web/tasks', 'Signed in, from this site: <code>{ query }</code> (3–500 characters) starts an OpenVibe.Actor task as you and answers <code>{ task_id, page }</code>; the page is in Surf.'],
        ['GET /api/v1/web/tasks/:id', 'Your Actor task state, desk link, sources and final report, fetched with your token.'],
        ['GET /api/v1/web/tasks/:id/events', 'Your live Actor steps as server-sent events.'],
        ['POST /watch/party · GET /watch/p/:id/events', 'Watch together: signed in and same-site, opens an in-memory party at <code>/watch/p/&lt;id&gt;</code> (303, or 201 JSON). The SSE stream carries the host\'s <code>{ channel_key, position_s, playing, at }</code> commands to every member; a restart ends the party.'],
    ];
    const body = `<div class="sf-wrap sf-page-pad">
<header class="sf-page-h"><p class="sf-kicker">For developers</p><h1>The Surf API</h1>
<p class="sf-lede">Watch and Ride are public reads; Web starts a task at OpenVibe.Actor as the signed-in person. Errors are RFC 9457 <code>application/problem+json</code>.</p></header>
<dl class="sf-eps">${rows.map(([ep, what]) => `<div><dt><code>${ep}</code></dt><dd>${what}</dd></div>`).join('')}</dl>
</div>`;
    return layout({ title: 'The Surf API', path: '/developers', body, active: '/developers' });
}

function notFound({ party = false, waiting = false, map = false } = {}) {
    const text = waiting
        ? 'Surf restarted. Your party comes back when its host opens it again. Try again in a minute, or start a new one from <a href="/watch">Watch</a>.'
        : party
        ? 'This watch party has ended, or its link is not one we made. A restart or 30 quiet minutes ends a party. Start a new one from <a href="/watch">Watch</a>.'
        : map
            ? 'There is no map by that name. Pick one from <a href="/ride">the maps</a>, or see <a href="/watch">what\'s on</a>.'
            : 'There is nothing at this address. Try <a href="/ride">a map</a>, <a href="/watch">what\'s on</a> or <a href="/web">asking Vibe</a>.';
    const body = `<div class="sf-wrap sf-page-pad sf-narrow"><div class="sf-empty" id="sf-not-found">${kit.icon('game')}<h1>${waiting ? 'Waiting for the host' : party ? 'Party over' : map ? 'Map not found' : 'Wiped out'}</h1><p>${text}</p></div></div>`;
    return layout({ title: waiting ? 'Waiting for the host' : 'Not found', robots: 'noindex, follow', body, active: '/' });
}

module.exports = {
    home, ride, map, watch, party, web, webTask, webTaskError, developers, notFound, runTime,
    layout,
    setRelease: layoutLib.setRelease,
    configure: layoutLib.configure,
};
