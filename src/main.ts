import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-800.css';
import '@fontsource/dm-mono/latin-400.css';
import '@fontsource/dm-mono/latin-500.css';
import './style.css';
import { canPlay, initAccount } from './account.ts';
import { GameAudio } from './audio/audio.ts';
import { assistLook } from './aim.ts';
import { Controls } from './input.ts';
import { GameRenderer } from './render/renderer.ts';
import { bestKey, browserStore, loadProfile, saveProfile, type Settings } from './settings.ts';
import { DIFFICULTIES, MODES, type Difficulty, type Mode } from './sim/config.ts';
import { MAPS } from './sim/maps.ts';
import { World, type GameEvent } from './sim/world.ts';
import { goFullscreen, TouchControls } from './touch.ts';
import { $, clock, Hud } from './ui/hud.ts';

type Screen = 'menu' | 'playing' | 'paused' | 'ended';
const STEP = 1 / 60, MAX_STEPS = 6;

function boot(): void {
  $('boot').remove();
  const phone = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  const store = browserStore(), profile = loadProfile(store, window.matchMedia('(prefers-reduced-motion: reduce)').matches, phone), canvas = $<HTMLCanvasElement>('game');
  let renderer: GameRenderer;
  try { renderer = new GameRenderer(canvas, profile.settings); }
  catch (err) { console.error(err); fail('This game needs WebGL 2. Turn on hardware acceleration in your browser settings, then reload.'); return; }
  const audio = new GameAudio(), controls = new Controls(canvas, profile.settings), hud = new Hud(), touchControls = new TouchControls(controls, () => pause());
  let touch = phone;
  let screen: Screen = 'menu', world = newWorld(1), acc = 0, last = performance.now(), endT = 0, wasLocked = false, settingsFrom: HTMLElement | null = null;
  audio.setVolume(profile.settings.volume); hud.setReduceMotion(profile.settings.reduceMotion);

  function newWorld(seed: number): World { return new World({ map: profile.map, mode: profile.mode, difficulty: profile.difficulty, seed }); }
  function show(next: Screen): void {
    screen = next; document.body.dataset.screen = next; controls.enabled = next === 'playing';
    for (const [id, on] of [['menu', next === 'menu'], ['pause', next === 'paused'], ['results', next === 'ended']] as const) $(id).hidden = !on;
    $('hud').hidden = next === 'menu' || next === 'ended';
    if (next !== 'playing') { touchControls.clear(); controls.clear(); controls.unlock(); }
    ({ menu: $('start'), paused: $('resume'), ended: $('again'), playing: canvas })[next].focus({ preventScroll: true });
  }
  /** Follows whatever was used last, so a laptop with a touch screen works both ways. */
  function setTouch(on: boolean): void { touch = on; document.body.dataset.input = on ? 'touch' : 'mouse'; if (on) { wasLocked = false; controls.unlock(); } else touchControls.clear(); }
  function capture(): void { if (touch) void goFullscreen(); else controls.lock(); }
  function start(): void {
    if (!canPlay()) return;
    audio.unlock(); audio.suspend(false); audio.ui();
    world = newWorld(crypto.getRandomValues(new Uint32Array(1))[0] as number);
    renderer.load(world); hud.start(world); controls.clear(); acc = 0; endT = 0; wasLocked = false; last = performance.now();
    show('playing'); capture(); if (touch && innerHeight > innerWidth) hud.toast('TURN YOUR PHONE FOR A WIDER VIEW');
  }
  function pause(): void { if (screen !== 'playing' || world.status !== 'playing') return; show('paused'); audio.suspend(true); }
  function resume(): void { if (screen !== 'paused') return; audio.suspend(false); acc = 0; last = performance.now(); wasLocked = false; show('playing'); capture(); }
  function toMenu(): void { audio.suspend(false); world = newWorld(1); renderer.load(world); show('menu'); refreshMenu(); }
  function end(): void {
    const s = world.stats, won = world.status === 'won', key = bestKey(profile.map, profile.mode, profile.difficulty), old = profile.best[key] ?? 0, record = s.score > old;
    if (record) { profile.best[key] = s.score; saveProfile(store, profile); }
    $('results').dataset.won = String(won); $('result-tag').textContent = `${world.level.def.name} · ${MODES[profile.mode].label} · ${DIFFICULTIES[profile.difficulty].label}`;
    $('result-title').textContent = won ? 'SECTOR SECURED' : 'ELIMINATED'; $('result-score').textContent = s.score.toLocaleString('en-US'); $('result-best').textContent = record ? 'NEW BEST SCORE' : `BEST ${old.toLocaleString('en-US')}`;
    const rows: [string, string][] = [['WAVE', String(world.wave)], ['KILLS', String(s.kills)], ['HEADSHOTS', String(s.headshots)], ['ACCURACY', `${s.shots ? Math.round(s.hits / s.shots * 100) : 0}%`], ['BEST STREAK', `×${Math.max(1, s.bestCombo)}`], ['TIME', clock(world.time)]];
    $('result-stats').replaceChildren(...rows.flatMap(([k, v]) => { const a = document.createElement('dt'), b = document.createElement('dd'); a.textContent = k; b.textContent = v; const d = document.createElement('div'); d.append(a, b); return [d]; }));
    show('ended');
  }

  // ---- Menu ----------------------------------------------------------------------------------------------------
  function choices<T extends string>(host: string, items: { id: T; label: string; blurb: string }[], get: () => T, set: (v: T) => void): () => void {
    const buttons = items.map(i => {
      const b = document.createElement('button'), t = document.createElement('strong'), d = document.createElement('small'); b.type = 'button'; b.dataset.value = i.id; t.textContent = i.label; d.textContent = i.blurb; b.append(t, d);
      b.addEventListener('click', () => { set(i.id); saveProfile(store, profile); audio.unlock(); audio.ui(); refreshMenu(); }); return b;
    });
    $(host).replaceChildren(...buttons);
    return () => { for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.value === get())); };
  }
  const refreshers = [
    choices('pick-map', MAPS.map(m => ({ id: m.id, label: m.name, blurb: m.blurb })), () => profile.map, v => { if (v !== profile.map) { profile.map = v; world = newWorld(1); renderer.load(world); } }),
    choices<Mode>('pick-mode', (Object.keys(MODES) as Mode[]).map(id => ({ id, ...MODES[id] })), () => profile.mode, v => { profile.mode = v; }),
    choices<Difficulty>('pick-difficulty', (Object.keys(DIFFICULTIES) as Difficulty[]).map(id => ({ id, label: DIFFICULTIES[id].label, blurb: DIFFICULTIES[id].blurb })), () => profile.difficulty, v => { profile.difficulty = v; }),
  ];
  function refreshMenu(): void { for (const r of refreshers) r(); const b = profile.best[bestKey(profile.map, profile.mode, profile.difficulty)]; $('best').textContent = b ? `BEST SCORE ${b.toLocaleString('en-US')}` : 'NO SCORE YET'; }

  // ---- Settings ------------------------------------------------------------------------------------------------
  const dialog = $<HTMLDialogElement>('settings'), form = $<HTMLFormElement>('settings-form');
  const field = (n: string) => form.elements.namedItem(n) as HTMLInputElement & HTMLSelectElement;
  function labels(): void { const s = profile.settings; $('sensitivity-out').textContent = s.sensitivity.toFixed(2); $('fov-out').textContent = `${s.fov}°`; $('volume-out').textContent = `${Math.round(s.volume * 100)}%`; }
  function openSettings(e: Event): void {
    const s = profile.settings; settingsFrom = e.currentTarget as HTMLElement;
    for (const k of ['sensitivity', 'fov', 'volume', 'quality'] as const) field(k).value = String(s[k]); for (const k of ['invertY', 'reduceMotion', 'aimAssist'] as const) field(k).checked = s[k];
    labels(); dialog.showModal();
  }
  form.addEventListener('input', () => {
    const old = profile.settings, s: Settings = { sensitivity: +field('sensitivity').value, fov: +field('fov').value, volume: +field('volume').value, quality: field('quality').value as Settings['quality'], invertY: field('invertY').checked, reduceMotion: field('reduceMotion').checked, aimAssist: field('aimAssist').checked };
    profile.settings = s; saveProfile(store, profile); labels(); audio.setVolume(s.volume); controls.apply(s); hud.setReduceMotion(s.reduceMotion);
    if (s.quality !== old.quality || s.fov !== old.fov || s.reduceMotion !== old.reduceMotion) renderer.apply(s);
  });
  dialog.addEventListener('close', () => settingsFrom?.focus());
  for (const id of ['open-settings', 'pause-settings']) $(id).addEventListener('click', openSettings);
  $('start').addEventListener('click', start); $('again').addEventListener('click', start); $('restart').addEventListener('click', start); $('resume').addEventListener('click', resume);
  for (const id of ['quit', 'to-menu']) $(id).addEventListener('click', toMenu);

  setTouch(phone);
  window.addEventListener('pointerdown', e => { const on = e.pointerType !== 'mouse'; if (on !== touch) setTouch(on); }, { capture: true });

  // ---- Focus and lifecycle -------------------------------------------------------------------------------------
  document.addEventListener('pointerlockchange', () => { if (controls.locked) wasLocked = true; else if (wasLocked) pause(); });
  window.addEventListener('keydown', e => { if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat && !dialog.open) { if (screen === 'playing') pause(); else if (screen === 'paused' && e.code === 'KeyP') resume(); } });
  window.addEventListener('blur', pause); document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  window.addEventListener('resize', () => renderer.resize());
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); pause(); hud.toast('GRAPHICS RESET · RECOVERING'); });

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
    if (screen === 'menu') { renderer.menu(world, dt); return; }
    if (screen === 'paused') { renderer.frame(world, 1, 0); return; }
    if (screen === 'playing') {
      if (world.status === 'playing') { let [yaw, pitch] = controls.takeLook(1 + (world.def.adsFov - 1) * world.player.ads); if (touch && profile.settings.aimAssist) [yaw, pitch] = assistLook(world, yaw, pitch, dt, controls.engaged); world.look(yaw, pitch); }
      acc = Math.min(acc + dt, STEP * MAX_STEPS);
      const events: GameEvent[] = [];
      while (acc >= STEP) { world.step(controls.take(), STEP); events.push(...world.drain()); acc -= STEP; }
      renderer.events(world, events); audio.events(world, events); hud.events(world, events);
      hud.update(world, dt, canvas.clientHeight / 2 / Math.tan(renderer.verticalFov / 2), controls.locked, touch); if (touch) touchControls.sync();
      if (world.status !== 'playing') { endT += dt; if (endT > 1.8) end(); }
    }
    renderer.frame(world, screen === 'playing' ? acc / STEP : 1, dt);
  }
  renderer.load(world); refreshMenu(); show('menu'); requestAnimationFrame(frame); void initAccount();
  // Test and tuning hook. Only present when the page is opened with ?debug.
  if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { afterhours: { get world() { return world; }, get screen() { return screen; }, renderer, controls } });
}

function fail(message: string): void { $('fatal-text').textContent = message; $('fatal').hidden = false; }
window.addEventListener('error', e => { if (e.error) fail('Something went wrong and the game had to stop. Reload the page to start again.'); });
boot();
