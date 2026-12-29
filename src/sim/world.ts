import { alertBot, Bot, cellsWithin, updateBot } from './bot.ts';
import {
  BOTS, COMBO, DIFFICULTIES, FRAG, INTERMISSION, MAX_ALIVE, OPERATION_WAVES, PICKUP, PLAYER, WEAPON_ORDER, WEAPONS,
  type BotKind, type Difficulty, type DifficultyDef, type Mode, type WeaponDef, type WeaponId,
} from './config.ts';
import { CELL, Level, type PickupKind } from './level.ts';
import { MAPS } from './maps.ts';
import { approach, clamp, dirFrom, dist2, rayCylinder, raySphere, wrapAngle, type Vec2, type Vec3 } from './math.ts';
import { Nav } from './nav.ts';
import { Rng } from './rng.ts';

/** One simulation step of player intent. `pressed` fields are true only on the step the button went down. */
export interface Input {
  forward: number; strafe: number; turn: number; jump: boolean; sprint: boolean; crouch: boolean; fire: boolean; firePressed: boolean;
  ads: boolean; reload: boolean; grenade: boolean; slot: number; cycle: number; last: boolean;
}
export const idleInput = (): Input => ({
  forward: 0, strafe: 0, turn: 0, jump: false, sprint: false, crouch: false, fire: false, firePressed: false,
  ads: false, reload: false, grenade: false, slot: -1, cycle: 0, last: false,
});

export type GameEvent =
  | { type: 'shot'; weapon: WeaponId }
  | { type: 'dry' } | { type: 'reload'; weapon: WeaponId } | { type: 'reloaded' } | { type: 'shell' } | { type: 'switch'; weapon: WeaponId }
  | { type: 'tracer'; from: Vec3; to: Vec3; mine: boolean }
  | { type: 'impact'; pos: Vec3; normal: Vec3 } | { type: 'blood'; pos: Vec3; kind: BotKind }
  | { type: 'hit'; head: boolean; kill: boolean; damage: number }
  | { type: 'kill'; id: number; kind: BotKind; head: boolean; by: WeaponId | 'frag'; score: number; combo: number; pos: Vec3 }
  | { type: 'botShot'; id: number; kind: BotKind; pos: Vec3 } | { type: 'botReload'; pos: Vec3 } | { type: 'callout'; id: number; pos: Vec3 }
  | { type: 'hurt'; amount: number; from: Vec2 } | { type: 'whiz' }
  | { type: 'throw' } | { type: 'bounce'; pos: Vec3 } | { type: 'explosion'; pos: Vec3 }
  | { type: 'pickup'; kind: PickupKind } | { type: 'step'; sprint: boolean } | { type: 'jump' } | { type: 'land'; speed: number }
  | { type: 'wave'; n: number; count: number } | { type: 'waveClear'; n: number } | { type: 'end'; won: boolean };

export interface Grenade { id: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; fuse: number; prev: Vec3 }
export interface Pickup { id: number; kind: PickupKind; x: number; z: number; wait: number; life: number; fixed: boolean }
export interface MatchOptions { map: string; difficulty: Difficulty; mode: Mode; seed: number }

const eventCap = 2000;

export class World {
  readonly level: Level; readonly nav: Nav; readonly rng: Rng; readonly diff: DifficultyDef;
  time = 0; tick = 0;
  status: 'playing' | 'won' | 'lost' = 'playing';
  wave = 0; phase: 'intermission' | 'fighting' = 'intermission'; phaseT = 3;
  bots: Bot[] = []; grenades: Grenade[] = []; pickups: Pickup[] = [];
  queue: BotKind[] = []; private spawnT = 0; private nextId = 1;
  private events: GameEvent[] = [];
  private readonly floor: Vec2[];
  private exposed: Uint8Array; private exposedAt = -1; private exposedTick = -1;
  stats = { score: 0, kills: 0, headshots: 0, shots: 0, hits: 0, damageTaken: 0, bestCombo: 0 };
  combo = 0; comboT = 0;
  player: {
    x: number; y: number; z: number; vx: number; vy: number; vz: number; prev: Vec3; yaw: number; pitch: number; recoilP: number; recoilY: number;
    hp: number; armour: number; crouch: number; ads: number; grounded: boolean; sprinting: boolean; stride: number;
    weapon: WeaponId; lastWeapon: WeaponId; ammo: Record<WeaponId, { mag: number; reserve: number }>;
    cooldown: number; reloadT: number; equipT: number; bloom: number; fireBuffer: number; frags: number; fragCd: number;
  };

  constructor(readonly opts: MatchOptions) {
    const def = MAPS.find(m => m.id === opts.map);
    if (!def) throw new Error(`Unknown map "${opts.map}"`);
    this.level = new Level(def); this.nav = new Nav(this.level); this.rng = new Rng(opts.seed); this.diff = DIFFICULTIES[opts.difficulty];
    this.floor = this.level.floorCells.map(i => this.level.center(i));
    this.exposed = new Uint8Array(this.level.w * this.level.h);
    const s = this.level.playerSpawn, mid = { x: this.level.w * CELL / 2, z: this.level.h * CELL / 2 };
    const ammo = {} as Record<WeaponId, { mag: number; reserve: number }>;
    for (const id of WEAPON_ORDER) ammo[id] = { mag: WEAPONS[id].mag, reserve: WEAPONS[id].reserve };
    this.player = {
      x: s.x, y: 0, z: s.z, vx: 0, vy: 0, vz: 0, prev: { x: s.x, y: 0, z: s.z }, yaw: Math.atan2(mid.z - s.z, mid.x - s.x), pitch: 0, recoilP: 0, recoilY: 0,
      hp: PLAYER.hp, armour: 0, crouch: 0, ads: 0, grounded: true, sprinting: false, stride: 0,
      weapon: 'carbine', lastWeapon: 'pistol', ammo, cooldown: 0, reloadT: 0, equipT: 0, bloom: 0, fireBuffer: 0, frags: FRAG.start, fragCd: 0,
    };
    for (const k of this.level.pickups) this.pickups.push({ id: this.nextId++, kind: k.kind, x: k.pos.x, z: k.pos.z, wait: 0, life: Infinity, fixed: true });
  }

  // ---- Queries -------------------------------------------------------------------------------------------------
  get def(): WeaponDef { return WEAPONS[this.player.weapon]; }
  get eyeHeight(): number { return PLAYER.eye + (PLAYER.crouchEye - PLAYER.eye) * this.player.crouch; }
  get playerHeight(): number { return PLAYER.height + (PLAYER.crouchHeight - PLAYER.height) * this.player.crouch; }
  get eye(): Vec3 { return { x: this.player.x, y: this.player.y + this.eyeHeight, z: this.player.z }; }
  get alive(): Bot[] { return this.bots.filter(b => !b.dead); }
  get remaining(): number { return this.queue.length + this.alive.length; }
  /** Current cone of fire. The HUD crosshair draws the same number the bullets use. */
  get spread(): number {
    const p = this.player, d = this.def, speed = Math.hypot(p.vx, p.vz) / PLAYER.walk;
    const base = d.hip + (d.ads - d.hip) * p.ads;
    return (base + p.bloom * (1 - 0.5 * p.ads) + speed * 0.012 * (1 - 0.75 * p.ads) + (p.grounded ? 0 : 0.04)) * (1 - 0.3 * p.crouch);
  }
  tokensInUse(): number { return this.bots.reduce((n, b) => n + (b.token && !b.dead ? 1 : 0), 0); }
  cellsNear(at: Vec2, r: number): Vec2[] { return cellsWithin(this.floor, at, r); }
  /** Rough player location shared with searching bots so that a wave cannot stall. */
  intel(b: Bot): Vec2 {
    const near = this.cellsNear(this.player, 9);
    const c = near.filter(q => dist2(q, b) > 2);
    return this.rng.pick(c.length ? c : near);
  }
  /** Per cell: 1 if a standing bot there could be seen by the player. Cached for a quarter second. */
  exposure(): Uint8Array {
    const at = this.level.cellAt(this.player);
    if (this.exposedTick < 0 || (at !== this.exposedAt && this.tick - this.exposedTick > 5) || this.tick - this.exposedTick > 15) {
      const eye = this.eye;
      this.level.floorCells.forEach((c, i) => { const q = this.floor[i] as Vec2; this.exposed[c] = this.level.clear(eye, { x: q.x, y: 1.3, z: q.z }) ? 1 : 0; });
      this.exposedAt = at; this.exposedTick = this.tick;
    }
    return this.exposed;
  }
  emit(e: GameEvent): void { if (this.events.length < eventCap) this.events.push(e); }
  drain(): GameEvent[] { const e = this.events; this.events = []; return e; }

  // ---- Bot communication ---------------------------------------------------------------------------------------
  noise(at: Vec2, radius: number): void {
    for (const b of this.bots) {
      const d = dist2(b, at);
      if (b.dead || d > radius || b.visible) continue;
      alertBot(b, { x: at.x + this.rng.gauss() * d * 0.08, z: at.z + this.rng.gauss() * d * 0.08 });
    }
  }
  callout(from: Bot): void {
    this.emit({ type: 'callout', id: from.id, pos: from.eye });
    for (const b of this.bots) if (b !== from && !b.dead && !b.visible && dist2(b, from) < 20) alertBot(b, this.player);
  }

  // ---- Step ----------------------------------------------------------------------------------------------------
  look(dYaw: number, dPitch: number): void {
    const p = this.player;
    p.yaw = wrapAngle(p.yaw + dYaw); p.pitch = clamp(p.pitch + dPitch, -1.5, 1.5);
  }

  step(input: Input, dt: number): void {
    this.time += dt; this.tick++;
    if (this.status === 'playing') {
      this.movePlayer(input, dt);
      this.updateWeapon(input, dt);
      this.updateWaves(dt);
      this.updatePickups(dt);
      this.comboT -= dt; if (this.comboT <= 0) this.combo = 0;
    } else { this.player.prev = { x: this.player.x, y: this.player.y, z: this.player.z }; }
    for (const b of this.bots) if (b.dead) b.deadT += dt; else if (this.status === 'playing') updateBot(this, b, dt); else { b.prev = { x: b.x, z: b.z }; b.prevYaw = b.yaw; b.telegraph = 0; }
    this.updateGrenades(dt);
    this.bots = this.bots.filter(b => !b.dead || b.deadT < 6);
  }

  private movePlayer(input: Input, dt: number): void {
    const p = this.player;
    p.prev = { x: p.x, y: p.y, z: p.z };
    p.yaw = wrapAngle(p.yaw + input.turn * PLAYER.turnKeys * dt);
    // Standing up on, or next to, anything is always possible: the arenas have no low ceilings.
    p.crouch = approach(p.crouch, input.crouch ? 1 : 0, dt * 7);
    let f = input.forward, s = input.strafe;
    const len = Math.hypot(f, s);
    if (len > 1) { f /= len; s /= len; }
    p.sprinting = input.sprint && f > 0.3 && !input.fire && !input.ads && p.crouch < 0.3 && p.fireBuffer <= 0;
    let max = (p.sprinting ? PLAYER.sprint : PLAYER.walk) * this.def.move;
    max *= 1 - (1 - PLAYER.adsMove) * p.ads;
    max += (PLAYER.crouch - max) * (p.grounded ? p.crouch : 0) * (max > PLAYER.crouch ? 1 : 0);
    const cos = Math.cos(p.yaw), sin = Math.sin(p.yaw), tx = (cos * f - sin * s) * max, tz = (sin * f + cos * s) * max;
    const ex = tx - p.vx, ez = tz - p.vz, e = Math.hypot(ex, ez), a = (p.grounded ? PLAYER.accel : PLAYER.airAccel) * dt, q = e > a ? a / e : 1;
    p.vx += ex * q; p.vz += ez * q;
    if (input.jump && p.grounded) { p.vy = PLAYER.jump; p.grounded = false; this.emit({ type: 'jump' }); }
    p.x += p.vx * dt; p.z += p.vz * dt;
    for (const b of this.bots) {
      const d = dist2(p, b), min = PLAYER.radius + b.def.radius;
      if (!b.dead && d < min && d > 1e-4 && p.y < b.height) { p.x += (p.x - b.x) / d * (min - d); p.z += (p.z - b.z) / d * (min - d); }
    }
    this.level.resolve(p, PLAYER.radius, p.y);
    // Real displacement, so sliding along a wall does not store speed or play full-pace footsteps.
    p.vx = (p.x - p.prev.x) / dt; p.vz = (p.z - p.prev.z) / dt;
    const over = Math.hypot(p.vx, p.vz) / (PLAYER.sprint * 1.1);
    if (over > 1) { p.vx /= over; p.vz /= over; }

    const ground = this.level.ground(p, PLAYER.radius * 0.7, p.y);
    p.vy -= PLAYER.gravity * dt; p.y += p.vy * dt;
    if (p.y <= ground) {
      if (!p.grounded && p.vy < -2) this.emit({ type: 'land', speed: -p.vy });
      p.y = ground; p.vy = 0; p.grounded = true;
    } else if (p.y - ground > 0.02) p.grounded = false;
    if (p.grounded) {
      p.stride += Math.hypot(p.vx, p.vz) * dt;
      if (p.stride > (p.sprinting ? 2.5 : 1.9)) {
        p.stride = 0;
        if (p.crouch < 0.5) { this.emit({ type: 'step', sprint: p.sprinting }); this.noise(p, p.sprinting ? 11 : 4); }
      }
    }
  }

  private updateWeapon(input: Input, dt: number): void {
    const p = this.player;
    p.cooldown = Math.max(0, p.cooldown - dt); p.equipT = Math.max(0, p.equipT - dt); p.fragCd = Math.max(0, p.fragCd - dt);
    p.bloom = Math.max(0, p.bloom - dt * 0.09);
    const settle = Math.exp(-dt * 9);
    p.recoilP *= settle; p.recoilY *= settle;
    p.fireBuffer = input.firePressed ? 0.15 : Math.max(0, p.fireBuffer - dt);

    let next: WeaponId | undefined;
    if (input.slot >= 0) next = WEAPON_ORDER[input.slot];
    else if (input.last) next = p.lastWeapon;
    else if (input.cycle) next = WEAPON_ORDER[(WEAPON_ORDER.indexOf(p.weapon) + Math.sign(input.cycle) + WEAPON_ORDER.length) % WEAPON_ORDER.length];
    if (next && next !== p.weapon) {
      p.lastWeapon = p.weapon; p.weapon = next; p.reloadT = 0; p.cooldown = 0; p.bloom = 0; p.fireBuffer = 0; p.ads = 0;
      p.equipT = WEAPONS[next].equip;
      this.emit({ type: 'switch', weapon: next });
    }
    const def = this.def, ammo = p.ammo[p.weapon];
    const aiming = input.ads && p.equipT <= 0 && !(p.reloadT > 0 && !def.shells);
    p.ads = approach(p.ads, aiming ? 1 : 0, dt / def.adsTime);

    if (p.reloadT > 0) {
      if (def.shells && p.fireBuffer > 0 && ammo.mag > 0) p.reloadT = 0;
      else {
        p.reloadT -= dt;
        if (p.reloadT <= 0) {
          const n = Math.min(def.shells ? 1 : def.mag - ammo.mag, ammo.reserve);
          ammo.mag += n; ammo.reserve -= n; p.reloadT = 0;
          if (def.shells && ammo.mag < def.mag && ammo.reserve > 0) { p.reloadT = def.reload; this.emit({ type: 'shell' }); }
          else this.emit({ type: 'reloaded' });
        }
      }
    } else if (input.reload && p.equipT <= 0) this.startReload();

    if (input.grenade && p.frags > 0 && p.fragCd <= 0) this.throwFrag();

    const trigger = def.auto ? input.fire || p.fireBuffer > 0 : p.fireBuffer > 0;
    if (!trigger || p.cooldown > 0 || p.equipT > 0 || p.reloadT > 0) return;
    if (ammo.mag <= 0) {
      if (ammo.reserve > 0) this.startReload(); else if (p.fireBuffer > 0) this.emit({ type: 'dry' });
      p.fireBuffer = 0;
      return;
    }
    p.fireBuffer = 0;
    this.fire();
  }

  private startReload(): void {
    const p = this.player, def = this.def, ammo = p.ammo[p.weapon];
    if (ammo.mag >= def.mag || ammo.reserve <= 0) return;
    p.reloadT = def.reload; p.sprinting = false;
    this.emit({ type: 'reload', weapon: p.weapon });
  }

  private fire(): void {
    const p = this.player, def = this.def, eye = this.eye, spread = this.spread;
    p.ammo[p.weapon].mag--; p.cooldown = def.interval; this.stats.shots++;
    this.emit({ type: 'shot', weapon: p.weapon });
    const yaw = p.yaw + p.recoilY, pitch = p.pitch + p.recoilP;
    const right = { x: -Math.sin(yaw), z: Math.cos(yaw) }, off = 0.16 * (1 - p.ads);
    const muzzle = { x: eye.x + Math.cos(yaw) * 0.6 + right.x * off, y: eye.y - 0.12 + Math.sin(pitch) * 0.6, z: eye.z + Math.sin(yaw) * 0.6 + right.z * off };
    const hits = new Map<Bot, { damage: number; head: boolean }>();
    for (let i = 0; i < def.pellets; i++) {
      const a = this.rng.range(0, Math.PI * 2), r = Math.sqrt(this.rng.next()) * spread;
      const d = dirFrom(yaw + Math.cos(a) * r / Math.max(0.2, Math.cos(pitch)), clamp(pitch + Math.sin(a) * r, -1.55, 1.55));
      const wall = this.level.raycast(eye, d, 120);
      let t = wall?.t ?? 120, target: Bot | null = null, head = false;
      for (const b of this.bots) {
        if (b.dead) continue;
        const s = b.def.scale;
        const th = raySphere(eye, d, { x: b.x, y: 1.62 * s, z: b.z }, 0.2 * s), tb = rayCylinder(eye, d, b, b.def.radius * 0.92, 0, 1.45 * s);
        if (Math.min(th, tb) < t) { t = Math.min(th, tb); target = b; head = th <= tb; }
      }
      const to = { x: eye.x + d.x * t, y: eye.y + d.y * t, z: eye.z + d.z * t };
      this.emit({ type: 'tracer', from: muzzle, to, mine: true });
      if (target) {
        const [near, far, min] = def.falloff, k = 1 - (1 - min) * clamp((t - near) / (far - near), 0, 1), h = hits.get(target) ?? { damage: 0, head: false };
        h.damage += def.damage * k * (head ? def.head : 1); h.head ||= head; hits.set(target, h);
        this.emit({ type: 'blood', pos: to, kind: target.kind });
      } else if (wall) this.emit({ type: 'impact', pos: to, normal: { x: wall.nx, y: wall.ny, z: wall.nz } });
    }
    if (hits.size) this.stats.hits++;
    for (const [b, h] of hits) this.hurtBot(b, h.damage, h.head, p.weapon);
    p.recoilP += def.kick * (1 - 0.25 * p.ads); p.recoilY += this.rng.gauss() * def.kickYaw;
    // Part of the climb is permanent, so automatic fire has to be controlled.
    this.look(0, def.kick * 0.22);
    p.bloom = Math.min(def.bloomMax, p.bloom + def.bloom);
    this.noise(p, def.noise);
  }

  hurtBot(b: Bot, damage: number, head: boolean, by: WeaponId | 'frag'): void {
    if (b.dead || damage <= 0) return;
    b.hp -= damage; b.flash = 0.12;
    const kill = b.hp <= 0;
    this.emit({ type: 'hit', head, kill, damage });
    if (!kill) { b.seen = Math.max(b.seen, 0.7); alertBot(b, this.player); return; }
    b.hp = 0; b.dead = true; b.token = false; b.telegraph = 0; b.prev = { x: b.x, z: b.z }; b.prevYaw = b.yaw;
    this.combo = this.comboT > 0 ? Math.min(COMBO.max, this.combo + 1) : 1; this.comboT = COMBO.window;
    const score = Math.round((b.def.score + (head ? 50 : 0)) * this.combo * this.diff.score);
    this.stats.kills++; if (head) this.stats.headshots++;
    this.stats.score += score; this.stats.bestCombo = Math.max(this.stats.bestCombo, this.combo);
    this.emit({ type: 'kill', id: b.id, kind: b.kind, head, by, score, combo: this.combo, pos: b.eye });
    if (this.rng.next() < PICKUP.dropChance) this.pickups.push({ id: this.nextId++, kind: this.rng.next() < 0.7 ? 'ammo' : 'health', x: b.x, z: b.z, wait: 0, life: PICKUP.dropLife, fixed: false });
  }

  botRay(b: Bot, from: Vec3, d: Vec3): void {
    const p = this.player, wall = this.level.raycast(from, d, 80), t = wall?.t ?? 80;
    const hit = rayCylinder(from, d, p, PLAYER.radius * 0.85, p.y, p.y + this.playerHeight), at = Math.min(hit, t);
    const to = { x: from.x + d.x * at, y: from.y + d.y * at, z: from.z + d.z * at };
    this.emit({ type: 'tracer', from, to, mine: false });
    if (hit < t) this.hurtPlayer(b.def.damage * this.diff.damage, b);
    else {
      if (wall) this.emit({ type: 'impact', pos: to, normal: { x: wall.nx, y: wall.ny, z: wall.nz } });
      if (rayCylinder(from, d, p, 1.3, p.y, p.y + 2.3) < t) this.emit({ type: 'whiz' });
    }
  }

  hurtPlayer(amount: number, from: Vec2): void {
    const p = this.player;
    if (this.status !== 'playing') return;
    const soaked = Math.min(p.armour, amount * PLAYER.armourAbsorb);
    p.armour -= soaked; p.hp = Math.max(0, p.hp - (amount - soaked)); this.stats.damageTaken += amount;
    this.emit({ type: 'hurt', amount, from: { x: from.x, z: from.z } });
    if (p.hp <= 0) this.finish(false);
  }

  private finish(won: boolean): void { this.status = won ? 'won' : 'lost'; this.emit({ type: 'end', won }); }

  // ---- Grenades ------------------------------------------------------------------------------------------------
  private throwFrag(): void {
    const p = this.player, e = this.eye, d = dirFrom(p.yaw, clamp(p.pitch + 0.16, -1.5, 1.5));
    p.frags--; p.fragCd = FRAG.cooldown;
    this.grenades.push({ id: this.nextId++, x: e.x, y: e.y, z: e.z, vx: d.x * FRAG.speed + p.vx * 0.5, vy: d.y * FRAG.speed, vz: d.z * FRAG.speed + p.vz * 0.5, fuse: FRAG.fuse, prev: e });
    this.emit({ type: 'throw' });
  }

  private updateGrenades(dt: number): void {
    for (const g of this.grenades) {
      g.prev = { x: g.x, y: g.y, z: g.z };
      g.fuse -= dt; g.vy -= 16 * dt;
      const len = Math.hypot(g.vx, g.vy, g.vz) * dt;
      if (len > 1e-5) {
        const d = { x: g.vx * dt / len, y: g.vy * dt / len, z: g.vz * dt / len }, hit = this.level.raycast(g, d, len + 0.06);
        if (hit) {
          const k = Math.max(0, hit.t - 0.06), vn = g.vx * hit.nx + g.vy * hit.ny + g.vz * hit.nz;
          g.x += d.x * k; g.y += d.y * k; g.z += d.z * k;
          const b = 1.42;
          g.vx = (g.vx - b * vn * hit.nx) * 0.72; g.vy = (g.vy - b * vn * hit.ny) * (hit.ny ? 1 : 0.8); g.vz = (g.vz - b * vn * hit.nz) * 0.72;
          if (Math.abs(vn) > 1.5) this.emit({ type: 'bounce', pos: { x: g.x, y: g.y, z: g.z } });
        } else { g.x += g.vx * dt; g.y += g.vy * dt; g.z += g.vz * dt; }
      }
      if (g.fuse <= 0) this.explode(g);
    }
    this.grenades = this.grenades.filter(g => g.fuse > 0);
  }

  private explode(at: Vec3): void {
    const from = { x: at.x, y: Math.max(0.3, at.y + 0.2), z: at.z };
    this.emit({ type: 'explosion', pos: from });
    for (const b of this.bots) {
      const d = dist2(b, at);
      if (!b.dead && d < FRAG.radius && this.level.clear(from, { x: b.x, y: b.height * 0.6, z: b.z })) this.hurtBot(b, FRAG.damage * (1 - d / FRAG.radius * 0.8), false, 'frag');
    }
    const d = Math.hypot(this.player.x - at.x, this.player.z - at.z);
    if (d < FRAG.radius && this.level.clear(from, this.eye)) this.hurtPlayer(FRAG.damage * 0.5 * (1 - d / FRAG.radius), at);
    this.noise(at, 40);
  }

  // ---- Pickups -------------------------------------------------------------------------------------------------
  private updatePickups(dt: number): void {
    const p = this.player;
    for (const k of this.pickups) {
      if (k.wait > 0) { k.wait -= dt; continue; }
      k.life -= dt;
      if (dist2(k, p) > PICKUP.reach || p.y > 1.5 || !this.take(k.kind, k.fixed)) continue;
      this.emit({ type: 'pickup', kind: k.kind });
      if (k.fixed) k.wait = PICKUP.respawn; else k.life = 0;
    }
    this.pickups = this.pickups.filter(k => k.life > 0);
  }
  private take(kind: PickupKind, full: boolean): boolean {
    const p = this.player, scale = full ? 1 : 0.5;
    if (kind === 'health') { if (p.hp >= PLAYER.hp) return false; p.hp = Math.min(PLAYER.hp, p.hp + PICKUP.health * scale); return true; }
    if (kind === 'armour') { if (p.armour >= PLAYER.armour) return false; p.armour = Math.min(PLAYER.armour, p.armour + PICKUP.armour * scale); return true; }
    return this.restock(scale);
  }
  private restock(scale: number): boolean {
    const p = this.player;
    let used = false;
    for (const id of WEAPON_ORDER) {
      const a = p.ammo[id], d = WEAPONS[id];
      if (a.reserve < d.reserve) { a.reserve = Math.min(d.reserve, a.reserve + Math.ceil(d.mag * 1.5 * scale)); used = true; }
    }
    if (scale === 1 && p.frags < FRAG.max) { p.frags++; used = true; }
    return used;
  }

  // ---- Waves ---------------------------------------------------------------------------------------------------
  composeWave(n: number): BotKind[] {
    const list: BotKind[] = [];
    if (this.opts.mode === 'operation') {
      const plan: Partial<Record<BotKind, number>>[] = [
        { rook: 3 }, { rook: 3, jackal: 2 }, { rook: 3, jackal: 2, kestrel: 2 }, { rook: 4, jackal: 3, kestrel: 1, bastion: 1 }, { rook: 4, jackal: 3, kestrel: 2, bastion: 2 },
      ];
      for (const [kind, count] of Object.entries(plan[Math.min(n, plan.length) - 1] ?? {})) for (let i = 0; i < Math.max(1, Math.round(count * this.diff.budget)); i++) list.push(kind as BotKind);
    } else {
      let budget = Math.min(70, 5 + n * 3.5) * this.diff.budget;
      const pool: BotKind[] = ['rook', 'rook', ...(n >= 2 ? ['jackal'] as const : []), ...(n >= 3 ? ['kestrel'] as const : []), ...(n >= 4 ? ['bastion'] as const : [])];
      while (budget >= 2) { const k = this.rng.pick(pool); if (BOTS[k].cost <= budget) { list.push(k); budget -= BOTS[k].cost; } }
    }
    for (let i = list.length - 1; i > 0; i--) { const j = this.rng.int(i + 1); [list[i], list[j]] = [list[j] as BotKind, list[i] as BotKind]; }
    return list;
  }

  private updateWaves(dt: number): void {
    if (this.phase === 'intermission') {
      this.phaseT -= dt;
      if (this.phaseT > 0) return;
      this.wave++; this.queue = this.composeWave(this.wave); this.phase = 'fighting'; this.spawnT = 0;
      this.emit({ type: 'wave', n: this.wave, count: this.queue.length });
      return;
    }
    this.spawnT -= dt;
    const alive = this.alive.length;
    if (this.queue.length && this.spawnT <= 0 && alive < MAX_ALIVE) { this.spawn(this.queue.shift() as BotKind); this.spawnT = 0.7; }
    if (this.queue.length || alive) return;
    this.emit({ type: 'waveClear', n: this.wave });
    this.stats.score += Math.round(250 * this.wave * this.diff.score);
    if (this.opts.mode === 'operation' && this.wave >= OPERATION_WAVES) { this.finish(true); return; }
    this.phase = 'intermission'; this.phaseT = INTERMISSION;
    this.player.hp = Math.min(PLAYER.hp, this.player.hp + 25); this.restock(1);
  }

  spawn(kind: BotKind, at?: Vec2): Bot {
    let best = at, bs = -Infinity;
    if (!best) for (const s of this.level.botSpawns) {
      const hidden = !this.level.clear(this.eye, { x: s.x, y: 1.5, z: s.z });
      const crowded = this.bots.some(b => !b.dead && dist2(b, s) < 1.5), d = dist2(s, this.player);
      const score = (hidden ? 30 : 0) + (d > 14 ? 30 : d) - (crowded ? 60 : 0) + this.rng.next() * 20;
      if (score > bs) { bs = score; best = s; }
    }
    const pos = best as Vec2, b = new Bot(this.nextId++, kind, pos.x, pos.z, this.diff.hp, this);
    this.bots.push(b);
    return b;
  }
}
