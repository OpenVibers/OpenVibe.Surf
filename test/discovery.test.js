'use strict';
/** The crawl artifacts: robots.txt, sitemap.xml (the public pages and the Ride maps) and llms.txt. */
const assert = require('assert');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
const { boot, check, done } = require('./helpers/boot');

(async () => {
    const t = await boot();

    await check('robots.txt names the sitemap and keeps crawlers out of the API, sign-in and the task form', async () => {
        const r = await t.get('/robots.txt');
        assert.strictEqual(r.status, 200);
        assert.match(r.headers.get('content-type'), /text\/plain/);
        assert.match(r.text, /Sitemap: https:\/\/openvibe\.surf\/sitemap\.xml/);
        assert.match(r.text, /Disallow: \/api\//);
        assert.match(r.text, /Disallow: \/auth\//);
        assert.match(r.text, /Disallow: \/web\/go/);
    });

    await check('sitemap.xml lists the five public pages and the maps Games lists', async () => {
        const r = await t.get('/sitemap.xml');
        assert.strictEqual(r.status, 200);
        assert.match(r.headers.get('content-type'), /application\/xml/);
        for (const path of ['/', '/ride', '/watch', '/web', '/developers']) {
            assert.ok(r.text.includes(`<loc>https://openvibe.surf${path}</loc>`), `sitemap has ${path}`);
        }
        assert.match(r.text, /<loc>https:\/\/openvibe\.surf\/ride\/surf_lagoon<\/loc>/);
        // lastmod is the day STATUS.json was last updated, on every URL, whatever the year.
        const updated = String(require('../STATUS.json').updated).slice(0, 10);
        assert.match(updated, /^\d{4}-\d{2}-\d{2}$/);
        const urls = r.text.match(/<url>[\s\S]*?<\/url>/g) || [];
        assert.ok(urls.length >= 6, `${urls.length} urls`);
        for (const u of urls) assert.ok(u.includes(`<lastmod>${updated}</lastmod>`), u);
    });

    await check('llms-full.txt (SEO-33): the site in full, from the same descriptor as llms.txt', async () => {
        const r = await t.get('/llms-full.txt');
        assert.strictEqual(r.status, 200);
        assert.match(r.headers.get('content-type') || '', /^text\/plain/);
        assert.ok(r.text.startsWith('# OpenVibe.Surf'), r.text.slice(0, 60));
        assert.ok(r.text.length > 500, `${r.text.length} characters`);
        assert.match(r.text, /## About\n\n### /);
    });

    await check('llms.txt describes the room, its three surfs, machine-readable routes and command line', async () => {
        const r = await t.get('/llms.txt');
        assert.strictEqual(r.status, 200);
        assert.match(r.text, /# OpenVibe\.Surf/);
        assert.match(r.text, /Ride maps, surf the web, surf what's on/i);
        assert.match(r.text, /https:\/\/openvibe\.surf\/api\/v1\/watch\/feed\?topic=all/);
        assert.match(r.text, /https:\/\/openvibe\.surf\/api\/v1\/ride\/maps/);
        assert.match(r.text, /https:\/\/openvibe\.live/);
        assert.match(r.text, /https:\/\/openvibe\.games/);
        assert.match(r.text, /https:\/\/openvibe\.actor/);
        // AGT-5: each of its own pages at the Markdown twin, an Optional section last.
        assert.match(r.text, /\[OpenVibe\.Surf\]\(https:\/\/openvibe\.surf\/index\.md\)/, 'the home is /index.md');
        assert.match(r.text, /\[Ride\]\(https:\/\/openvibe\.surf\/ride\.md\)/, 'a page is its twin');
        assert.match(r.text, /\[For developers\]\(https:\/\/openvibe\.surf\/developers\.md\)/);
        assert.match(r.text, /\[The Watch feed \(JSON\)\]\(https:\/\/openvibe\.surf\/api\/v1\/watch\/feed\?topic=all\)/, 'an API URL keeps its URL');
        assert.match(r.text, /\n## Optional\n/);
        assert.match(r.text, /\n## Optional\n\n[\s\S]*\[Sitemap\]\(https:\/\/openvibe\.surf\/sitemap\.xml\)/);
        assert.strictEqual(r.text.lastIndexOf('\n## '), r.text.indexOf('\n## Optional'), 'Optional is the last section');
        assert.match(r.text, /## Command line/);
        assert.ok(r.text.includes(`curl -fsS "https://openvibe.surf/api/v1/watch/feed?topic=live" | jq '.items | map({kind, title}) | .[0:5]'`));
        assert.ok(r.text.includes(`curl -fsS "https://openvibe.surf/api/v1/ride/maps" | jq '.maps | map({id, name}) | .[0:5]'`));
        assert.ok(r.text.includes(`curl -fsS "https://openvibe.surf/developers.md" | head -20`));
        assert.ok(r.text.indexOf('## Command line') < r.text.indexOf('## Optional'), 'command line comes before Optional');
        // Execute all three full recipe commands from llms.txt against this booted server.
        const block = /## Command line[\s\S]*?```sh\n([\s\S]*?)```/.exec(r.text);
        assert.ok(block, 'fenced Command line shell block');
        const commands = block[1].split('\n').map((line) => line.trim()).filter((line) => line.startsWith('curl '));
        assert.strictEqual(commands.length, 3, 'three recipe commands');
        const run = async (command) => (await execFileAsync('sh', ['-c', command.replaceAll('https://openvibe.surf', t.base)], { encoding: 'utf8' })).stdout;
        const watchOut = await run(commands[0]);
        const watchItems = JSON.parse(watchOut);
        assert.ok(Array.isArray(watchItems) && watchItems.length >= 1 && watchItems.length <= 5, 'watch recipe returns up to five mapped items');
        assert.ok(watchItems.every((it) => it && typeof it.kind === 'string' && typeof it.title === 'string'), 'watch recipe maps kind and title');
        const rideOut = await run(commands[1]);
        const rideMaps = JSON.parse(rideOut);
        assert.ok(Array.isArray(rideMaps) && rideMaps.length >= 1 && rideMaps.length <= 5, 'ride recipe returns up to five mapped maps');
        assert.ok(rideMaps.every((m) => m && typeof m.id === 'string' && typeof m.name === 'string'), 'ride recipe maps id and name');
        // A normal HTML visit comes first: the Markdown recipe uses the verified /developers.md twin, so a cached
        // HTML page (which varies only by Cookie) cannot be served to the Markdown command.
        const warmHtml = await t.get('/developers', { headers: { Accept: 'text/html' } });
        assert.strictEqual(warmHtml.status, 200);
        assert.match(warmHtml.headers.get('content-type') || '', /^text\/html/);
        const mdOut = await run(commands[2]);
        assert.ok(mdOut.replace(/\n$/, '').split('\n').length <= 20, 'Markdown recipe pipes through head');
        assert.match(mdOut, /^---\n[\s\S]*title:/, 'Markdown recipe returns the Markdown twin after the HTML visit, not HTML');
        assert.ok(!/<\/?(?:html|head|body)\b/i.test(mdOut), 'Markdown recipe output is not HTML');
        const own = [...r.text.matchAll(/\]\((https:\/\/openvibe\.surf[^)\s]*)\)( \(HTML\))?/g)];
        assert.ok(own.length > 8, String(own.length));
        for (const [, url, html] of own) {
            const p = new URL(url).pathname;
            assert.ok(p.endsWith('.md') || /\.[a-z0-9]+$/.test(p) || p.startsWith('/api/') || html, `${url} is a twin, a file or marked (HTML)`);
        }
    });

    await t.close();
    done();
})().catch((err) => { console.error(err); process.exit(1); });
