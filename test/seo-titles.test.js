'use strict';
// M6-1: one shared home summary (157 chars) serves the layout default, the
// home JSON-LD and the llms summary; the default title leads with the room
// line and carries the brand suffix. The discovery copy ran 300 chars and the
// JSON-LD used a third sentence.
delete process.env.NODE_USE_ENV_PROXY;
process.env.NO_PROXY = '127.0.0.1,localhost';
const assert = require('assert');
const http = require('http');
const express = require('express');
const { layout } = require('../server/render/layout');
const views = require('../server/views');
const { createDiscoveryRoutes, DESCRIPTION } = require('../server/http/discovery');

const SHARED = "Ride maps, surf the web, surf what's on. Ride CS-style surf maps in the browser, surf what is live on OpenVibe.Live, and let an agent browse the web for you.";
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const titleOf = (html) => decode((html.match(/<title>([^<]*)<\/title>/) || [])[1] || '');
const metaOf = (html, name) => decode((html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`)) || [])[1] || '');

function get(server, path) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: server.address().port, path, agent: false }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (d) => { body += d; });
            res.on('end', () => resolve({ status: res.statusCode, body }));
        }).on('error', reject);
    });
}

let failed = 0;
const check = async (name, fn) => {
    try { await fn(); console.log(`  ✓ ${name}`); }
    catch (e) { failed++; console.log(`  ✗ ${name}\n      ${e.message}`); }
};

(async () => {
    await check('the home view serves the shared summary and suffixed searched title', () => {
        const html = String(views.home({ feed: null }));
        assert.strictEqual(titleOf(html), "Ride maps, surf the web, surf what's on · OpenVibe.Surf");
        assert.ok(titleOf(html).length <= 60, `home title too long (${titleOf(html).length})`);
        assert.strictEqual(metaOf(html, 'description'), SHARED);
        assert.strictEqual(metaOf(html, 'og:description'), SHARED);
        assert.strictEqual(metaOf(html, 'twitter:description'), SHARED);
        assert.ok(SHARED.length <= 160, `shared summary too long (${SHARED.length})`);
        assert.ok(html.includes(SHARED), 'JSON-LD carries the shared summary');
        assert.strictEqual(DESCRIPTION, SHARED, 'discovery DESCRIPTION is the shared summary');
    });

    await check('layout defaults match the served home head', () => {
        const html = String(layout({ body: '<p>x</p>', path: '/' }));
        assert.strictEqual(titleOf(html), "Ride maps, surf the web, surf what's on · OpenVibe.Surf");
        assert.strictEqual(metaOf(html, 'description'), SHARED);
    });

    await check('served llms.txt summary is the shared summary', async () => {
        const app = express();
        app.use(createDiscoveryRoutes({ config: { baseUrl: 'https://openvibe.surf' }, ride: { maps: async () => ({ maps: [] }) } }));
        const server = app.listen(0, '127.0.0.1');
        await new Promise((r) => server.once('listening', r));
        try {
            const llms = await get(server, '/llms.txt');
            assert.strictEqual(llms.status, 200);
            assert.ok(llms.body.includes(`> ${SHARED}`), 'llms.txt summary is the shared summary');
        } finally { server.close(); }
    });

    if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
    console.log('\nall passed');
})().catch((e) => { console.error(e); process.exit(1); });
