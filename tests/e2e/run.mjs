import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dist, launch, open, serve, servePages } from './browser.mjs';

const shots = join(import.meta.dirname, 'output'); mkdirSync(shots, { recursive: true });
const site = await serve(), pages = await servePages(), browser = await launch(), url = `${site.url}?debug`;
/** Runs in the page; `g` is the debug hook, `w` the live match. */
const js = (page, fn, arg) => page.evaluate(`(${fn})(window.afterhours, window.afterhours.world, ${JSON.stringify(arg)})`);
/** Polls through the debugger: the page's security policy rightly blocks in-page string evaluation. */
async function until(page, fn, timeout = 8000) { for (const end = Date.now() + timeout; !(await js(page, fn));) { if (Date.now() > end) throw new Error(`timed out waiting for ${fn}`); await page.waitForTimeout(25); } }
const begin = async page => { await page.click('#start'); await until(page, g => g.screen === 'playing' && !!document.pointerLockElement); };
/** Stops waves so a scenario controls exactly which bots exist. */
const calm = page => js(page, (g, w) => { w.phaseT = 1e9; });

const scenarios = {
  async 'movement, weapons, reload, frag and pause by real input'(page) {
    await begin(page); await calm(page);
    const x = await js(page, (g, w) => { w.player.x = 5; w.player.z = 5; w.player.yaw = 0; return w.player.x; });
    await page.keyboard.down('w'); await page.waitForTimeout(500); await page.keyboard.up('w'); assert(await js(page, (g, w) => w.player.x) > x + 1.2, 'W moves forward');
    await page.keyboard.press('Space'); await until(page, (g, w) => w.player.y > 0.4); await until(page, (g, w) => w.player.grounded);
    await page.keyboard.press('c'); await until(page, (g, w) => w.player.crouch === 1); await page.keyboard.press('c'); await until(page, (g, w) => w.player.crouch === 0);
    for (const [k, id, name] of [['1', 'pistol', 'AH/09'], ['3', 'shotgun', 'BREAKER'], ['4', 'marksman', 'LONGSHOT'], ['2', 'carbine', 'VK-4']]) { await page.keyboard.press(k); await until(page, `(g, w) => w.player.weapon === '${id}'`); assert.equal(await page.textContent('#weapon-name'), name); }
    await page.mouse.wheel(0, 100); await until(page, (g, w) => w.player.weapon === 'shotgun'); await page.keyboard.press('q'); await until(page, (g, w) => w.player.weapon === 'carbine' && w.player.equipT === 0);
    await page.mouse.down(); await page.waitForTimeout(400); await page.mouse.up(); const mag = await js(page, (g, w) => w.player.ammo.carbine.mag); assert(mag < 28, `holding fire is automatic (${mag})`);
    await page.keyboard.press('r'); await until(page, (g, w) => w.player.reloadT > 0); await until(page, (g, w) => w.player.ammo.carbine.mag === 30); assert.equal(await page.textContent('#mag'), '30');
    await page.keyboard.press('g'); await until(page, (g, w) => w.grenades.length === 1); await until(page, (g, w) => w.grenades.length === 0); assert.equal(await page.textContent('#frags'), '1');
    const yaw = await js(page, (g, w) => w.player.yaw); await page.mouse.move(700, 360); await page.mouse.move(860, 360, { steps: 4 }); await page.waitForTimeout(80); assert(await js(page, (g, w) => w.player.yaw) !== yaw, 'mouse turns the view');
    await page.keyboard.press('p'); await page.waitForSelector('#pause', { state: 'visible' }); const t = await js(page, (g, w) => w.time); await page.waitForTimeout(300); assert.equal(await js(page, (g, w) => w.time), t, 'paused world is frozen');
    await page.screenshot({ path: join(shots, 'pause.png') }); await page.click('#resume'); await until(page, g => g.screen === 'playing');
    await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await page.waitForSelector('#pause', { state: 'visible' });
    await page.click('#restart'); await until(page, (g, w) => g.screen === 'playing' && w.time < 1); await page.keyboard.press('p'); await page.click('#quit'); await page.waitForSelector('#menu', { state: 'visible' });
  },
  async 'aiming and killing a bot with the mouse'(page) {
    await begin(page); await calm(page);
    await js(page, (g, w) => { w.player.x = 5; w.player.z = 5; w.player.yaw = -0.25; w.spawn('rook', { x: 15, z: 5 }); setInterval(() => { w.player.hp = 100; }, 20); });
    let mx = 640, my = 360; await page.mouse.move(mx, my); await page.mouse.down({ button: 'right' });
    let peakAds = 0;
    for (let i = 0; i < 150; i++) {
      const s = await js(page, (g, w) => { const b = w.bots.find(b => !b.dead), p = w.player; if (!b) return null; const a = Math.atan2(b.z - p.z, b.x - p.x) - p.yaw - p.recoilY, e = Math.atan2(1.15 - w.eye.y, Math.hypot(b.x - p.x, b.z - p.z)) - p.pitch - p.recoilP; return { a: Math.atan2(Math.sin(a), Math.cos(a)), e, ads: p.ads }; });
      if (!s) break;
      peakAds = Math.max(peakAds, s.ads);
      const k = 0.0022 * (1 - 0.28 * s.ads), dx = Math.max(-90, Math.min(90, s.a / k * 0.8)), dy = Math.max(-90, Math.min(90, -s.e / k * 0.8));
      if (mx + dx < 5 || mx + dx > 1275 || my + dy < 5 || my + dy > 715) { mx = 640; my = 360; await page.mouse.move(mx, my); continue; }
      mx += dx; my += dy; await page.mouse.move(mx, my); await page.mouse.down(); await page.waitForTimeout(40); await page.mouse.up();
    }
    const s = await js(page, (g, w) => ({ ...w.stats })); assert.equal(s.kills, 1, `one kill, got ${JSON.stringify(s)}`); assert(s.hits > 1); assert(peakAds > 0.9, 'right mouse aims');
    assert.match(await page.textContent('#feed'), /ROOK/); assert(Number(await page.textContent('#score')) >= 100); await page.mouse.up({ button: 'right' });
  },
  async 'full operation to victory, best score saved, replay'(page) {
    await begin(page);
    await js(page, (g, w) => { window.k = setInterval(() => { w.player.hp = 100; if (w.phase === 'intermission') w.phaseT = Math.min(w.phaseT, 0.2); w.spawnT = 0; for (const b of w.bots) if (!b.dead) w.hurtBot(b, 1e4, false, 'carbine'); }, 50); });
    await page.waitForSelector('#results', { state: 'visible', timeout: 45_000 }); await page.evaluate(() => clearInterval(window.k));
    assert.equal(await page.textContent('#result-title'), 'SECTOR SECURED'); assert.equal(await page.textContent('#result-best'), 'NEW BEST SCORE'); assert.match(await page.textContent('#result-stats'), /WAVE5KILLS35/); await page.screenshot({ path: join(shots, 'victory.png') });
    await page.click('#to-menu'); assert.match(await page.textContent('#best'), /BEST SCORE [\d,]+/); await page.reload(); await page.waitForSelector('#start'); assert.match(await page.textContent('#best'), /BEST SCORE [\d,]+/, 'best score survives a reload');
    await begin(page); assert.equal(await js(page, (g, w) => w.stats.score), 0);
  },
  async 'bots find and defeat a player who hides'(page) {
    await page.click('[data-value=hard]'); await begin(page); await page.waitForTimeout(4500);
    assert(await js(page, (g, w) => w.wave === 1 && w.bots.length >= 3), 'a squad has spawned');
    await page.waitForSelector('#results', { state: 'visible', timeout: 45_000 }); assert.equal(await page.textContent('#result-title'), 'ELIMINATED'); assert.match(await page.textContent('#result-tag'), /HARD/); await page.screenshot({ path: join(shots, 'defeat.png') });
    await page.click('#again'); await until(page, (g, w) => g.screen === 'playing' && w.player.hp === 100);
  },
  async 'settings apply, persist, and survive corrupt saves'(page) {
    await page.click('#open-settings'); for (const [n, v] of [['fov', '105'], ['sensitivity', '2'], ['volume', '0']]) await page.locator(`[name=${n}]`).fill(v);
    for (const q of ['low', 'medium', 'high', 'low']) { await page.selectOption('[name=quality]', q); await page.waitForTimeout(150); } await page.check('[name=invertY]'); await page.click('#settings-form .primary');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'open-settings', 'focus returns'); await page.click('[data-value=terminal]'); await page.click('[data-value=survival]'); await page.reload(); await page.waitForSelector('#start');
    assert.equal(await page.getAttribute('[data-value=terminal]', 'aria-pressed'), 'true'); assert.equal(await page.getAttribute('[data-value=survival]', 'aria-pressed'), 'true'); await page.click('#open-settings'); assert.equal(await page.inputValue('[name=fov]'), '105'); assert(await page.isChecked('[name=invertY]')); await page.keyboard.press('Escape');
    await begin(page); assert.equal(await page.textContent('#hud-map'), 'TERMINAL'); await page.waitForTimeout(300);
    for (const bad of ['{oops', '[]', '{"settings":{"fov":"x","sensitivity":9999,"quality":"ultra"},"map":"nope","mode":"__proto__","best":{"pit/operation/medium":"a"}}']) { await page.evaluate(v => localStorage.setItem('afterhours.profile.v1', v), bad); await page.reload(); await page.waitForSelector('#start'); assert.equal(await page.textContent('#best'), 'NO SCORE YET'); }
  },
  async 'Google sign-in shows the avatar, persists, and signs out'(page, problems) {
    let claims, photo = true; const note = text => page.locator('#account-note', { hasText: text }).waitFor({ timeout: 8000 });
    // Redirect targets cannot be intercepted, so Google is replaced at our own redirect to it.
    await page.route('**/api/auth/google', async r => { const res = await r.fetch({ maxRedirects: 0 }), to = new URL(res.headers().location); assert.equal(to.host, 'accounts.google.com'); const q = to.searchParams, back = new URL(q.get('redirect_uri')); back.search = new URLSearchParams({ state: q.get('state'), ...(claims ? { code: JSON.stringify({ nonce: q.get('nonce'), ...claims }) } : { error: 'access_denied' }) }); return r.fulfill({ headers: { 'content-type': 'text/html', 'set-cookie': res.headers()['set-cookie'] }, body: `<script>location.replace(${JSON.stringify(back.href)})</script>` }); });
    await page.route('https://*.googleusercontent.com/**', r => photo ? r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#7b4dff"/><circle cx="48" cy="38" r="17" fill="#fff"/><circle cx="48" cy="92" r="32" fill="#fff"/></svg>' }) : r.fulfill({ status: 404 }));
    await note('Sign in to play'); assert(await page.isHidden('#start')); assert.equal(await page.evaluate(() => document.activeElement.id), 'sign-in');
    for (const id of ['start', 'again', 'restart']) await page.evaluate(i => document.getElementById(i).click(), id); assert.equal(await js(page, g => g.screen), 'menu', 'no match starts while signed out'); await page.screenshot({ path: join(shots, 'signed-out.png') });
    await page.click('#sign-in'); await note('cancelled'); assert(!page.url().includes('auth='), 'the result is removed from the address');
    claims = { email: 'stranger@example.com', name: 'Stranger' }; await page.click('#sign-in'); await note('allowed list'); await page.waitForSelector('#sign-in', { state: 'visible' });
    claims = { email: 'Player@example.com', name: 'Test <b>Player</b>', picture: 'https://lh3.googleusercontent.com/a/test=s96-c' }; await page.click('#sign-in'); await page.waitForSelector('#avatar', { state: 'visible' });
    assert(await page.evaluate(() => document.getElementById('avatar').naturalWidth) > 0); assert.equal(await page.textContent('#user-name'), 'Test <b>Player</b>', 'names are shown as text'); assert(await page.isHidden('#sign-in')); assert.equal(await page.evaluate(() => document.cookie), '', 'the page cannot read the session');
    await page.screenshot({ path: join(shots, 'signed-in.png') });
    photo = false; await page.reload(); await page.waitForSelector('#avatar-initial', { state: 'visible' }); assert.equal(await page.textContent('#avatar-initial'), 'T');
    await page.click('#start'); await page.waitForSelector('#hud', { state: 'visible' }); await page.keyboard.press('p'); await page.click('#quit');
    await page.click('#sign-out'); await page.waitForSelector('#sign-in', { state: 'visible' }); await page.reload(); await page.waitForSelector('#sign-in', { state: 'visible' }); assert(await page.isHidden('#profile')); assert(await page.isHidden('#start'), 'signing out locks the game again');
    // The photo host and the deliberately missing photo are expected here; anything else still fails the test.
    problems.splice(0, problems.length, ...problems.filter(p => !/^outside request: https:\/\/lh3\.googleusercontent\.com\/|status of 404/.test(p)));
  },
  async 'keyboard-only play'(page) {
    assert.equal(await page.evaluate(() => document.activeElement.id), 'start'); await page.keyboard.press('Enter'); await until(page, g => g.screen === 'playing'); await calm(page);
    const y = await js(page, (g, w) => { w.player.x = 9; w.player.z = 5; return w.player.yaw; }); await page.keyboard.down('ArrowRight'); await page.waitForTimeout(250); await page.keyboard.up('ArrowRight'); assert(await js(page, (g, w) => w.player.yaw) > y + 0.2);
    // The pistol fires once per press, however long a busy machine keeps the key down.
    await page.keyboard.press('1'); await until(page, (g, w) => w.player.weapon === 'pistol' && w.player.equipT === 0);
    await page.keyboard.press('f'); await until(page, (g, w) => w.stats.shots === 1); await page.keyboard.down('v'); await until(page, (g, w) => w.player.ads === 1); await page.keyboard.up('v');
  },
  async 'every map renders'(page) {
    await page.click('#open-settings'); await page.selectOption('[name=quality]', 'medium'); await page.click('#settings-form .primary');
    for (const m of ['pit', 'foundry', 'terminal']) {
      await page.click(`[data-value=${m}]`); await page.waitForTimeout(150); await begin(page); await page.waitForTimeout(500); await page.screenshot({ path: join(shots, `${m}.png`) });
      const lit = await js(page, g => { const c = document.createElement('canvas'); c.width = 64; c.height = 36; const x = c.getContext('2d'); return new Promise(r => requestAnimationFrame(() => { x.drawImage(document.getElementById('game'), 0, 0, 64, 36); const d = x.getImageData(0, 0, 64, 36).data, s = new Set(); for (let i = 0; i < d.length; i += 4) s.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`); r(s.size); })); });
      assert(lit > 12, `${m} shows a varied picture (${lit} colours)`); await page.keyboard.press('p'); await page.click('#quit');
    }
  },
  async 'restarting does not leak GPU memory'(page) {
    const sizes = []; for (let i = 0; i < 6; i++) { await begin(page); await js(page, (g, w) => { for (const k of ['rook', 'jackal', 'kestrel', 'bastion']) w.spawn(k); w.stats.score = 0; }); await page.waitForTimeout(150);
      // Shared bot models upload when first seen. Draw everything, seen or not, so that never looks like growth.
      await js(page, g => g.renderer.scene.traverse(o => { o.frustumCulled = false; })); await page.waitForTimeout(150); await page.keyboard.press('p'); await page.click('#quit'); await page.waitForTimeout(60); sizes.push(await js(page, g => ({ ...g.renderer.gl.info.memory }))); }
    assert(sizes[5].geometries <= sizes[1].geometries + 2 && sizes[5].textures <= sizes[1].textures + 2, JSON.stringify(sizes));
  },
};
const fromDisk = { async 'opened from disk, explains that sign-in needs the server'(page) { assert.match(await page.textContent('#account-note'), /npm run dev/); assert(await page.isHidden('#start') && await page.isHidden('#sign-in')); assert(await page.evaluate(() => document.fonts.check('800 20px "Barlow Condensed"')), 'fonts are bundled'); } };

const onPages = { async 'GitHub Pages build plays without sign-in'(page) {
  assert(await page.isHidden('#sign-in') && await page.isHidden('#profile') && await page.isHidden('#account-note')); await begin(page); await until(page, (g, w) => w.time > 0.5);
  await page.keyboard.press('p'); await page.click('#restart'); await until(page, g => g.screen === 'playing');
} };

const PHONE = { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 };
const onPhone = { async 'phone: move, look, shoot, swap, pause and turn the screen by touch'(page) {
  const cdp = await page.context().newCDPSession(page), fingers = new Map();
  const send = type => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...fingers].map(([id, [x, y]]) => ({ id, x, y })) });
  const down = (id, x, y) => { fingers.set(id, [x, y]); return send('touchStart'); }, move = (id, x, y) => { fingers.set(id, [x, y]); return send('touchMove'); }, up = id => { const [x, y] = fingers.get(id); fingers.delete(id); return cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ id, x, y }] }); }; // Lists the finger that lifts, not the ones left.
  const middle = async sel => { const b = await page.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const state = () => js(page, (g, w) => ({ x: w.player.x, yaw: w.player.yaw, sprint: w.player.sprinting, shots: w.stats.shots }));
  const fits = async () => { const { width, height } = page.viewportSize(), boxes = []; for (const s of ['#touch-fire', '#touch-aim', '#touch-jump', '#touch-crouch', '#touch-reload', '#touch-frag', '#touch-pause', '#slot-pistol', '#slot-carbine', '#slot-shotgun', '#slot-marksman']) { const b = await page.locator(s).boundingBox(); assert(b.width >= 44 && b.height >= 44, `${s} is big enough`); assert(b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height, `${s} is on screen`); for (const [o, c] of boxes) assert(b.x >= c.x + c.width || c.x >= b.x + b.width || b.y >= c.y + c.height || c.y >= b.y + b.height || Math.hypot(b.x + b.width / 2 - c.x - c.width / 2, b.y + b.height / 2 - c.y - c.height / 2) >= (b.width + c.width) / 2, `${s} is clear of ${o}`); boxes.push([s, b]); } };

  const button = await page.locator('#start').boundingBox(); assert(button.y + button.height <= 390, 'start is visible without scrolling');
  await page.tap('#start'); await until(page, g => g.screen === 'playing'); await calm(page); await page.waitForSelector('#touch-fire', { state: 'visible' }); await fits();
  assert(!await page.evaluate(() => document.getElementById('prompt').classList.contains('on')), 'no mouse prompt'); assert.equal(await page.evaluate(() => document.pointerLockElement), null);
  await js(page, (g, w) => { w.player.x = 5; w.player.z = 5; w.player.yaw = 0; });
  // Three fingers at once: run with the left thumb, hold fire and look with the right one.
  const a = await state(); await down(1, 120, 280); await move(1, 120, 240); await page.waitForTimeout(250); assert(!(await state()).sprint); await move(1, 120, 200); await until(page, (g, w) => w.player.sprinting);
  const fire = await middle('#touch-fire'); await down(2, ...fire); await until(page, (g, w) => w.stats.shots > 2); await move(2, fire[0] - 60, fire[1]); await page.waitForTimeout(100);
  const b = await state(); assert(b.x > a.x + 1, 'the stick moves the player'); assert(b.yaw < a.yaw - 0.1, 'dragging from fire turns the view');
  await up(2); const fired = (await state()).shots; await page.waitForTimeout(250); assert((await state()).shots <= fired + 1, 'lifting stops the gun'); await up(1); await page.waitForTimeout(400); const c = await state(); await page.waitForTimeout(150); assert(Math.abs((await state()).x - c.x) < 0.05, 'lifting stops the player');
  await page.tap('#touch-aim'); await until(page, (g, w) => w.player.ads === 1); assert.equal(await page.getAttribute('#touch-aim', 'aria-pressed'), 'true'); await page.tap('#touch-aim'); await until(page, (g, w) => w.player.ads === 0);
  await page.tap('#touch-crouch'); await until(page, (g, w) => w.player.crouch === 1); await page.tap('#touch-jump'); await until(page, (g, w) => w.player.y > 0.4 && w.player.crouch < 1);
  await page.tap('#touch-reload'); await until(page, (g, w) => w.player.ammo.carbine.mag === 30); await page.tap('#touch-frag'); await until(page, (g, w) => w.player.frags === 1); assert.equal(await page.textContent('#touch-frags'), '1');
  for (const id of ['pistol', 'shotgun', 'marksman']) { await page.tap(`#slot-${id}`); await until(page, `(g, w) => w.player.weapon === '${id}'`); }
  await until(page, (g, w) => w.player.equipT === 0); await page.tap('#touch-aim'); await until(page, (g, w) => w.player.ads === 1); await page.screenshot({ path: join(shots, 'phone-scope.png') }); await page.tap('#touch-aim');
  // Pausing with fingers down must not leave anything stuck.
  await down(1, 120, 280); await move(1, 120, 230); await page.tap('#touch-pause'); await page.waitForSelector('#pause', { state: 'visible' }); fingers.clear(); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.tap('#resume'); await until(page, g => g.screen === 'playing'); await page.waitForTimeout(300); const d = await state(); await page.waitForTimeout(150); assert(Math.abs((await state()).x - d.x) < 0.05, 'no stuck movement after a pause');
  // A fight won by thumb: look with drags, hold fire.
  await page.tap('#slot-carbine'); await js(page, (g, w) => { w.player.x = 5; w.player.z = 5; w.player.yaw = -0.25; w.player.pitch = 0; w.spawn('rook', { x: 15, z: 5 }); setInterval(() => { w.player.hp = 100; w.player.ammo.carbine.mag = 30; }, 20); });
  let x = 600, y = 150; await down(3, x, y); await down(2, ...fire);
  for (let i = 0; i < 200; i++) { const s = await js(page, (g, w) => { const b = w.bots.find(b => !b.dead), p = w.player; if (!b) return null; const a = Math.atan2(b.z - p.z, b.x - p.x) - p.yaw; return { a: Math.atan2(Math.sin(a), Math.cos(a)), e: Math.atan2(1.15 - w.eye.y, Math.hypot(b.x - p.x, b.z - p.z)) - p.pitch - p.recoilP }; }); if (!s) break;
    const k = 0.0022 * 2.4, dx = Math.max(-40, Math.min(40, s.a / k * 0.7)), dy = Math.max(-40, Math.min(40, -s.e / k * 0.7)); if (x + dx < 420 || x + dx > 680 || y + dy < 20 || y + dy > 240) { await up(3); x = 600; y = 150; await down(3, x, y); continue; } x += dx; y += dy; await move(3, x, y); await page.waitForTimeout(30); }
  await up(3); await up(2); assert.equal(await js(page, (g, w) => w.stats.kills), 1, 'a bot is beaten by touch alone');
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(200); await fits(); await page.screenshot({ path: join(shots, 'phone-upright.png') }); assert(await page.evaluate(() => { const c = document.getElementById('game'); return c.height > c.width; }), 'the picture follows the screen');
  for (const [width, height] of [[640, 360], [568, 320], [360, 640], [932, 430]]) { await page.setViewportSize({ width, height }); await page.waitForTimeout(200); await fits(); if (width === 568) await page.screenshot({ path: join(shots, 'phone-smallest.png') }); }
} };

let failed = 0; const only = process.argv[2];
async function run(name, body, address, quality = 'low', ready = name.startsWith('Google') ? '#sign-in' : address.startsWith('file:') ? '#account-note' : '#start', device) {
  const t = Date.now(); let page, problems = [], context;
  try {
    ({ page, context, problems } = await open(browser, address, quality, ready, device)); await body(page, problems); assert.deepEqual(problems, [], 'no console errors or outside requests'); console.log(`ok    ${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`); }
  catch (e) { failed++; console.log(`FAIL  ${name}\n      ${String(e.message).split('\n').slice(0, 6).join('\n      ')}${problems.length ? `\n      ${problems.slice(0, 3).join('\n      ')}` : ''}`); await page?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {}); }
  finally { await context?.close(); }
}
const jobs = [...Object.entries(scenarios).map(([n, f]) => [n, f, url]), ...Object.entries(fromDisk).map(([n, f]) => [n, f, `${pathToFileURL(join(dist, 'index.html'))}?debug`]), ...Object.entries(onPages).map(([n, f]) => [n, f, `${pages.url}?debug`]), ...Object.entries(onPhone).map(([n, f]) => [n, f, `${pages.url}?debug`, 'low', '#start', PHONE])].filter(j => !only || j[0].includes(only));
// Scenarios are independent. A few at once keeps the GPU responsive enough for timing-based input.
await Promise.all(Array.from({ length: Math.min(3, Math.max(1, cpus().length >> 1)) }, async () => { for (let j; (j = jobs.shift());) await run(...j); }));

// Frame time is measured alone, in the worst case: ten bots fighting on the largest map.
if (!only || 'performance'.includes(only)) await run('performance at default quality', async page => {
  await page.click('[data-value=terminal]'); await begin(page); await calm(page);
  const r = await js(page, (g, w) => { w.player.x = 33; w.player.z = 23; g.renderer.resolution = 1; for (let i = 0; i < 10; i++) w.spawn(['rook', 'jackal', 'kestrel', 'bastion'][i % 4]); const k = setInterval(() => { w.player.hp = 100; }, 16); return new Promise(done => { const d = [], sim = []; let last = performance.now(); const step = w.step.bind(w); w.step = (i, dt) => { const a = performance.now(); step(i, dt); sim.push(performance.now() - a); }; const f = n => { d.push(n - last); last = n; if (d.length < 600) requestAnimationFrame(f); else { clearInterval(k); const q = (l, p) => +[...l].sort((a, b) => a - b)[Math.floor(l.length * p)].toFixed(2); const t = d.slice(240); done({ medianFrameMs: q(t, 0.5), p95FrameMs: q(t, 0.95), simMedianMs: q(sim, 0.5), simP99Ms: q(sim, 0.99), resolution: +g.renderer.resolution.toFixed(1) }); } }; requestAnimationFrame(f); }); });
  console.log(`      ${JSON.stringify(r)}`); assert(r.simP99Ms < 6, 'simulation fits in a frame'); assert(r.medianFrameMs < 21, 'settles near 60 fps');
}, url, 'medium');
await browser.close(); site.close(); pages.close(); console.log(failed ? `${failed} failed` : 'all browser checks passed'); process.exit(failed ? 1 : 0);
