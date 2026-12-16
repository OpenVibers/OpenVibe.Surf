'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const view = fs.readFileSync(path.join(__dirname, '..', 'server', 'views', 'index.js'), 'utf8');
assert.ok(view.includes("rowKind !== 'live' && it.duration_seconds != null"), 'live guide rows never show a clip duration');
assert.ok(!view.includes("${it.duration_seconds != null ? `<span class=\"sf-ch-len\">"), 'the old unconditional duration is gone');
console.log('ui-notes-targets: Surf live guide rows omit duration: passed');
