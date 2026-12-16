'use strict';
// Ride's game is tall enough to play on a portrait phone (12-16: at 390 px the 16:9 frame was 201 px tall, the game's
// hold left / hold right pads filling most of it). Measured on production's /ride with this stylesheet: 358 x 477 at
// 390 x 844; landscape phones (812 x 457) and desktops keep 16:9.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'surf.css'), 'utf8');
assert.match(css, /\.sf-game \{ position: relative; aspect-ratio: 16 \/ 9;/, 'wide screens keep 16:9');
assert.match(css, /@media \(max-width: 600px\) and \(orientation: portrait\) \{ \.sf-game \{ aspect-ratio: 3 \/ 4; max-height: 70svh; \} \}/);
console.log('ride-game-phone: the game is tall enough on a portrait phone');
