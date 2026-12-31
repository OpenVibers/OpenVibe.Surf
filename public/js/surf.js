/* OpenVibe.Surf: what the pages are complete without.
 *   - Watch: the TV plays clips and moments in the page (native HLS, else hls.js from /vendor, loaded only then);
 *     ↑ ↓, the buttons, a swipe on the screen or a tap in the guide change channel; live streams open on Live.
 *   - Web: the form starts the task in the page (POST /api/v1/web/tasks) and goes to it; examples fill the box.
 *   - Home: the run motif's timer and speed tick, and the home rests when nobody is there (homeRest). */
(function () {
    'use strict';
    var reduced = function () { try { return document.documentElement.getAttribute('data-ov-motion') === 'off'; } catch (e) { return false; } };

    // ── Home: the run's timer ─────────────────────────────────
    function runMotif() {
        var t = document.querySelector('[data-sf-timer]'), sp = document.querySelector('[data-sf-speed]');
        if (!t || t.dataset.ticking || reduced()) return;
        t.dataset.ticking = '1';
        // The run's clock counts only while it ticks, so a timer that rested goes on from the time it shows (no jump).
        var shown = 12384, since = 0;
        // 2026-11-28: twenty times a second, and only while the motif is on screen. Every frame, for as long as the page
        // was open, the new text restyled, laid out and repainted the whole page (idle at 4x CPU: about 5 s of every 8).
        // 12-28: each tick still laid the page out (212 layouts in 10 s untouched), so it also rests with the home.
        var timer = 0;
        var tick = function () {
            if (!document.body.contains(t)) { clearInterval(timer); timer = 0; return; }
            var ms = (shown + performance.now() - since) % 59999, m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000), x = Math.floor(ms % 1000);
            t.textContent = m + ':' + String(s).padStart(2, '0') + '.' + String(x).padStart(3, '0');
            if (sp) sp.textContent = (1180 + Math.round(140 * Math.sin(ms / 700))).toLocaleString('en-US').replace(',', ' ');
        };
        var run = function (on) {
            if (on && !timer) { since = performance.now(); tick(); timer = setInterval(tick, 50); }
            else if (!on && timer) { shown += performance.now() - since; clearInterval(timer); timer = 0; }
        };
        var inView = true;
        var sync = function () { run(document.body.contains(t) && inView && !document.hidden && !resting); };
        if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { inView = es[es.length - 1].isIntersecting; sync(); }).observe(t);
        else run(true);
        document.addEventListener('visibilitychange', sync);
        onRest = sync;
    }

    // ── Home: at rest it rests ────────────────────────────────
    // A home page at rest does nothing (openvibe.design/rules, 12-28; measured on openvibe.surf 15 s after opening, then
    // 10 s untouched: nine speed lines and the Web scene's ring below the screen still ran, and the timer laid the page
    // out 212 times). Someone is here while they point, touch, scroll, press a key or move the focus, and for the first
    // REST_MS after opening; REST_MS after the last of those the home rests (data-sf-rest on the run motif):
    //   - each of the page's own endless loops (sf-*) finishes the round it is in and keeps that end pose (a speed line
    //     fades out, the ring has grown and faded), and the timer stops on the time it shows;
    //   - a loop off the screen holds where it is at once, someone here or not;
    //   - the next input wakes it: each loop goes on from the pose it rests in, the timer from the time it shows.
    // Web Animations timing only (updateTiming, currentTime), never play()/pause(), so the shared off-screen pause
    // (theme-loader's data-ov-offscreen) and Calm's pace keep working; Motion Off has no endless loop to rest.
    var REST_MS = 8000, resting = false, restLast = 0, restTimer = 0, restWired = false, onRest = null;
    var restScope = null, restIo = null, restQueued = 0, loopState = new WeakMap(), shownEl = new WeakMap();
    // Seen, a loop ends with the round it is in; unseen, it ends where it is now (held). A held one that comes into
    // view while the home rests goes on to the end of that round, so what is seen at rest is always an end pose.
    function stopLoop(a, seen) {
        var s = loopState.get(a);
        if (!s) loopState.set(a, s = { fill: a.effect.getTiming().fill, rest: false, held: false });
        if (s.rest && s.held === !seen) return;
        var now = a.currentTime, t = a.effect.getTiming(), at = Math.max(0, (now - t.delay) / t.duration);
        s.rest = true; s.held = !seen;
        a.effect.updateTiming({ iterations: seen ? Math.max(1, Math.ceil(at)) : at, fill: 'forwards' });
        a.currentTime = now;
    }
    function goLoop(a) {
        var s = loopState.get(a);
        if (!s || !s.rest) return;
        s.rest = false;
        var now = a.currentTime;
        a.effect.updateTiming({ iterations: Infinity, fill: s.fill });
        a.currentTime = now;   // a finished one would otherwise jump to where its clock is now
    }
    function syncLoops() {
        restQueued = 0;
        var scope = restScope;
        if (!scope || !scope.isConnected) return;
        scope.getAnimations({ subtree: true }).forEach(function (a) {
            var s = loopState.get(a), t = a.effect && a.effect.getTiming(), el = a.effect && a.effect.target;
            if (!el || !/^sf-/.test(a.animationName || '') || a.currentTime == null || !(t.duration > 0) || !((s && s.rest) || t.iterations === Infinity)) return;
            if (restIo && !shownEl.has(el)) { shownEl.set(el, true); restIo.observe(el); }
            var seen = shownEl.get(el) !== false;
            try { if (resting || !seen) stopLoop(a, seen); else goLoop(a); } catch (e) { /* gone mid-way: nothing to hold */ }
        });
    }
    function queueLoops() { if (!restQueued) restQueued = setTimeout(syncLoops, 50); }
    function setRest(on) {
        resting = on;
        var run = restScope && restScope.querySelector('[data-sf-run]');
        if (run) run.toggleAttribute('data-sf-rest', on);
        if (onRest) onRest();
        syncLoops();
    }
    function restCheck() {
        var left = restLast + REST_MS - Date.now();
        restTimer = left > 0 ? setTimeout(restCheck, left) : 0;
        if (left <= 0 && !resting) setRest(true);
    }
    function someoneHere() {
        restLast = Date.now();
        if (resting) setRest(false);
        if (!restTimer) restTimer = setTimeout(restCheck, REST_MS);
    }
    function homeRest() {
        var run = document.querySelector('[data-sf-run]'), scope = run && (run.closest('.sf-wrap') || document.body);
        if (!scope) { restScope = null; if (restIo) restIo.disconnect(); return; }   // another page (Boost): nothing to rest
        if (scope === restScope || typeof scope.getAnimations !== 'function') return;
        if (!restWired) {
            restWired = true;
            ['pointermove', 'pointerdown', 'touchstart', 'wheel', 'scroll', 'keydown', 'focusin'].forEach(function (ev) { window.addEventListener(ev, someoneHere, { passive: true, capture: true }); });
        }
        restScope = scope;
        if (restIo) restIo.disconnect();
        shownEl = new WeakMap();
        restIo = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) { es.forEach(function (e) { shownEl.set(e.target, e.isIntersecting); }); queueLoops(); }) : null;
        // A loop drawn later (a scene opened on a phone) starts resting too.
        scope.addEventListener('animationstart', queueLoops);
        someoneHere();
        queueLoops();
    }

    // ── Watch: the TV ─────────────────────────────────────────
    var hlsLoading = null;
    function loadHls() {
        if (window.Hls) return Promise.resolve(window.Hls);
        return hlsLoading || (hlsLoading = new Promise(function (ok) {
            var s = document.createElement('script'); s.src = '/vendor/hls.light.min.js'; s.async = true;
            s.onload = function () { ok(window.Hls || null); }; s.onerror = function () { hlsLoading = null; ok(null); };
            document.head.appendChild(s);
        }));
    }
    function tv() {
        var root = document.querySelector('[data-sf-tv]');
        if (!root || root.dataset.ready) return;
        root.dataset.ready = '1';
        var screen = root.querySelector('[data-sf-screen]');
        var chs = Array.prototype.slice.call(root.querySelectorAll('.sf-ch'));
        var title = root.querySelector('[data-sf-title]'), why = root.querySelector('[data-sf-why]'), meta = root.querySelector('[data-sf-meta]');
        var kindPill = root.querySelector('.sf-tv-kind .sf-pill');
        var LABEL = { live: 'Live', clip: 'Clip', moment: 'AI moment' };
        var cur = Math.max(0, Math.min(chs.length - 1, parseInt(root.dataset.sfStart || '0', 10) || 0)), hls = null;
        var party = document.querySelector('[data-sf-party]');
        var partyId = party && party.getAttribute('data-sf-party-id');
        var partyPath = (party && party.getAttribute('data-sf-party-url')) || (partyId ? '/watch/p/' + encodeURIComponent(partyId) : '');
        var isHost = Boolean(party) && party.getAttribute('data-sf-party-is-host') === '1';
        var partyStatus = party && party.querySelector('[data-sf-party-status]');
        var chatForm = party && party.querySelector('[data-sf-party-chat-form]');
        var prev = root.querySelector('[data-sf-prev]'), next = root.querySelector('[data-sf-next]');
        var partyState = party ? {
            channel_key: party.getAttribute('data-sf-party-channel') || '',
            position_s: Number(party.getAttribute('data-sf-party-position')) || 0,
            playing: party.getAttribute('data-sf-party-playing') !== '0',
            at: Number(party.getAttribute('data-sf-party-at')) || Date.now(),
        } : null;
        var applying = false, partEvent = null, programmatic = 0, partyOver = false, partyTries = 0, partyRetry = null;
        // detached: the TV left the document (a Boost navigation); syncGen: bumped by every newer sync, so a seek that
        // waited for a video's metadata never lands after a newer command, another channel or the end of the party.
        var detached = false, syncGen = 0, PARTY_TRIES = 8;
        // With party resume on, Surf asks the page to renew this browser's resume ticket this often (ms), so the ticket
        // says who hosts now and a party nobody is in any more cannot come back after a later restart.
        var resumeEvery = party ? Number(party.getAttribute('data-sf-party-resume')) || 0 : 0, resumeTimer = 0;
        // hostAway: Surf answered `waiting` (it restarted and the host has not brought the party back yet). The page then
        // asks again every 5 s without using up PARTY_TRIES, at most PARTY_WAITS times (15 min; Surf says `ended` sooner).
        var hostAway = false, partyWaits = 0, PARTY_WAITS = 180;

        function el(tag, cls) { var e = document.createElement(tag); if (cls) e.className = cls; return e; }
        function link(href, text) { var a = el('a'); a.href = href; a.textContent = text; return a; }
        // Once the party is over for this page, its status line keeps the one next step: nothing else writes it.
        function say(msg, bad) {
            if (!partyStatus || partyOver) return;
            partyStatus.textContent = msg || '';
            partyStatus.classList.toggle('is-bad', Boolean(bad));
        }
        // A member follows the host; the host, a page without a party and a page whose party ended pick for themselves.
        function following() { return Boolean(party) && !isHost && !partyOver; }
        function keyIndex(key) {
            for (var n = 0; n < chs.length; n++) if (chs[n].dataset.sfKey === key) return n;
            return -1;
        }
        function lockControls(on) {
            [prev, next].forEach(function (b) { if (b) { b.disabled = on; b.title = on ? 'The host picks the channel' : ''; } });
        }
        function currentVideo() { return screen.querySelector('video'); }
        function expectedOf(state) {
            if (!state) return 0;
            var at = Number(state.at), base = Number(state.position_s) || 0;
            if (!Number.isFinite(at)) at = Date.now();
            var elapsed = state.playing ? Math.max(0, Date.now() - at) / 1000 : 0;
            return Math.max(0, base + elapsed);
        }
        function applyVideo(v, state) {
            if (!v || !state) return;
            var gen = ++syncGen;
            var seek = function () {
                if (gen !== syncGen || partyOver || currentVideo() !== v) return;
                var target = expectedOf(state);
                try { if (Math.abs(v.currentTime - target) > 2) v.currentTime = target; } catch (e) { /* the playlist may not seek that far */ }
            };
            if (v.readyState >= 1) seek(); else v.addEventListener('loadedmetadata', seek, { once: true });
            if (state.playing) v.play().catch(function () {});
            else v.pause();
        }
        function startVideo(v, d, node) {
            // The party's position belongs to the party's channel only: another clip never takes it, and a member does
            // not start a clip the host is not on.
            var ready = function (autoplay) {
                if (partyState && !partyOver && (!partyState.channel_key || partyState.channel_key === d.sfKey)) {
                    applying = true; applyVideo(v, partyState); applying = false;
                } else if (autoplay && !following()) v.play().catch(function () {});
            };
            if (v.canPlayType('application/vnd.apple.mpegurl')) {
                v.src = d.sfSrc;
                ready(true);
            } else {
                loadHls().then(function (Hls) {
                    if (!Hls || !Hls.isSupported()) {
                        v.src = d.sfSrc;
                        ready(false);
                        return;
                    }
                    if (chs[cur] !== node) return;
                    hls = new Hls({ maxBufferLength: 20 }); hls.loadSource(d.sfSrc); hls.attachMedia(v);
                    hls.on(Hls.Events.MANIFEST_PARSED, function () { ready(true); });
                });
            }
        }

        // Host: tell the party what changed (channel, play/pause, seek). Members never write.
        function postCommand(extra) {
            if (!party || !partyId || !isHost || partyOver || !chs[cur]) return;
            var v = currentVideo();
            var cmd = {
                channel_key: chs[cur].dataset.sfKey || '',
                position_s: v && Number.isFinite(v.currentTime) ? v.currentTime : 0,
                playing: v ? !v.paused : true,
                at: Date.now(),
            };
            if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) cmd[k] = extra[k];
            partyState = cmd;
            fetch(partyPath + '/command', {
                method: 'POST', credentials: 'same-origin',
                headers: { 'content-type': 'application/json', accept: 'application/json' },
                body: JSON.stringify(cmd),
            }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { r: r, b: b }; }); })
                .then(function (x) {
                    if (x.r.ok) return;
                    say((x.b && x.b.detail) || 'That command did not reach the party.', true);
                })
                .catch(function () { say('The party did not answer. It will reconnect.', true); });
        }

        function syncMembers(data) {
            if (!party || !data || partyOver) return;
            var count = party.querySelector('[data-sf-party-members]');
            var host = party.querySelector('[data-sf-party-host-name]');
            if (count && data.members != null) count.textContent = data.members;
            if (host && data.host) host.textContent = data.host;
        }
        function syncChat(url) {
            if (!party || !url || partyOver) return;
            var line = party.querySelector('[data-sf-party-chat]');
            if (!line) { line = el('p', 'sf-party-chat'); line.setAttribute('data-sf-party-chat', ''); party.appendChild(line); }
            line.hidden = false;
            line.replaceChildren();
            var a = el('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Chat in OpenVibe.Chat';
            line.appendChild(a);
            var input = party.querySelector('[data-sf-party-chat-form] input');
            if (input) input.value = url;
        }
        // Surf decides who hosts: every `state` (each connect, so also a reconnect) and `members` event says so, and a
        // page that was promoted or demoted while it was away takes that role, its controls and its chat form.
        function setRole(host) {
            if (!party || partyOver || typeof host !== 'boolean' || host === isHost) return;
            isHost = host;
            party.setAttribute('data-sf-party-is-host', isHost ? '1' : '0');
            lockControls(!isHost);
            if (chatForm) chatForm.hidden = !isHost;
            if (isHost) { party.removeAttribute('data-sf-party-unavailable'); renewTicket(); }
            say(isHost ? 'You are now the host: everyone follows your channel, play and seek.' : 'Following the host.');
        }

        // The host's channel is not in this page's guide (it left the feed, or this page is older than it): say so and
        // stop the clip on screen rather than play another one at the host's position.
        function unavailable() {
            party.setAttribute('data-sf-party-unavailable', partyState.channel_key);
            syncGen += 1;
            var v = currentVideo();
            if (v && !v.paused) { programmatic = Date.now(); v.pause(); }
            say('The host is watching something that is not in your guide yet. ', true);
            if (partyStatus && !partyOver) partyStatus.appendChild(link(partyPath, 'Catch up'));
        }

        function applyCommand(cmd) {
            if (!party || partyOver || !cmd || !cmd.channel_key) return;
            partyState = {
                channel_key: String(cmd.channel_key),
                position_s: Number(cmd.position_s) || 0,
                playing: cmd.playing !== false,
                at: Number(cmd.at) || Date.now(),
            };
            var at = keyIndex(partyState.channel_key);
            if (at < 0) { unavailable(); return; }
            if (party.hasAttribute('data-sf-party-unavailable')) {
                party.removeAttribute('data-sf-party-unavailable');
                say('Following the host.');
            }
            if (at !== cur) {
                show(at, at > cur ? 1 : -1, { fromSync: true });
            } else {
                var v = currentVideo();
                applying = true;
                applyVideo(v, partyState);
                applying = false;
            }
        }

        // Only while this page is in the party (a stream open or opening); a party not back after a restart keeps it.
        function renewTicket() {
            if (!resumeEvery || partyOver || gone() || !partEvent || typeof fetch === 'undefined') return;
            fetch(partyPath + '/ticket', { method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' } })
                .catch(function () { /* the next renewal, or the stream, says more */ });
        }
        if (resumeEvery) resumeTimer = setInterval(renewTicket, Math.max(30000, resumeEvery));

        // Stop listening: the stream and any queued retry.
        function stopTransport() {
            clearTimeout(partyRetry);
            partyRetry = null;
            if (partEvent) { partEvent.close(); partEvent = null; }
        }
        // The TV left the document: nothing of the party may run on for it.
        function gone() {
            if (!detached && !document.body.contains(root)) { detached = true; clearInterval(drift.timer); clearInterval(resumeTimer); stopTransport(); }
            return detached;
        }

        // The party is over for this page: say why once, with the one next step. Syncing, host commands, the chat form
        // and late answers all stop; the TV is this page's own again.
        var ENDED = {
            left: ['You left this party. ', partyPath, 'Rejoin'],
            signin: ['You are signed out. ', '/auth/login?next=' + encodeURIComponent(partyPath), 'Sign in'],
            ended: ['This party has ended: a restart or 30 quiet minutes ends a party. ', '/watch', 'Start a new one'],
        };
        function endParty(reason) {
            if (partyOver) return;
            var why = Object.prototype.hasOwnProperty.call(ENDED, reason) ? reason : 'ended';
            partyOver = true;
            clearInterval(resumeTimer);
            syncGen += 1;
            partyState = null;
            stopTransport();
            party.setAttribute('data-sf-party-ended', why);
            party.removeAttribute('data-sf-party-unavailable');
            lockControls(false);
            if (chatForm) chatForm.hidden = true;
            if (!partyStatus) return;
            partyStatus.textContent = ENDED[why][0];
            partyStatus.classList.add('is-bad');
            partyStatus.appendChild(link(ENDED[why][1], ENDED[why][2]));
        }

        function connectParty() {
            partyRetry = null;
            if (!partyId || partyOver || gone() || typeof EventSource === 'undefined') return;
            var src = partEvent = new EventSource(partyPath + '/events');
            // A stream this page already let go of (closed, replaced, the party over, the TV gone) says nothing more.
            var on = function (name, fn) {
                src.addEventListener(name, function (e) {
                    if (src !== partEvent || partyOver || gone()) return;
                    fn(e);
                });
            };
            var data = function (e) { try { return JSON.parse(e.data) || null; } catch (err) { return null; } };
            var waited = false;   // this stream said `waiting`: Surf is up, so its close is not a failure
            on('waiting', function () {
                waited = true;
                hostAway = true;
                say('Surf restarted. Waiting for the host to come back…');
            });
            on('ended', function (e) { var d = data(e); endParty(d && d.reason); });
            on('open', function () {
                partyTries = 0;
                if (hostAway) return;   // keep saying who it waits for until Surf sends the party again
                say(isHost ? 'You are the host: everyone follows your channel, play and seek.' : 'Following the host.');
            });
            on('state', function (e) {
                var d = data(e); if (!d) return;
                if (hostAway) {
                    hostAway = false; partyWaits = 0;
                    say(d.is_host === true ? 'You are the host: everyone follows your channel, play and seek.' : 'Following the host.');
                }
                setRole(d.is_host);
                syncMembers(d);
                if (d.chat_url) syncChat(d.chat_url);
                if (!isHost) applyCommand(d);
            });
            on('command', function (e) {
                if (isHost) return;   // the host is the source of truth for its own screen
                var d = data(e); if (!d) return;
                applyCommand(d);
            });
            on('members', function (e) {
                var d = data(e); if (!d) return;
                syncMembers(d);
                setRole(d.is_host);
            });
            on('chat', function (e) {
                var d = data(e); if (!d) return;
                if (d.chat_url) syncChat(d.chat_url);
            });
            // Any error (a gateway answer while Surf restarts, a dropped or refused connection) ends this stream here; the
            // page tries again itself, slower each time, and gives up after PARTY_TRIES, so recovery is always bounded.
            on('error', function () {
                stopTransport();
                if (waited) {
                    partyWaits += 1;
                    if (partyWaits > PARTY_WAITS) { say('The host has not come back. Reload the page to try again.', true); return; }
                    partyRetry = setTimeout(connectParty, 5000);
                    return;
                }
                partyTries += 1;
                if (partyTries > PARTY_TRIES) { say('The party is not answering. Reload the page to try again.', true); return; }
                say('Reconnecting to the party…', true);
                partyRetry = setTimeout(connectParty, Math.min(30000, 2000 * partyTries));
            });
        }

        // Members correct drift above 2 s, and follow the host's play/pause.
        function drift() {
            if (gone()) return;
            if (!following() || applying || !partyState || !partyState.channel_key) return;
            if (!chs[cur] || chs[cur].dataset.sfKey !== partyState.channel_key) return;
            var v = currentVideo();
            if (!v || v.readyState < 1 || !Number.isFinite(v.currentTime)) return;
            var target = expectedOf(partyState);
            if (Math.abs(v.currentTime - target) > 2) {
                try { v.currentTime = target; } catch (e) { /* not seekable */ }
            }
            if (partyState.playing && v.paused) { programmatic = Date.now(); v.play().catch(function () {}); }
            else if (!partyState.playing && !v.paused) { programmatic = Date.now(); v.pause(); }
        }
        drift.timer = setInterval(drift, 1000);

        function show(i, dir, opts) {
            if (!chs.length) return;
            opts = opts || {};
            if (following() && !opts.fromSync) {
                say('The host picks the channel and the position. You can leave any time.');
                return;
            }
            cur = (i + chs.length) % chs.length;
            programmatic = Date.now();
            var c = chs[cur], d = c.dataset;
            chs.forEach(function (x, n) { x.classList.toggle('is-on', n === cur); });
            if (hls) { try { hls.destroy(); } catch (e) { /* */ } hls = null; }
            screen.replaceChildren();
            screen.style.setProperty('--sf-dir', dir < 0 ? '-12px' : '12px');
            screen.classList.remove('is-changing'); void screen.offsetWidth; screen.classList.add('is-changing');
            if (d.sfPlayType === 'hls' && d.sfSrc) {
                var v = el('video', 'sf-tv-video'); v.playsInline = true; v.controls = true; v.autoplay = true; v.muted = !screen.dataset.sound;
                if (d.sfThumb) v.poster = d.sfThumb;
                v.setAttribute('data-ov-player', '');
                v.addEventListener('volumechange', function () { if (!v.muted) screen.dataset.sound = '1'; });
                // Host: every play/pause/seek is a command; applying one is not. Members only receive.
                v.addEventListener('play', function () { if (isHost && !applying && Date.now() - programmatic > 500) postCommand(); });
                v.addEventListener('pause', function () { if (isHost && !applying && Date.now() - programmatic > 500) postCommand(); });
                v.addEventListener('seeked', function () { if (isHost && !applying && Date.now() - programmatic > 500) postCommand(); });
                screen.appendChild(v);
                startVideo(v, d, c);
            } else {
                if (d.sfThumb) { var img = el('img', 'sf-tv-poster'); img.src = d.sfThumb; img.alt = ''; screen.appendChild(img); }
                var a = el('a', 'sf-tv-out'); a.href = d.sfPage || '#';
                a.textContent = d.sfKind === 'live' ? 'Watch live on OpenVibe.Live' : 'Play on OpenVibe.Live';
                screen.appendChild(a);
            }
            if (title) title.textContent = (c.querySelector('.sf-ch-body b') || {}).textContent || '';
            if (why) why.textContent = d.sfWhy || '';
            if (kindPill) { kindPill.textContent = LABEL[d.sfKind] || ''; kindPill.className = 'sf-pill sf-pill--' + (d.sfKind || 'clip'); }
            if (meta) {
                meta.replaceChildren();
                if (d.sfChannel) { var l = el('a'); l.href = 'https://openvibe.live/@' + encodeURIComponent(d.sfChannel); l.textContent = '@' + (d.sfDisplayName || d.sfChannel); meta.appendChild(l); }
            }
            if (c.scrollIntoView && window.innerWidth >= 980) c.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
            if (party && isHost && !opts.fromSync) postCommand({ position_s: 0, playing: true, at: Date.now() });
        }

        if (following()) lockControls(true);
        if (prev) prev.addEventListener('click', function () { show(cur - 1, -1); });
        if (next) next.addEventListener('click', function () { show(cur + 1, 1); });
        chs.forEach(function (c, n) {
            c.querySelector('.sf-ch-link').addEventListener('click', function (e) {
                if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                e.preventDefault();
                if (following()) { say('The host picks the channel and the position.'); return; }
                show(n, n > cur ? 1 : -1);
                screen.scrollIntoView && window.innerWidth < 980 && screen.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
            });
        });
        document.addEventListener('keydown', function (e) {
            if (!document.body.contains(root)) return;
            // On a TV the arrows move focus through the guide. Enter picks the channel.
            if (document.documentElement.classList.contains('ov-tv')) return;
            var t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
            if (following()) return;
            if (e.key === 'ArrowDown') { e.preventDefault(); show(cur + 1, 1); } else if (e.key === 'ArrowUp') { e.preventDefault(); show(cur - 1, -1); }
        });
        // A vertical swipe on the screen changes channel (the video's own controls keep their taps).
        var y0 = null, x0 = null;
        screen.addEventListener('touchstart', function (e) { var t = e.touches[0]; y0 = t.clientY; x0 = t.clientX; }, { passive: true });
        screen.addEventListener('touchend', function (e) {
            if (y0 == null) return;
            var t = e.changedTouches[0], dy = t.clientY - y0, dx = t.clientX - x0; y0 = null;
            if (Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(dx) * 1.5) {
                if (following()) { say('The host picks the channel and the position.'); return; }
                show(cur + (dy < 0 ? 1 : -1), dy < 0 ? 1 : -1);
            }
        }, { passive: true });

        // Party bar: the optional Chat room link, and the live member count.
        if (party) {
            if (chatForm) chatForm.addEventListener('submit', function (e) {
                e.preventDefault();
                var input = chatForm.querySelector('input');
                if (!input || partyOver) return;
                fetch(partyPath + '/chat', {
                    method: 'POST', credentials: 'same-origin',
                    headers: { 'content-type': 'application/json', accept: 'application/json' },
                    body: JSON.stringify({ chat_url: input.value }),
                }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { r: r, b: b }; }); })
                    .then(function (x) {
                        if (partyOver) return;
                        if (!x.r.ok) throw new Error((x.b && x.b.detail) || 'That is not a https://openvibe.chat/... link.');
                        syncChat(x.b.chat_url); say('Chat room linked.');
                    })
                    .catch(function (err) { say(err.message, true); });
            });
            connectParty();
        }

        var first = chs[cur];
        if (first && (first.dataset.sfPlayType === 'hls' || party)) show(cur, 1, { fromSync: true });
        if (following() && partyState.channel_key && keyIndex(partyState.channel_key) < 0) unavailable();
    }

    // ── Web: start in the page ────────────────────────────────
    function webForm() {
        var f = document.querySelector('[data-sf-web-form]');
        if (!f || f.dataset.ready) return;
        f.dataset.ready = '1';
        var box = f.querySelector('textarea'), status = document.getElementById('sf-web-status'), btn = f.querySelector('button[type=submit]');
        document.querySelectorAll('[data-sf-example]').forEach(function (b) {
            b.addEventListener('click', function () { box.value = b.getAttribute('data-sf-example'); box.focus(); });
        });
        f.addEventListener('submit', function (e) {
            e.preventDefault();
            var q = box.value.trim();
            if (q.length < 3) { status.textContent = 'Say a little more: at least 3 characters.'; status.classList.add('is-bad'); return; }
            btn.disabled = true; status.classList.remove('is-bad'); status.textContent = 'Starting the agent…';
            fetch('/api/v1/web/tasks', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ query: q }) })
                .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { r: r, b: b }; }); })
                .then(function (x) {
                    if (x.r.status === 401) { location.href = '/auth/login?next=%2Fweb'; return; }
                    if (!x.r.ok || !x.b.page) { throw new Error(x.b.detail || x.b.title || 'That did not start. Try again in a moment.'); }
                    status.textContent = 'Started. Taking you to the task…';
                    location.href = x.b.page;
                })
                .catch(function (err) { btn.disabled = false; status.textContent = err.message; status.classList.add('is-bad'); });
        });
    }

    function webTask() {
        var root = document.querySelector('[data-sf-desk-task]');
        if (!root || root.dataset.ready) return;
        root.dataset.ready = '1';
        var id = root.getAttribute('data-sf-desk-task');
        var base = '/api/v1/web/tasks/' + encodeURIComponent(id);
        var steps = root.querySelector('[data-sf-desk-steps]');
        var seen = {};
        var timer = null;
        var stream = null;
        function safeUrl(value) {
            try { var u = new URL(value); return /^https?:$/.test(u.protocol) ? u.href : null; } catch (_) { return null; }
        }
        function botDesk(value) {
            var u = safeUrl(value);
            return u && new URL(u).origin === 'https://openvibe.bot' && /^\/machines\/dev_[0-9A-HJKMNP-TV-Z]{26}\/screen$/.test(new URL(u).pathname) ? u : null;
        }
        var WORDS = { queued: 'Getting ready', running: 'Working', verifying: 'Checking the answer', succeeded: 'Done', done: 'Done', failed: 'Did not finish', stopped: 'Stopped', cancelled: 'Stopped' };
        var count = root.querySelector('[data-sf-desk-count]');
        var latest = root.querySelector('[data-sf-desk-latest]');
        var still = root.querySelector('[data-sf-desk-still]');
        var stillTimer = null;
        var stillOpen = false;
        // The still (plan 2026-11-07): the Computer's newest frame, every 2 s, only while the page is visible and the
        // task runs. It is same-origin, so the person's cookie is the credential; hidden or ended, it never asks.
        function tickStill() {
            if (!still || !stillOpen || document.hidden) return;
            var url = still.getAttribute('data-src');
            if (!url) return;
            still.src = url + (url.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now();
        }
        function showStill(open) {
            stillOpen = !!open;
            if (!still) return;
            still.hidden = !stillOpen;
            if (stillOpen) {
                if (!stillTimer) stillTimer = setInterval(tickStill, 2000);
                if (!still.getAttribute('src')) tickStill();
            } else {
                if (stillTimer) clearInterval(stillTimer);
                stillTimer = null;
                still.removeAttribute('src');
            }
        }
        if (still) still.addEventListener('error', function () { still.hidden = true; });
        if (still) still.addEventListener('load', function () { if (stillOpen) still.hidden = false; });
        document.addEventListener('visibilitychange', function () {
            if (!still) return;
            if (document.hidden) {
                if (stillTimer) clearInterval(stillTimer);
                stillTimer = null;
            } else if (stillOpen && !stillTimer) {
                stillTimer = setInterval(tickStill, 2000);
                tickStill();
            }
        });
        function snapshot(t) {
            var st = t.state || 'running';
            var open = ['queued', 'running', 'verifying'].includes(st);
            var computer = t.computer && typeof t.computer === 'object' ? t.computer : null;
            var driving = !!(computer && computer.driving);
            root.setAttribute('data-state', st);
            root.querySelector('[data-sf-desk-state]').textContent = WORDS[st] || st;
            var desk = botDesk(t.desk && t.desk.url);
            root.querySelector('[data-sf-desk-note]').textContent = computer
                ? 'On ' + computer.machine + (computer.cost_hint ? ' · ' + computer.cost_hint : '')
                : desk ? 'On a private desk: a real browser of its own' : open ? 'Searching and reading; no desk open' : 'Searched and read the web';
            showStill(open && !!(computer && computer.session_id));
            var takeForm = root.querySelector('[data-sf-desk-takeover-form]');
            if (takeForm) takeForm.hidden = !(desk && open && !driving);
            var giveForm = root.querySelector('[data-sf-desk-giveback-form]');
            if (giveForm) giveForm.hidden = !driving;
            var links = root.querySelector('[data-sf-desk-links]');
            links.hidden = !desk;
            // Tapping the screen opens the full view: the desk, when the task has one (plan Z, 11-07).
            var screen = root.querySelector('[data-sf-desk-screen]');
            if (screen) { if (desk) screen.href = desk; else screen.removeAttribute('href'); }
            if (desk) {
                root.querySelector('[data-sf-desk-watch]').href = desk;
                root.querySelector('[data-sf-desk-takeover]').href = desk;
            }
            var needs = root.querySelector('[data-sf-desk-needs]');
            needs.hidden = !t.needs_you;
            needs.textContent = t.needs_you && t.needs_you.what || '';
            var list = root.querySelector('[data-sf-desk-sources]');
            list.replaceChildren();
            var sources = t.result && Array.isArray(t.result.sources) ? t.result.sources : [];
            sources.forEach(function (value) {
                var url = safeUrl(value);
                if (!url) return;
                var li = document.createElement('li'), a = document.createElement('a'), u = new URL(url);
                a.href = url; a.target = '_blank'; a.rel = 'nofollow noopener noreferrer';
                var host = document.createElement('b'); host.textContent = u.hostname.replace(/^www\./, ''); a.appendChild(host);
                var path = (u.pathname + u.search).replace(/\/$/, '');
                if (path) { var sp = document.createElement('span'); sp.textContent = path.length > 48 ? path.slice(0, 47) + '…' : path; a.appendChild(sp); }
                li.appendChild(a); list.appendChild(li);
            });
            root.querySelector('[data-sf-desk-sources-empty]').hidden = !!list.children.length;
            var acts = root.querySelector('[data-sf-answer-acts]');
            var finalAnswer = t.result && typeof t.result.answer === 'string' ? t.result.answer : '';
            if (acts) acts.hidden = !finalAnswer;
            if (!open && !finalAnswer) root.querySelector('[data-sf-desk-report-empty]').textContent = 'Your agent finished without an answer. Every step below shows how far it got.';
            var answer = t.result && typeof t.result.answer === 'string' ? t.result.answer : '';
            root.querySelector('[data-sf-desk-report]').textContent = answer;
            root.querySelector('[data-sf-desk-report-empty]').hidden = !!answer;
            if (!['queued', 'running', 'verifying'].includes(t.state)) {
                if (timer) clearInterval(timer);
                if (stream) stream.close();
                showStill(false);
                root.setAttribute('data-sf-desk-open', '0'); root.querySelector('[data-sf-desk-steps-note]').textContent = 'The task has ended.';
                if (latest) latest.textContent = '';
            }
        }
        // Copy the answer, with its sources numbered as they show (Opus, 11-07: Surf's result page).
        var copyBtn = root.querySelector('[data-sf-answer-copy]');
        if (copyBtn) copyBtn.addEventListener('click', function () {
            var text = (root.querySelector('[data-sf-desk-report]') || {}).textContent || '';
            var links = Array.prototype.map.call(root.querySelectorAll('[data-sf-desk-sources] a'), function (a, i) { return (i + 1) + '. ' + a.href; });
            if (links.length) text += '\n\nSources:\n' + links.join('\n');
            if (!navigator.clipboard || !text.trim()) return;
            navigator.clipboard.writeText(text.trim()).then(function () {
                copyBtn.textContent = 'Copied';
                setTimeout(function () { copyBtn.textContent = 'Copy the answer'; }, 1500);
            }, function () {});
        });
        function refresh() {
            fetch(base, { credentials: 'same-origin', headers: { accept: 'application/json' } })
                .then(function (r) { if (!r.ok) throw new Error('Task unavailable'); return r.json(); })
                .then(snapshot)
                .catch(function () { root.querySelector('[data-sf-desk-steps-note]').textContent = 'Connection lost. Trying again…'; });
        }
        function step(e) {
            try {
                var item = JSON.parse(e.data);
                if (item.kind === 'end') { if (stream) stream.close(); refresh(); return; }
                if (item.kind !== 'output' || seen[item.seq]) return;
                seen[item.seq] = true;
                var line = document.createElement('li');
                line.className = 'sf-desk-step';
                line.textContent = [item.step === 'tool_call' ? 'Used ' + (item.tool || 'a tool') : item.step === 'tool_result' ? 'Evidence' : 'Step', item.text || item.input || ''].filter(Boolean).join(': ').slice(0, 1000);
                steps.appendChild(line);
                if (count) count.textContent = '(' + steps.children.length + ')';
                if (latest) latest.textContent = line.textContent.slice(0, 140);
                root.querySelector('[data-sf-desk-steps-note]').textContent = 'Updating live as the agent works.';
            } catch (_) { /* ignore a malformed event */ }
        }
        if (window.EventSource) {
            stream = new EventSource(base + '/events');
            ['output', 'state', 'end'].forEach(function (name) { stream.addEventListener(name, step); });
        } else root.querySelector('[data-sf-desk-steps-note]').textContent = 'Open the full task in Actor to see its steps.';
        if (root.getAttribute('data-sf-desk-open') === '1') timer = setInterval(refresh, 3000);
    }

    function run() { runMotif(); homeRest(); tv(); webForm(); webTask(); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
    document.addEventListener('ov:boost:load', run);
})();
