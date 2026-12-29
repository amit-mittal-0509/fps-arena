import { CELL, STEP, type Level } from './level.ts';
import { dist2, type Vec2 } from './math.ts';

/** A* over floor cells with corner-safe diagonals, then string-pulled into straight walkable legs. */
export class Nav {
  private readonly g: Float32Array;
  private readonly from: Int32Array;
  private readonly stamp: Uint32Array;
  private readonly closed: Uint32Array;
  private run = 0;
  private heap: number[] = [];
  private keys: number[] = [];

  constructor(readonly level: Level) {
    const n = level.w * level.h;
    this.g = new Float32Array(n); this.from = new Int32Array(n);
    this.stamp = new Uint32Array(n); this.closed = new Uint32Array(n);
  }

  open(cx: number, cz: number): boolean { return this.level.heightAt(cx, cz) <= STEP; }

  /** Nearest floor cell to a point, used when the target is standing on a crate. */
  nearest(p: Vec2): number {
    const { level } = this, cx = Math.floor(p.x / CELL), cz = Math.floor(p.z / CELL);
    if (this.open(cx, cz)) return level.index(cx, cz);
    let best = -1, bd = Infinity;
    for (const i of level.floorCells) {
      const d = dist2(level.center(i), p);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** Waypoints from a to b (excluding a), or null if unreachable. `extra` adds cost to cells, for flanking. */
  path(a: Vec2, b: Vec2, radius: number, extra?: (cell: number) => number): Vec2[] | null {
    const { level } = this, w = level.w, start = this.nearest(a), goal = this.nearest(b);
    const run = ++this.run, gx = goal % w, gz = Math.floor(goal / w);
    const est = (x: number, z: number) => {
      const dx = Math.abs(x - gx), dz = Math.abs(z - gz);
      return Math.max(dx, dz) + 0.41421 * Math.min(dx, dz);
    };
    this.heap = []; this.keys = [];
    this.g[start] = 0; this.from[start] = -1; this.stamp[start] = run;
    this.push(start, 0);
    let found = false;
    while (this.heap.length) {
      const i = this.pop();
      if (i === goal) { found = true; break; }
      if (this.closed[i] === run) continue;
      this.closed[i] = run;
      const x = i % w, z = Math.floor(i / w), gi = this.g[i] as number;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dz) || !this.open(x + dx, z + dz)) continue;
        if (dx && dz && (!this.open(x + dx, z) || !this.open(x, z + dz))) continue;
        const j = i + dz * w + dx, cost = gi + (dx && dz ? 1.41421 : 1) + (extra ? extra(j) : 0);
        if (this.stamp[j] === run && cost >= (this.g[j] as number) - 1e-5) continue;
        this.stamp[j] = run; this.g[j] = cost; this.from[j] = i;
        this.push(j, cost + est(x + dx, z + dz));
      }
    }
    if (!found) return null;
    const pts: Vec2[] = [];
    for (let i = goal; i !== -1; i = this.from[i] as number) pts.push(level.center(i));
    pts.reverse();
    // Finish on the exact point when it can be stood on; otherwise stop at the cell centre.
    const last = pts[pts.length - 1] as Vec2;
    if (level.walkable(last, b, radius)) pts.push({ x: b.x, z: b.z });
    return this.smooth(a, pts, radius, !!extra);
  }

  private smooth(a: Vec2, pts: Vec2[], r: number, keepShape: boolean): Vec2[] {
    const out: Vec2[] = [];
    let at = a, i = 0;
    while (i < pts.length) {
      let far = i;
      // Weighted routes only merge short spans, so smoothing does not undo the detour.
      const limit = keepShape ? Math.min(pts.length - 1, i + 2) : pts.length - 1;
      for (let j = limit; j > i; j--) if (this.level.walkable(at, pts[j] as Vec2, r)) { far = j; break; }
      at = pts[far] as Vec2; out.push(at); i = far + 1;
    }
    return out;
  }

  private push(i: number, k: number): void {
    const h = this.heap, ks = this.keys;
    let c = h.length;
    h.push(i); ks.push(k);
    while (c > 0) {
      const p = (c - 1) >> 1;
      if ((ks[p] as number) <= k) break;
      h[c] = h[p] as number; ks[c] = ks[p] as number; c = p;
    }
    h[c] = i; ks[c] = k;
  }
  private pop(): number {
    const h = this.heap, ks = this.keys, top = h[0] as number, i = h.pop() as number, k = ks.pop() as number, n = h.length;
    if (!n) return top;
    let p = 0;
    for (;;) {
      let c = 2 * p + 1;
      if (c >= n) break;
      if (c + 1 < n && (ks[c + 1] as number) < (ks[c] as number)) c++;
      if ((ks[c] as number) >= k) break;
      h[p] = h[c] as number; ks[p] = ks[c] as number; p = c;
    }
    h[p] = i; ks[p] = k;
    return top;
  }
}
