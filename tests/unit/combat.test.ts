import { describe, expect, it } from 'vitest';
import { FRAG, PLAYER, WEAPON_ORDER, WEAPONS, type BotKind } from '../../src/sim/config.ts';
import { dist2 } from '../../src/sim/math.ts';
import { idleInput, World, type GameEvent, type Input } from '../../src/sim/world.ts';

const DT = 1 / 60;
const make = (o: Partial<World['opts']> = {}) => new World({ map: 'pit', difficulty: 'medium', mode: 'operation', seed: 7, ...o });
/** A world that never starts a wave, for isolated checks. */
const quiet = (o = {}) => { const w = make(o); w.phaseT = 1e9; return w; };
const run = (w: World, secs: number, input: Partial<Input> = {}, first: Partial<Input> = {}) => {
  const ev: GameEvent[] = [];
  for (let i = 0; i < Math.round(secs / DT); i++) { w.step({ ...idleInput(), ...input, ...(i ? {} : first) }, DT); ev.push(...w.drain()); }
  return ev;
};
/** Put a motionless target in front of the player and aim at its chest or head. */
const target = (w: World, d: number, kind: BotKind = 'rook', head = false) => {
  const p = w.player; p.x = 5; p.z = 5; p.yaw = 0; p.ads = 1;
  const b = w.spawn(kind, { x: 5 + d, z: 5 });
  p.pitch = Math.atan2((head ? 1.62 * b.def.scale : 1.1) - w.eye.y, d);
  return b;
};

describe('movement', () => {
  it('walks, sprints and crouches at different speeds', () => {
    const go = (i: Partial<Input>) => { const w = quiet(); w.player.x = 5; w.player.z = 5; w.player.yaw = 0; run(w, 0.5, { forward: 1, ...i }); return w.player.x - 5; };
    expect(go({ sprint: true })).toBeGreaterThan(go({}) * 1.3); expect(go({ crouch: true })).toBeLessThan(go({}) * 0.75);
  });
  it('strafes right relative to the view and does not go faster diagonally', () => {
    const w = quiet(); w.player.x = 13; w.player.z = 5; w.player.yaw = 0; run(w, 0.3, { strafe: 1 }); expect(w.player.z).toBeGreaterThan(6);
    const v = quiet(); v.player.x = 13; v.player.z = 5; v.player.yaw = 0; run(v, 0.3, { strafe: 1, forward: 1 }); expect(Math.hypot(v.player.vx, v.player.vz)).toBeLessThan(PLAYER.walk + 0.01);
  });
  it('jumps onto a crate and stands there', () => {
    const w = quiet(), p = w.player; p.x = 9.2; p.z = 3; p.yaw = 0; // crate at x 12..14
    run(w, 0.35, { forward: 1 }); run(w, 0.45, { forward: 1 }, { jump: true }); run(w, 0.4);
    expect(p.y).toBeCloseTo(1.1); expect(p.grounded).toBe(true);
  });
  it('cannot walk through a crate', () => { const w = quiet(), p = w.player; p.x = 9; p.z = 3; p.yaw = 0; run(w, 2, { forward: 1 }); expect(p.x).toBeCloseTo(12 - PLAYER.radius, 2); });
});

describe('weapons', () => {
  it.each(WEAPON_ORDER)('%s hits what it is aimed at and obeys its fire rate', id => {
    const w = quiet(), p = w.player, d = WEAPONS[id], b = target(w, 6, 'bastion'); b.hp = 1e6;
    p.weapon = id; p.ads = 1;
    const before = p.ammo[id].mag;
    // Step only the weapon so the target stays still.
    const upd = (i: Partial<Input>) => (w as unknown as { updateWeapon(i: Input, dt: number): void }).updateWeapon({ ...idleInput(), ads: true, ...i }, DT);
    upd({ firePressed: true, fire: true });
    expect(p.ammo[id].mag).toBe(before - 1); expect(b.hp).toBeLessThan(1e6);
    upd({ firePressed: true, fire: true }); expect(p.ammo[id].mag).toBe(before - 1);
    let n = 0; for (let t = 0; t < 1; t += DT) { const m = p.ammo[id].mag; upd({ fire: true }); n += m - p.ammo[id].mag; }
    if (d.auto) expect(n).toBeGreaterThan(8); else expect(n).toBeLessThanOrEqual(1);
  });
  it('does more damage to the head', () => {
    const dmg = (head: boolean) => { const w = quiet(), b = target(w, 6, 'bastion', head); w.player.weapon = 'pistol'; w.step({ ...idleInput(), ads: true, firePressed: true }, DT); return b.maxHp - b.hp; };
    expect(dmg(true)).toBeCloseTo(dmg(false) * WEAPONS.pistol.head, 0);
  });
  it('is stopped by walls', () => {
    const w = quiet(), b = target(w, 10); w.player.z = 9; b.z = 9; w.player.x = 5; b.x = 13; // containers at x 6..10
    run(w, 0.05, {}, { firePressed: true }); expect(b.hp).toBe(b.maxHp);
  });
  it('takes time to reload, draws from reserve, and is cancelled by switching', () => {
    const w = quiet(), a = w.player.ammo.carbine; a.mag = 10; a.reserve = 15;
    run(w, 1, {}, { reload: true }); expect(a.mag).toBe(10);
    run(w, 1); expect(a).toEqual({ mag: 25, reserve: 0 });
    a.reserve = 30; run(w, 0.5, {}, { reload: true }); run(w, 3, {}, { slot: 0 });
    expect(a.mag).toBe(25); expect(w.player.weapon).toBe('pistol');
  });
  it('loads the shotgun one shell at a time and can fire midway', () => {
    const w = quiet(), a = w.player.ammo.shotgun; run(w, 0.6, {}, { slot: 2 }); a.mag = 1;
    run(w, 1.05, {}, { reload: true }); expect(a.mag).toBe(3);
    run(w, 0.05, {}, { firePressed: true }); expect(a.mag).toBe(2); expect(w.player.reloadT).toBe(0);
  });
  it('switches by slot, wheel and last weapon', () => {
    const w = quiet(); run(w, 0.1, {}, { slot: 3 }); expect(w.player.weapon).toBe('marksman');
    run(w, 0.1, {}, { cycle: 1 }); expect(w.player.weapon).toBe('pistol'); run(w, 0.1, {}, { last: true }); expect(w.player.weapon).toBe('marksman');
  });
  it('auto-reloads when empty and clicks when out of ammo', () => {
    const w = quiet(), a = w.player.ammo.carbine; a.mag = 0;
    expect(run(w, 0.1, {}, { firePressed: true }).some(e => e.type === 'reload')).toBe(true);
    const v = quiet(); v.player.ammo.carbine = { mag: 0, reserve: 0 };
    expect(run(v, 0.1, {}, { firePressed: true }).some(e => e.type === 'dry')).toBe(true);
  });
  it('aiming tightens spread; moving widens it', () => { const w = quiet(), hip = w.spread; w.player.ads = 1; expect(w.spread).toBeLessThan(hip / 3); w.player.ads = 0; w.player.vx = 5; expect(w.spread).toBeGreaterThan(hip); });
});

describe('damage and scoring', () => {
  it('armour soaks part of the damage and death ends the match once', () => {
    const w = quiet(); w.player.armour = 50; w.hurtPlayer(50, { x: 0, z: 0 });
    expect(w.player.armour).toBeCloseTo(20); expect(w.player.hp).toBeCloseTo(80);
    w.hurtPlayer(500, { x: 0, z: 0 }); w.hurtPlayer(500, { x: 0, z: 0 });
    expect(w.status).toBe('lost'); expect(w.drain().filter(e => e.type === 'end').length).toBe(1);
  });
  it('builds a combo and lets it lapse', () => {
    const w = quiet(); for (let i = 0; i < 2; i++) w.hurtBot(w.spawn('rook', { x: 30, z: 3 }), 999, false, 'carbine');
    expect(w.stats.score).toBe(300); run(w, 6); w.hurtBot(w.spawn('rook', { x: 30, z: 3 }), 999, true, 'carbine'); expect(w.stats.score).toBe(450);
  });
  it('frags hurt what they can see and are stopped by walls', () => {
    const w = quiet(), near = w.spawn('bastion', { x: 9, z: 3 }), behind = w.spawn('bastion', { x: 5, z: 31 });
    w.player.x = 40; w.player.z = 32;
    w.grenades.push({ id: 1, x: 7, y: 0.1, z: 3, vx: 0, vy: 0, vz: 0, fuse: 0.01, prev: { x: 7, y: 0.1, z: 3 } }); w.step(idleInput(), DT);
    expect(near.hp).toBeLessThan(near.maxHp); expect(behind.hp).toBe(behind.maxHp);
  });
  it('thrown frags stay inside the arena and explode', () => {
    for (let i = 0; i < 24; i++) {
      const w = quiet(); w.player.yaw = i * Math.PI / 12; w.player.pitch = (i % 5 - 2) * 0.2; w.step({ ...idleInput(), grenade: true }, DT);
      let boom = false;
      for (let t = 0; t < FRAG.fuse + 0.1; t += DT) {
        for (const g of w.grenades) { expect(g.y).toBeGreaterThan(-0.01); expect(w.level.heightAt(Math.floor(g.x / 2), Math.floor(g.z / 2))).toBeLessThanOrEqual(g.y + 0.01); }
        w.step(idleInput(), DT); boom ||= w.drain().some(e => e.type === 'explosion');
      }
      expect(boom).toBe(true); expect(w.player.frags).toBe(FRAG.start - 1);
    }
  });
  it('pickups apply once and come back later', () => {
    const w = quiet(), k = w.pickups.find(q => q.kind === 'armour')!; w.player.x = k.x; w.player.z = k.z;
    run(w, 1); expect(w.player.armour).toBe(50); expect(k.wait).toBeGreaterThan(0); run(w, 23); expect(w.player.armour).toBe(100);
  });
});

describe('waves', () => {
  it('runs five operation waves and then wins', () => {
    const w = make(), counts: number[] = [];
    for (let t = 0; t < 400 && w.status === 'playing'; t += DT) {
      w.player.hp = 100; w.step(idleInput(), DT);
      for (const e of w.drain()) if (e.type === 'wave') counts.push(e.count);
      for (const b of w.alive) w.hurtBot(b, 1e4, false, 'carbine');
    }
    expect(w.status).toBe('won'); expect(counts.length).toBe(5); expect(counts[4]).toBeGreaterThan(counts[0]!);
  });
  it('survival grows and brings in every bot type', () => {
    const w = make({ mode: 'survival' }); expect(new Set(w.composeWave(12)).size).toBe(4); expect(w.composeWave(12).length).toBeGreaterThan(w.composeWave(1).length);
  });
  it('hard sends more bots than easy', () => expect(make({ difficulty: 'hard' }).composeWave(5).length).toBeGreaterThan(make({ difficulty: 'easy' }).composeWave(5).length));
});

describe('bot behaviour', () => {
  it('does not notice the player through a wall', () => {
    const w = quiet(), b = w.spawn('rook', { x: 13, z: 9 }); w.player.x = 5; w.player.z = 9; // containers between
    w.step(idleInput(), DT); expect(b.visible).toBe(false); expect(b.seen).toBe(0);
  });
  it('needs its reaction time before engaging, then hurts a player who stands still', () => {
    const w = quiet(), b = target(w, 12); let spotted = -1, hurt = false;
    for (let t = 0; t < 8; t += DT) { w.step(idleInput(), DT); if (spotted < 0 && b.state === 'engage') spotted = t; hurt ||= w.player.hp < 100; }
    expect(spotted).toBeGreaterThan(0.25); expect(spotted).toBeLessThan(2); expect(hurt).toBe(true);
  });
  it('comes to investigate gunfire it cannot see', () => {
    const w = quiet(), b = w.spawn('rook', { x: 21, z: 31 }); w.player.x = 21; w.player.z = 5; b.patience = 1e9;
    w.step(idleInput(), DT); if (b.visible) return;
    w.noise(w.player, 50); expect(b.state).toBe('investigate');
    let best = 99; for (let t = 0; t < 12; t += DT) { w.step(idleInput(), DT); w.player.hp = 100; best = Math.min(best, dist2(b, w.player)); }
    expect(best).toBeLessThan(18);
  });
  it('never lets more than the allowed number shoot at once', () => {
    const w = make({ difficulty: 'medium' }); w.phaseT = 1e9; w.player.x = 23; w.player.z = 5;
    for (let i = 0; i < 9; i++) w.spawn('rook', { x: 13 + i * 2, z: 31 });
    let max = 0; for (let t = 0; t < 20; t += DT) { w.player.hp = 100; w.step(idleInput(), DT); max = Math.max(max, w.tokensInUse()); }
    expect(max).toBeGreaterThan(1); expect(max).toBeLessThanOrEqual(3);
  });
  it('breaks for cover once when badly hurt', () => {
    const w = quiet(), b = target(w, 12); run(w, 2); w.player.hp = 100; b.hp = 20; let cover = false;
    for (let t = 0; t < 1; t += DT) { w.step(idleInput(), DT); cover ||= b.state === 'cover'; } expect(cover).toBe(true);
  });
  it('runs from a live frag', () => { const w = quiet(), b = target(w, 14); w.grenades.push({ id: 9, x: b.x, y: 0.1, z: b.z + 1, vx: 0, vy: 0, vz: 0, fuse: 1.6, prev: { x: b.x, y: 0.1, z: b.z } }); w.step(idleInput(), DT); expect(b.state).toBe('evade'); });
});

it('is deterministic for a seed', () => {
  const go = () => { const w = make({ seed: 99 }); for (let i = 0; i < 1800; i++) w.step({ ...idleInput(), forward: 1, fire: i % 90 < 30, turn: Math.sin(i / 40) }, DT); return JSON.stringify([w.player, w.bots.map(b => [b.x, b.z, b.hp, b.state]), w.stats]); };
  expect(go()).toBe(go());
});
