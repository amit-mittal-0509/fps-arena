import { describe, expect, it } from 'vitest';
import { CELL, CRATE_H, Level } from '../../src/sim/level.ts';
import { MAPS, type MapDef } from '../../src/sim/maps.ts';
import { dist2 } from '../../src/sim/math.ts';
import { Nav } from '../../src/sim/nav.ts';
import { Rng } from '../../src/sim/rng.ts';

const def = (rows: string[]): MapDef => ({ id: 't', name: 't', blurb: '', accent: 0, fog: 0, rows });
const room = new Level(def(['#######', '#P....#', '#..#..#', '#..o..#', '#....B#', '#######']));

describe('collision and rays', () => {
  it('slides along walls and never enters them', () => {
    const p = { x: 3, z: 3 };
    for (let i = 0; i < 100; i++) { p.x -= 0.1; p.z += 0.05; room.resolve(p, 0.4, 0); }
    expect(p.x).toBeCloseTo(CELL + 0.4, 5); expect(p.z).toBeGreaterThan(5);
  });
  it('blocks at crates on foot but not from on top', () => {
    const a = { x: 5.9, z: 7 }, b = { x: 5.9, z: 7 };
    expect(room.resolve(a, 0.4, 0)).toBe(true); expect(room.resolve(b, 0.4, CRATE_H)).toBe(false);
    expect(room.ground({ x: 7, z: 7 }, 0.3, CRATE_H)).toBeCloseTo(CRATE_H); expect(room.ground({ x: 7, z: 7 }, 0.3, 0)).toBe(0);
  });
  it('hits walls, floors and crate tops at the right place', () => {
    const wall = room.raycast({ x: 3, y: 1.6, z: 5 }, { x: 1, y: 0, z: 0 }, 50);
    expect(wall?.t).toBeCloseTo(3); expect(wall?.nx).toBe(-1);
    const floor = room.raycast({ x: 3, y: 1.6, z: 3 }, { x: 0, y: -1, z: 0 }, 50);
    expect(floor?.t).toBeCloseTo(1.6); expect(floor?.ny).toBe(1);
    expect(room.raycast({ x: 7, y: 3, z: 7 }, { x: 0, y: -1, z: 0 }, 50)?.t).toBeCloseTo(3 - CRATE_H, 4);
  });
  it('sees over crates but not through walls, and crouching breaks the line', () => {
    expect(room.clear({ x: 3, y: 1.6, z: 7 }, { x: 11, y: 1.6, z: 7 })).toBe(true);
    expect(room.clear({ x: 3, y: 1.6, z: 7 }, { x: 9, y: 0.9, z: 7 })).toBe(false);
    expect(room.clear({ x: 3, y: 1.6, z: 5 }, { x: 11, y: 1.6, z: 5 })).toBe(false);
  });
  it('does not leak through a wall when a ray starts exactly on a cell edge', () => {
    expect(room.raycast({ x: 6, y: 1.6, z: 5 }, { x: 1, y: 0, z: 0 }, 9)?.t ?? 99).toBeLessThan(2.01);
  });
});

describe.each(MAPS)('map $id', map => {
  const level = new Level(map), nav = new Nav(level);
  it('is enclosed', () => {
    for (let x = 0; x < level.w; x++) { expect(level.heightAt(x, 0)).toBe(4); expect(level.heightAt(x, level.h - 1)).toBe(4); }
    for (let z = 0; z < level.h; z++) { expect(level.heightAt(0, z)).toBe(4); expect(level.heightAt(level.w - 1, z)).toBe(4); }
  });
  it('has every floor cell reachable from the player start', () => {
    for (const c of level.floorCells) expect(nav.path(level.playerSpawn, level.center(c), 0.58), `cell ${c}`).not.toBeNull();
  });
  it('has fair spawns and all pickup types', () => {
    expect(level.botSpawns.length).toBeGreaterThanOrEqual(4);
    expect(level.botSpawns.filter(s => dist2(s, level.playerSpawn) > 14).length).toBeGreaterThanOrEqual(3);
    expect(new Set(level.pickups.map(p => p.kind)).size).toBe(3);
  });
  it('gives walkable legs for random routes, even for the widest bot', () => {
    const rng = new Rng(5);
    for (let i = 0; i < 400; i++) {
      const a = level.center(rng.pick(level.floorCells)), b = level.center(rng.pick(level.floorCells));
      let at = a;
      for (const p of nav.path(a, b, 0.58) ?? []) { expect(level.walkable(at, p, 0.58)).toBe(true); at = p; }
      expect(dist2(at, b)).toBeLessThan(0.01);
    }
  });
});

describe('nav', () => {
  it('returns null when sealed off, and goes to the nearest floor for a target on a crate', () => {
    const sealed = new Level(def(['#######', '#P.#.B#', '#..#..#', '#######']));
    expect(new Nav(sealed).path({ x: 3, z: 3 }, { x: 9, z: 3 }, 0.4)).toBeNull();
    const p = new Nav(room).path({ x: 3, z: 3 }, { x: 7, z: 7 }, 0.4);
    expect(p && dist2(p[p.length - 1]!, { x: 7, z: 7 })).toBeLessThan(CELL * 1.5);
  });
  it('avoids penalised cells when an alternative exists', () => {
    const level = new Level(def(['#######', '#P...B#', '#.###.#', '#.....#', '#######'])), nav = new Nav(level);
    const top = level.index(3, 1), z = (extra?: (c: number) => number) => Math.max(...nav.path({ x: 3, z: 3 }, { x: 11, z: 3 }, 0.4, extra)!.map(p => p.z));
    expect(z()).toBeLessThan(4); expect(z(c => c === top ? 50 : 0)).toBeGreaterThan(6);
  });
});
