export interface Vec2 { x: number; z: number }
export interface Vec3 { x: number; y: number; z: number }
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export const dist2 = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);
/** Move v toward target by at most d. */
export const approach = (v: number, target: number, d: number) => v < target ? Math.min(target, v + d) : Math.max(target, v - d);
/** Yaw 0 looks along +x and grows clockwise seen from above (turning right). */
export const dirFrom = (yaw: number, pitch: number): Vec3 =>
  ({ x: Math.cos(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: Math.sin(yaw) * Math.cos(pitch) });

/** Distance along a unit ray to a vertical cylinder standing at (c.x, c.z) from y0 to y1, or Infinity. */
export function rayCylinder(o: Vec3, d: Vec3, c: Vec2, r: number, y0: number, y1: number): number {
  const ox = o.x - c.x, oz = o.z - c.z;
  const a = d.x * d.x + d.z * d.z, b = ox * d.x + oz * d.z, k = ox * ox + oz * oz - r * r;
  let near = -Infinity, far = Infinity;
  if (a < 1e-9) { if (k > 0) return Infinity; }
  else {
    const disc = b * b - a * k;
    if (disc < 0) return Infinity;
    const q = Math.sqrt(disc);
    near = (-b - q) / a; far = (-b + q) / a;
  }
  if (Math.abs(d.y) < 1e-9) { if (o.y < y0 || o.y > y1) return Infinity; }
  else {
    const t0 = (y0 - o.y) / d.y, t1 = (y1 - o.y) / d.y;
    near = Math.max(near, Math.min(t0, t1)); far = Math.min(far, Math.max(t0, t1));
  }
  if (near > far || far < 0) return Infinity;
  return Math.max(0, near);
}

export function raySphere(o: Vec3, d: Vec3, c: Vec3, r: number): number {
  const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z;
  const b = ox * d.x + oy * d.y + oz * d.z, disc = b * b - (ox * ox + oy * oy + oz * oz - r * r);
  if (disc < 0) return Infinity;
  const q = Math.sqrt(disc);
  return -b + q < 0 ? Infinity : Math.max(0, -b - q);
}
