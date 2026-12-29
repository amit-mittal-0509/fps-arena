import type { MapDef } from './maps.ts';
import type { Vec2, Vec3 } from './math.ts';

export const CELL = 2;
export const WALL_H = 4, CONTAINER_H = 2.6, CRATE_H = 1.1;
/** Ledges up to this height do not block movement. */
export const STEP = 0.35;
const HEIGHTS: Record<string, number> = { '#': WALL_H, C: CONTAINER_H, o: CRATE_H };

export type PickupKind = 'health' | 'armour' | 'ammo';
const PICKUPS: Record<string, PickupKind> = { H: 'health', A: 'armour', M: 'ammo' };
export interface RayHit { t: number; nx: number; ny: number; nz: number }

/** Immutable collision and visibility geometry built from an ASCII map. */
export class Level {
  readonly w: number;
  readonly h: number;
  readonly heights: Float32Array;
  readonly playerSpawn: Vec2;
  readonly botSpawns: Vec2[] = [];
  readonly pickups: { kind: PickupKind; pos: Vec2 }[] = [];
  readonly floorCells: number[] = [];

  constructor(readonly def: MapDef) {
    this.h = def.rows.length;
    this.w = def.rows[0]?.length ?? 0;
    this.heights = new Float32Array(this.w * this.h);
    let spawn: Vec2 | null = null;
    def.rows.forEach((row, cz) => {
      if (row.length !== this.w) throw new Error(`Map ${def.id}: row ${cz} is ${row.length} wide, expected ${this.w}`);
      [...row].forEach((ch, cx) => {
        const i = this.index(cx, cz), pos = this.center(i);
        this.heights[i] = HEIGHTS[ch] ?? 0;
        if (!this.heights[i]) this.floorCells.push(i);
        if (ch === 'P') spawn = pos;
        else if (ch === 'B') this.botSpawns.push(pos);
        else if (PICKUPS[ch]) this.pickups.push({ kind: PICKUPS[ch], pos });
        else if (ch !== '.' && !HEIGHTS[ch]) throw new Error(`Map ${def.id}: unknown symbol "${ch}"`);
      });
    });
    if (!spawn || !this.botSpawns.length) throw new Error(`Map ${def.id}: needs a player start and bot spawns`);
    this.playerSpawn = spawn;
  }

  index(cx: number, cz: number): number { return cz * this.w + cx; }
  center(i: number): Vec2 { return { x: (i % this.w + 0.5) * CELL, z: (Math.floor(i / this.w) + 0.5) * CELL }; }
  cellAt(p: Vec2): number { return this.index(Math.floor(p.x / CELL), Math.floor(p.z / CELL)); }
  heightAt(cx: number, cz: number): number {
    return cx < 0 || cz < 0 || cx >= this.w || cz >= this.h ? WALL_H : this.heights[cz * this.w + cx] as number;
  }

  /** Push a circle out of every cell taller than feet + STEP. Mutates p; returns true if anything was touched. */
  resolve(p: Vec2, r: number, feet: number): boolean {
    let touched = false;
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      const x0 = Math.floor((p.x - r) / CELL), x1 = Math.floor((p.x + r) / CELL);
      const z0 = Math.floor((p.z - r) / CELL), z1 = Math.floor((p.z + r) / CELL);
      for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
        if (this.heightAt(cx, cz) <= feet + STEP) continue;
        const ax = cx * CELL, az = cz * CELL, bx = ax + CELL, bz = az + CELL;
        const dx = p.x - Math.max(ax, Math.min(bx, p.x)), dz = p.z - Math.max(az, Math.min(bz, p.z));
        const d = Math.hypot(dx, dz);
        if (d >= r - 1e-7) continue;
        if (d > 1e-6) { p.x += dx / d * (r - d); p.z += dz / d * (r - d); }
        else {
          // Centre is inside the block: leave through the nearest face.
          const l = p.x - ax, ri = bx - p.x, u = p.z - az, dn = bz - p.z, m = Math.min(l, ri, u, dn);
          if (m === l) p.x = ax - r; else if (m === ri) p.x = bx + r; else if (m === u) p.z = az - r; else p.z = bz + r;
        }
        moved = touched = true;
      }
      if (!moved) break;
    }
    return touched;
  }

  /** Highest surface under a circle that the feet are on or above. */
  ground(p: Vec2, r: number, feet: number): number {
    let g = 0;
    for (let cz = Math.floor((p.z - r) / CELL); cz <= Math.floor((p.z + r) / CELL); cz++)
      for (let cx = Math.floor((p.x - r) / CELL); cx <= Math.floor((p.x + r) / CELL); cx++) {
        const h = this.heightAt(cx, cz);
        if (h > g && h <= feet + STEP) g = h;
      }
    return g;
  }

  /** Exact grid traversal. The direction must be a unit vector. */
  raycast(o: Vec3, d: Vec3, max: number): RayHit | null {
    let cx = Math.floor(o.x / CELL), cz = Math.floor(o.z / CELL);
    const sx = d.x > 0 ? 1 : -1, sz = d.z > 0 ? 1 : -1;
    const ddx = d.x ? Math.abs(CELL / d.x) : Infinity, ddz = d.z ? Math.abs(CELL / d.z) : Infinity;
    let tx = d.x ? ((cx + (sx > 0 ? 1 : 0)) * CELL - o.x) / d.x : Infinity;
    let tz = d.z ? ((cz + (sz > 0 ? 1 : 0)) * CELL - o.z) / d.z : Infinity;
    let t = 0, nx = 0, nz = 0, first = true;
    for (;;) {
      const h = this.heightAt(cx, cz), exit = Math.min(tx, tz, max);
      if (first && o.y < h - 1e-3) return { t: 0, nx: -d.x, ny: -d.y, nz: -d.z };
      if (!first && o.y + d.y * t < h) return { t, nx, ny: 0, nz };
      if (d.y < 0 && o.y + d.y * exit < h) return { t: Math.max(0, (h - o.y) / d.y), nx: 0, ny: 1, nz: 0 };
      if (exit >= max) return null;
      first = false;
      if (tx < tz) { t = tx; tx += ddx; cx += sx; nx = -sx; nz = 0; } else { t = tz; tz += ddz; cz += sz; nx = 0; nz = -sz; }
      if (cx < -1 || cz < -1 || cx > this.w || cz > this.h) return null;
    }
  }

  /** True if nothing solid lies between two points. */
  clear(a: Vec3, b: Vec3): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, len = Math.hypot(dx, dy, dz);
    return len < 1e-6 || !this.raycast(a, { x: dx / len, y: dy / len, z: dz / len }, len - 1e-4);
  }

  /** True if a circle of radius r can walk straight from a to b on the floor. Slightly conservative at corners. */
  walkable(a: Vec2, b: Vec2, r: number): boolean {
    const x0 = Math.floor((Math.min(a.x, b.x) - r) / CELL), x1 = Math.floor((Math.max(a.x, b.x) + r) / CELL);
    const z0 = Math.floor((Math.min(a.z, b.z) - r) / CELL), z1 = Math.floor((Math.max(a.z, b.z) + r) / CELL);
    const dx = b.x - a.x, dz = b.z - a.z;
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      if (this.heightAt(cx, cz) <= STEP) continue;
      let t0 = 0, t1 = 1;
      for (const [o, d, lo] of [[a.x, dx, cx * CELL - r], [a.z, dz, cz * CELL - r]] as const) {
        const hi = lo + CELL + 2 * r;
        if (Math.abs(d) < 1e-9) { if (o <= lo || o >= hi) t1 = -1; }
        else { const p = (lo - o) / d, q = (hi - o) / d; t0 = Math.max(t0, Math.min(p, q)); t1 = Math.min(t1, Math.max(p, q)); }
      }
      if (t1 - t0 > 1e-9) return false;
    }
    return true;
  }
}
