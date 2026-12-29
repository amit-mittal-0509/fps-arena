import { expect, it } from 'vitest';
import { WEAPON_ORDER, type Difficulty, type Mode } from '../../src/sim/config.ts';
import { clamp, dist2, wrapAngle, type Vec2 } from '../../src/sim/math.ts';
import { idleInput, World } from '../../src/sim/world.ts';

const DT = 1 / 60;
export interface Report { result: string; wave: number; time: number; kills: number; stuck: number; botSeconds: number; accuracy: number; weapons: number }

/** Plays a match with a scripted player of modest skill and checks invariants on every step. */
export function play(map: string, difficulty: Difficulty, mode: Mode, seed: number, opts: { immortal?: boolean; limit?: number } = {}): Report {
  const w = new World({ map, difficulty, mode, seed }), used = new Set<string>();
  let path: Vec2[] = [], repath = 0, stuck = 0, botSeconds = 0;
  const counted = new Map<number, number>();
  const limit = opts.limit ?? 600;
  while (w.status === 'playing' && w.time < limit) {
    const p = w.player, input = idleInput(), eye = w.eye;
    const seen = w.alive.filter(b => w.level.clear(eye, { x: b.x, y: 1.2, z: b.z })).sort((a, b) => dist2(a, p) - dist2(b, p))[0];
    repath -= DT;
    if (seen) {
      const d = dist2(seen, p), ty = 1.15 * seen.def.scale;
      const yaw = wrapAngle(Math.atan2(seen.z - p.z, seen.x - p.x) - p.yaw - p.recoilY) + Math.sin(w.time * 5 + seed) * 0.03, pitch = Math.atan2(ty - eye.y, d) - p.pitch - p.recoilP;
      w.look(clamp(yaw, -5 * DT, 5 * DT), clamp(pitch, -5 * DT, 5 * DT));
      const want = d < 6 ? 2 : d > 26 ? 3 : w.player.ammo.carbine.mag + w.player.ammo.carbine.reserve > 0 ? 1 : 0;
      if (WEAPON_ORDER[want] !== p.weapon && p.equipT <= 0 && p.reloadT <= 0) input.slot = want;
      input.ads = d > 8; input.strafe = Math.sin(w.time * 1.7 + seed) > 0 ? 1 : -1;
      if (Math.abs(yaw) < 0.08) { input.fire = true; input.firePressed = w.tick % 12 === 0; }
      input.jump = w.tick % 400 === 0; input.grenade = w.tick % 700 === 0;
    } else {
      const goal = w.pickups.filter(k => k.wait <= 0 && ((k.kind === 'health' && p.hp < 60) || (k.kind === 'armour' && p.armour < 30) || (k.kind === 'ammo' && p.ammo.carbine.reserve < 40))).sort((a, b) => dist2(a, p) - dist2(b, p))[0] ?? w.alive[0];
      if (goal && (repath <= 0 || !path.length)) { path = w.nav.path(p, goal, 0.45) ?? []; repath = 1; }
      while (path[0] && dist2(p, path[0]) < 0.4) path.shift();
      if (path[0]) { w.look(clamp(wrapAngle(Math.atan2(path[0].z - p.z, path[0].x - p.x) - p.yaw), -6 * DT, 6 * DT), -p.pitch * 0.1); input.forward = 1; input.sprint = w.tick % 600 < 300; }
      if (p.ammo[p.weapon].mag < 8) input.reload = true;
    }
    w.step(input, DT);
    for (const e of w.drain()) if (e.type === 'shot') used.add(e.weapon);
    if (opts.immortal) p.hp = Math.max(p.hp, 60);
    if (![p.x, p.y, p.z, p.vx, p.vz, p.yaw, p.pitch, p.hp].every(Number.isFinite)) throw new Error('player state is not finite');
    if (w.level.heightAt(Math.floor(p.x / 2), Math.floor(p.z / 2)) > p.y + 0.36) throw new Error(`player inside geometry at ${p.x},${p.z}`);
    if (w.alive.length > 10) throw new Error('too many bots alive');
    for (const b of w.bots) {
      if (b.dead) continue;
      botSeconds += DT;
      if (![b.x, b.z, b.yaw, b.hp, b.aim.x, b.aim.y].every(Number.isFinite)) throw new Error('bot state is not finite');
      if (w.level.heightAt(Math.floor(b.x / 2), Math.floor(b.z / 2)) > 0) throw new Error(`bot ${b.kind} inside geometry at ${b.x},${b.z}`);
      const before = counted.get(b.id) ?? 0; if (b.stuckCount > before) { stuck += b.stuckCount - before; counted.set(b.id, b.stuckCount); }
    }
  }
  return { result: w.status, wave: w.wave, time: Math.round(w.time), kills: w.stats.kills, stuck, botSeconds: Math.round(botSeconds), accuracy: Math.round(w.stats.hits / Math.max(1, w.stats.shots) * 100), weapons: used.size };
}

export function soak(map: string): void {
  it.each(['easy', 'medium', 'hard'] as const)(`${map}: %s operation can be completed, with no stalls or stuck bots`, d => {
    for (const seed of [1, 2]) {
      const r = play(map, d, 'operation', seed, { immortal: true });
      console.log(map, d, JSON.stringify(r));
      expect(r.result).toBe('won'); expect(r.time).toBeLessThan(420); expect(r.weapons).toBeGreaterThanOrEqual(2);
      // At most one unstick nudge per two bot-minutes.
      expect(r.stuck / (r.botSeconds / 60)).toBeLessThan(0.5);
    }
  });
  it(`${map}: survival holds up for five minutes`, () => {
    const r = play(map, 'hard', 'survival', 3, { immortal: true, limit: 300 });
    console.log(map, 'survival', JSON.stringify(r)); expect(r.kills).toBeGreaterThan(20);
  });
  it(`${map}: difficulty matters to a mortal player`, () => {
    const score = (d: Difficulty) => [1, 2, 3, 4, 5, 6].map(s => play(map, d, 'operation', s)).reduce((n, r) => n + (r.result === 'won' ? 6 : r.wave), 0) / 6;
    const s = { easy: score('easy'), medium: score('medium'), hard: score('hard') };
    console.log(map, 'mean wave reached (6 = won)', JSON.stringify(s)); expect(s.easy).toBeGreaterThan(s.hard);
  });
}
