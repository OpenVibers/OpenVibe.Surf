'use strict';
// A still Surf page costs little (2026-11-28; idle at 4x CPU the home kept the main thread busy 5.4 s of every 8 s):
// - the run motif's timer ticks twenty times a second, only while it is on screen and the tab is in front (it rewrote
//   its text every frame for as long as the page was open);
// - the speed lines turn on a holder and only move inside it, with no var() in their keyframes (the compositor draws them);
// - the demo's current step and the party dot pulse as rings of their own that only grow and fade (no box-shadow);
// - sf-pulse is gone: it was defined twice, the second silently replacing the first.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const js = read('public/js/surf.js');
assert.ok(js.includes('timer = setInterval(tick, 50)'), 'the timer ticks twenty times a second');
assert.ok(!/requestAnimationFrame\(tick\)/.test(js), 'not every frame');
assert.ok(js.includes('new IntersectionObserver(') && js.includes("addEventListener('visibilitychange'"), 'only while on screen and in front');

const css = read('public/css/surf.css');
const frames = (name) => (new RegExp(`@keyframes ${name} \\{([^\\n]*)\\}`).exec(css) || [])[1] || '';
const speed = frames('sf-speed');
assert.ok(speed && !/var\(/.test(speed) && !/rotate/.test(speed), `the speed lines' keyframes read no variable: ${speed}`);
assert.ok(/\.sf-run-speed b \{[^}]*transform: rotate\(calc\(var\(--i\) \* 40deg - 160deg\)\)/.test(css), 'the holder carries the turn');
assert.ok(read('server/views/index.js').includes('<b style="--i:${i}"><i></i></b>'), 'each line has its holder');
for (const name of ['sf-ring', 'sf-ring-wide']) {
    const f = frames(name);
    assert.ok(f && /transform: scale/.test(f) && !/box-shadow/.test(f), `${name} only grows and fades: ${f}`);
}
assert.ok(!/@keyframes sf-pulse|@keyframes sf-party-pulse/.test(css), 'the box-shadow pulses are gone');
assert.ok(!/is-now::before \{[^}]*animation/.test(css), 'the step marker itself does not animate (its ::after ring does)');
console.log('idle-composited: the timer rests off screen; lines and rings move on the compositor');
