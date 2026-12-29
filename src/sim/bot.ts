import { BOTS, PLAYER, type BotDef, type BotKind } from './config.ts';
import { CELL } from './level.ts';
import { approach, clamp, dirFrom, dist2, rayCylinder, wrapAngle, type Vec2, type Vec3 } from './math.ts';
import type { World } from './world.ts';

export type BotState = 'patrol' | 'investigate' | 'engage' | 'flank' | 'cover' | 'evade';

export class Bot {
  readonly def: BotDef;
  prev: Vec2; vx = 0; vz = 0; yaw = 0; prevYaw = 0; pitch = 0;
  hp: number; readonly maxHp: number; dead = false; deadT = 0; flash = 0;
  state: BotState = 'patrol'; stateT = 0; patience: number;
  /** 0 = unaware, 1 = has identified the player. */
  seen = 0; visible = false; visT = 0; lostT = 99; chestClear = false;
  lastKnown: Vec2; goal: Vec2 | null = null; path: Vec2[] = []; pathGoal: Vec2 | null = null; repathT = 0;
  aim: Vec3; burst = 0; shotT = 0; pauseT: number; telegraph = 0; token = false; mag: number; reloadT = 0;
  strafeT = 0; tookCover = false; stuckT = 0; travelled = 0; stuckCount = 0; dodge: Vec2 | null = null; dodgeT = 0;
  constructor(readonly id: number, readonly kind: BotKind, public x: number, public z: number, hpScale: number, w: World) {
    this.def = BOTS[kind];
    this.hp = this.maxHp = Math.round(this.def.hp * hpScale);
    this.prev = { x, z };
    this.mag = this.def.mag;
    this.pauseT = w.rng.range(0.2, 0.8);
    this.patience = w.rng.range(5, 14);
    this.lastKnown = { x: w.player.x, z: w.player.z };
    this.yaw = this.prevYaw = Math.atan2(w.player.z - z, w.player.x - x);
    this.aim = { x: w.player.x, y: 1.2, z: w.player.z };
  }
  get height(): number { return 1.8 * this.def.scale; }
  get eye(): Vec3 { return { x: this.x, y: 1.62 * this.def.scale, z: this.z }; }
  get muzzle(): Vec3 {
    return { x: this.x + Math.cos(this.yaw) * 0.35 - Math.sin(this.yaw) * 0.15, y: 1.32 * this.def.scale, z: this.z + Math.sin(this.yaw) * 0.35 + Math.cos(this.yaw) * 0.15 };
  }
}

const SIGHT = 60, SUSPICIOUS = 0.1;

function setState(b: Bot, s: BotState): void {
  if (b.state === s) return;
  b.state = s; b.stateT = 0; b.goal = null; b.path = []; b.pathGoal = null; b.strafeT = 0;
}

/** Give a bot a position to check. Bots already fighting or in cover only update their memory. */
export function alertBot(b: Bot, at: Vec2): void {
  b.lastKnown = { x: at.x, z: at.z };
  if (b.state === 'patrol' || b.state === 'investigate') { setState(b, 'investigate'); b.goal = null; }
}

export function updateBot(w: World, b: Bot, dt: number): void {
  b.prev.x = b.x; b.prev.z = b.z; b.prevYaw = b.yaw;
  b.flash = Math.max(0, b.flash - dt);
  b.stateT += dt;
  perceive(w, b, dt);
  decide(w, b);
  move(w, b, dt);
  aimAndFire(w, b, dt);
}

function perceive(w: World, b: Bot, dt: number): void {
  const p = w.player, d = dist2(b, p), eye = b.eye;
  const off = Math.abs(wrapAngle(Math.atan2(p.z - b.z, p.x - b.x) - b.yaw));
  const alert = b.state !== 'patrol';
  const inView = d < SIGHT && (off < (alert ? 1.7 : 1.1) || d < 2.5);
  b.chestClear = inView && w.level.clear(eye, { x: p.x, y: p.y + w.playerHeight * 0.6, z: p.z });
  b.visible = b.chestClear || (inView && w.level.clear(eye, w.eye));
  if (b.visible) {
    const rate = (1 / w.diff.reaction) / (0.6 + d / 30) * (p.crouch > 0.5 ? 0.65 : 1) * (alert ? 1.4 : 1);
    b.seen = Math.min(1, b.seen + rate * dt);
    if (b.seen >= 1) { b.visT += dt; b.lostT = 0; b.lastKnown = { x: p.x, z: p.z }; }
  } else {
    b.visT = 0; b.lostT += dt;
    b.seen = Math.max(0, b.seen - dt * 0.35);
  }
}

function decide(w: World, b: Bot): void {
  const frag = w.grenades.find(g => dist2(g, b) < 6 && g.fuse < 1.7);
  if (frag && b.state !== 'evade') {
    setState(b, 'evade');
    const cells = w.cellsNear(b, 10).filter(c => dist2(c, frag) > 7.5);
    b.goal = cells.length ? w.rng.pick(cells) : null;
  }
  const spotted = b.visible && b.seen >= 1;
  switch (b.state) {
    case 'patrol':
      if (spotted) return spot(w, b);
      // Something caught its eye: stop and look rather than walking on.
      if (b.visible && b.seen > SUSPICIOUS) { b.goal = null; return; }
      if (b.stateT > b.patience) { b.lastKnown = w.intel(b); setState(b, 'investigate'); return; }
      if (!b.goal || dist2(b, b.goal) < 1) b.goal = w.rng.pick(w.cellsNear(b, 14));
      return;
    case 'investigate':
      if (spotted) return spot(w, b);
      b.goal ??= { ...b.lastKnown };
      // Reached the spot, or gave up on it: look around briefly, then act on fresh squad intel.
      if (dist2(b, b.goal) > 1.6 && b.stateT < 25) b.patience = b.stateT + 1.4;
      else if (b.stateT > b.patience) { b.lastKnown = w.intel(b); b.goal = { ...b.lastKnown }; b.stateT = 0; b.patience = 1.4; }
      return;
    case 'engage':
      if (b.reloadT > 0 && b.visible && b.def.retreat > 0) return takeCover(w, b);
      if (!b.tookCover && b.hp < b.maxHp * b.def.retreat) { b.tookCover = true; return takeCover(w, b); }
      if (b.lostT > 0.7) { setState(b, w.rng.next() < b.def.flank ? 'flank' : 'investigate'); b.patience = 1.4; return; }
      if (b.stateT >= b.strafeT || !b.goal) { b.strafeT = b.stateT + w.rng.range(0.7, 1.7); b.goal = strafeSpot(w, b); }
      return;
    case 'flank':
      if (spotted) return spot(w, b);
      b.goal ??= { ...b.lastKnown };
      if (dist2(b, b.goal) < 1.6 || b.stateT > 14) setState(b, 'investigate');
      return;
    case 'cover':
      if (!b.goal) return setState(b, 'investigate');
      // Caught in the open at the cover point: fight back.
      if (spotted && dist2(b, b.goal) < 1 && b.reloadT <= 0) return spot(w, b);
      if ((dist2(b, b.goal) < 1 && b.reloadT <= 0 && b.stateT > 2.2) || b.stateT > 7) setState(b, w.rng.next() < b.def.flank ? 'flank' : 'investigate');
      return;
    case 'evade':
      if (!frag && b.stateT > 0.6) setState(b, spotted ? 'engage' : 'investigate');
      return;
  }
}

function spot(w: World, b: Bot): void {
  setState(b, 'engage');
  w.callout(b);
}

function takeCover(w: World, b: Bot): void {
  const exposed = w.exposure();
  let best: Vec2 | null = null, bs = Infinity;
  for (const c of w.cellsNear(b, 14)) {
    if (exposed[w.level.cellAt(c)] || dist2(c, w.player) < 4) continue;
    const taken = w.bots.some(o => o !== b && !o.dead && o.goal && dist2(o.goal, c) < 1.5);
    const s = dist2(b, c) + (taken ? 8 : 0) + w.rng.next();
    if (s < bs) { bs = s; best = c; }
  }
  if (!best) return;
  setState(b, 'cover'); b.goal = best;
}

/** Pick a nearby firing position that suits this bot's preferred range and is not crowded. */
function strafeSpot(w: World, b: Bot): Vec2 {
  const p = w.player, [near, far] = b.def.range, seen = w.exposure();
  let best: Vec2 = { x: b.x, z: b.z }, bs = Infinity;
  for (let i = 0; i < 10; i++) {
    const a = w.rng.range(0, Math.PI * 2), r = w.rng.range(1.5, 6), c = { x: b.x + Math.cos(a) * r, z: b.z + Math.sin(a) * r };
    if (!w.level.walkable(b, c, b.def.radius)) continue;
    const d = dist2(c, p);
    let s = Math.max(0, near - d, d - far) * 1.5 + w.rng.next() * 3 + (seen[w.level.cellAt(c)] ? 0 : 5);
    for (const o of w.bots) if (o !== b && !o.dead && dist2(o, c) < 2.5) s += 3;
    if (s < bs) { bs = s; best = c; }
  }
  // Too far to close the gap by strafing: advance along a real path instead.
  return dist2(b, p) > far + 3 ? { x: p.x, z: p.z } : best;
}

const SPEED: Record<BotState, number> = { patrol: 0.5, investigate: 0.85, engage: 0.7, flank: 1, cover: 1, evade: 1.15 };

function move(w: World, b: Bot, dt: number): void {
  const goal = b.dodgeT > 0 ? b.dodge : b.goal, max = b.def.speed * w.diff.speed * SPEED[b.state];
  b.dodgeT -= dt; b.repathT -= dt;
  let tx = 0, tz = 0;
  const wants = !!goal && dist2(b, goal) > 0.4;
  if (goal && wants) {
    if (!b.pathGoal || (dist2(b.pathGoal, goal) > 0.5 && b.repathT <= 0) || (!b.path.length && b.repathT <= 0)) {
      const exposed = b.state === 'flank' ? w.exposure() : null;
      b.path = w.nav.path(b, goal, b.def.radius, exposed ? c => exposed[c] ? 4 : 0 : undefined) ?? [];
      b.pathGoal = { x: goal.x, z: goal.z };
      b.repathT = 0.4 + w.rng.next() * 0.2;
    }
    while (b.path[0] && dist2(b, b.path[0]) < 0.3) b.path.shift();
    const next = b.path[0];
    if (next) { const d = dist2(b, next); tx = (next.x - b.x) / d * max; tz = (next.z - b.z) / d * max; }
  }
  for (const o of w.bots) {
    if (o === b || o.dead) continue;
    const d = dist2(b, o), room = b.def.radius + o.def.radius + 0.5;
    if (d < room && d > 1e-4) { const k = (room - d) / room * 3.5; tx += (b.x - o.x) / d * k; tz += (b.z - o.z) / d * k; }
  }
  b.vx = approach(b.vx, tx, 24 * dt); b.vz = approach(b.vz, tz, 24 * dt);
  b.x += b.vx * dt; b.z += b.vz * dt;
  separate(w, b);
  w.level.resolve(b, b.def.radius, 0);

  // Progress check: if the bot wants to move but has not, side-step to a random free spot and re-path.
  b.stuckT += dt;
  b.travelled += dist2(b, b.prev);
  if (!wants) b.stuckT = b.travelled = 0;
  else if (b.stuckT >= 1) {
    if (b.travelled < 0.3) {
      b.stuckCount++; b.dodge = w.rng.pick(w.cellsNear(b, 4)); b.dodgeT = 0.7; b.pathGoal = null; b.path = [];
    }
    b.stuckT = b.travelled = 0;
  }
}

function separate(w: World, b: Bot): void {
  for (const o of w.bots) {
    if (o === b || o.dead) continue;
    const d = dist2(b, o), min = b.def.radius + o.def.radius;
    if (d < min) { const a = d > 1e-4 ? Math.atan2(b.z - o.z, b.x - o.x) : b.id; b.x += Math.cos(a) * (min - d); b.z += Math.sin(a) * (min - d); }
  }
  const p = w.player, d = dist2(b, p), min = b.def.radius + PLAYER.radius;
  if (d < min && p.y < b.height) { const a = d > 1e-4 ? Math.atan2(b.z - p.z, b.x - p.x) : b.id; b.x += Math.cos(a) * (min - d); b.z += Math.sin(a) * (min - d); }
}

function release(b: Bot): void { b.token = false; b.burst = 0; b.telegraph = 0; }

function aimAndFire(w: World, b: Bot, dt: number): void {
  const p = w.player, fighting = b.visible && b.seen > SUSPICIOUS;
  // The aim point trails the player, so changing direction throws shots off.
  const k = Math.min(1, dt * 7), ty = b.chestClear ? p.y + w.playerHeight * 0.65 : w.eye.y - 0.05;
  if (fighting) { b.aim.x += (p.x - b.aim.x) * k; b.aim.z += (p.z - b.aim.z) * k; b.aim.y += (ty - b.aim.y) * k; }
  let want = b.yaw;
  if (fighting) want = Math.atan2(b.aim.z - b.z, b.aim.x - b.x);
  else if (Math.hypot(b.vx, b.vz) > 0.4) want = Math.atan2(b.vz, b.vx);
  else if (b.state === 'investigate') want = b.yaw + Math.sin(b.stateT * 2.2) * 0.6;
  else if (b.lostT < 6) want = Math.atan2(b.lastKnown.z - b.z, b.lastKnown.x - b.x);
  b.yaw = wrapAngle(b.yaw + clamp(wrapAngle(want - b.yaw), -b.def.turn * dt, b.def.turn * dt));
  b.pitch = fighting ? Math.atan2(b.aim.y - b.muzzle.y, Math.max(0.5, dist2(b, p))) : 0;

  b.shotT -= dt; b.pauseT -= dt;
  if (b.reloadT > 0) { b.reloadT -= dt; if (b.reloadT <= 0) b.mag = b.def.mag; release(b); return; }
  if (b.mag <= 0) { b.reloadT = b.def.reload; release(b); w.emit({ type: 'botReload', pos: b.eye }); return; }
  const onTarget = b.visible && b.seen >= 1 && Math.abs(wrapAngle(want - b.yaw)) < 0.12 && b.state !== 'evade' && w.status === 'playing';
  if (!onTarget || dist2(b, p) > b.def.range[1] + 14) { release(b); return; }
  if (b.burst <= 0) {
    if (b.pauseT > 0) return;
    if (!b.token) {
      if (w.tokensInUse() >= w.diff.tokens || blocked(w, b)) return;
      b.token = true; b.telegraph = b.def.telegraph;
    }
    if (b.telegraph > 0) { b.telegraph -= dt; if (b.telegraph > 0) return; }
    b.burst = Math.min(b.mag, Math.round(w.rng.range(b.def.burst[0], b.def.burst[1]))); b.shotT = 0;
  }
  if (b.shotT > 0) return;
  b.shotT = b.def.interval; b.burst--; b.mag--;
  const settle = 1 + Math.max(0, 0.8 - b.visT), spread = b.def.spread * w.diff.spread * settle;
  const m = b.muzzle, yaw = Math.atan2(b.aim.z - m.z, b.aim.x - m.x), pitch = Math.atan2(b.aim.y - m.y, Math.hypot(b.aim.x - m.x, b.aim.z - m.z));
  w.emit({ type: 'botShot', id: b.id, kind: b.kind, pos: m });
  for (let i = 0; i < b.def.pellets; i++) w.botRay(b, m, dirFrom(yaw + w.rng.gauss() * spread, pitch + w.rng.gauss() * spread * 0.7));
  if (b.burst <= 0) { b.pauseT = w.rng.range(b.def.pause[0], b.def.pause[1]); release(b); }
}

/** Another bot is standing in the line of fire. */
function blocked(w: World, b: Bot): boolean {
  const m = b.muzzle, d = dist2(b, w.player), dir = dirFrom(Math.atan2(w.player.z - m.z, w.player.x - m.x), 0);
  return w.bots.some(o => o !== b && !o.dead && rayCylinder(m, dir, o, o.def.radius + 0.1, 0, o.height) < d);
}

/** Cells within a straight-line radius, as points. */
export function cellsWithin(cells: readonly Vec2[], at: Vec2, r: number): Vec2[] {
  const out = cells.filter(c => dist2(c, at) <= Math.max(r, CELL * 1.5));
  return out.length ? out : [{ x: at.x, z: at.z }];
}
