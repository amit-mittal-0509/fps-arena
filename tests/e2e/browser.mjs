import { existsSync } from 'node:fs';
import { createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { createAuth } from '../../server/auth.ts';

export const dist = resolve(import.meta.dirname, '../../dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff' };

/** Stands in for Google's token endpoint: the test puts the claims it wants in the code itself. */
const fakeGoogle = async (_url, { body }) => { const claims = { iss: 'https://accounts.google.com', aud: 'test-client', exp: Date.now() / 1000 + 60, email_verified: true, ...JSON.parse(body.get('code')) }; return Response.json({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x` }); };

/** Signs in through the real endpoints and returns the session cookie. */
async function signIn(url) {
  const a = await fetch(`${url}api/auth/google`, { redirect: 'manual' }), q = new URL(a.headers.get('location')).searchParams, code = JSON.stringify({ nonce: q.get('nonce'), email: 'player@example.com', name: 'Player' });
  const b = await fetch(`${url}api/auth/google/callback?${new URLSearchParams({ state: q.get('state'), code })}`, { redirect: 'manual', headers: { cookie: a.headers.getSetCookie()[0].split(';')[0] } });
  const [name, value] = b.headers.getSetCookie().find(c => c.startsWith('afterhours_session=')).split(';')[0].split('='); return { name, value, url };
}

export function serve() {
  let auth;
  const server = createServer(async (req, res) => {
    if (await auth(req, res)) return;
    const path = normalize(new URL(req.url, 'http://x').pathname), file = join(dist, path === '\\' || path === '/' ? 'index.html' : path);
    if (!file.startsWith(dist) || !existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }); createReadStream(file).pipe(res);
  });
  return new Promise(ok => server.listen(0, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${server.address().port}/`;
    auth = createAuth({ clientId: 'test-client', clientSecret: 'test-secret', allowedEmails: ['player@example.com'], baseUrl: url }, fakeGoogle); ok({ url, close: () => server.close() });
  }));
}
/** Serves the no-sign-in build the way GitHub Pages does: plain files under the repository's path. */
export function servePages() {
  const root = resolve(import.meta.dirname, '../../dist-pages'), prefix = '/fps-arena/';
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x'), file = join(root, pathname.slice(prefix.length) || 'index.html');
    if (!pathname.startsWith(prefix) || !file.startsWith(root) || !existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }); createReadStream(file).pipe(res);
  });
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${server.address().port}${prefix}`, close: () => server.close() })));
}
/** Uses an installed browser: CHROME_PATH if set, otherwise Chrome, then Edge. */
export async function launch() {
  const args = ['--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'], tries = process.env.CHROME_PATH ? [{ executablePath: process.env.CHROME_PATH }] : [{ channel: 'chrome' }, { channel: 'msedge' }];
  let error; for (const t of tries) try { return await chromium.launch({ ...t, args }); } catch (e) { error = e; } throw error;
}
/** Opens a page that records every console error, page error and unexpected network request. */
export async function open(browser, url, quality = 'medium', ready = '#start', device = { viewport: { width: 1280, height: 720 } }) {
  const context = await browser.newContext(device), page = await context.newPage(), problems = [];
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`console ${m.type()}: ${m.text()}`); });
  page.on('pageerror', e => problems.push(`page error: ${e.message}`));
  page.on('request', r => { const u = r.url(); if (!u.startsWith(url.split('?')[0].replace(/index\.html$/, '')) && !/^(data|blob):/.test(u)) problems.push(`outside request: ${u}`); });
  // Seed the quality only when nothing is saved, so scenarios can still test saving.
  await page.addInitScript(q => { try { localStorage.getItem('afterhours.profile.v1') ?? localStorage.setItem('afterhours.profile.v1', JSON.stringify({ settings: { quality: q } })); } catch { /* storage blocked */ } }, quality);
  if (ready === '#start' && !url.includes('/fps-arena/')) await context.addCookies([await signIn(new URL('/', url).href)]);
  await page.goto(url); await page.waitForSelector(ready, { state: 'visible' });
  return { page, context, problems };
}
