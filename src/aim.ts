import { clamp, dist2, wrapAngle } from './sim/math.ts';
import type { World } from './sim/world.ts';

/** Thumbs are far less exact than a mouse. Near a bot in plain sight, turning slows down, and while firing or aiming the view drifts gently on to it. */
export function assistLook(w: World, yaw: number, pitch: number, dt: number, engaged: boolean): [number, number] {
  const p = w.player, eye = w.eye; let best = 0, dYaw = 0, dPitch = 0;
  for (const b of w.bots) {
    const d = dist2(p, b); if (b.dead || d < 0.5 || d > 45) continue;
    const y = wrapAngle(Math.atan2(b.z - p.z, b.x - p.x) - p.yaw), at = { x: b.x, y: b.height * 0.68, z: b.z }, e = Math.atan2(at.y - eye.y, d) - p.pitch;
    // The zone is a little wider than the bot, and never tiny at long range.
    const near = 1 - Math.hypot(y, e) / (0.05 + b.def.radius * 2 / d);
    if (near > best && w.level.clear(eye, at)) { best = near; dYaw = y; dPitch = e; }
  }
  if (best <= 0) return [yaw, pitch];
  const slow = 1 - 0.5 * Math.min(1, best * 2), pull = engaged ? 0.55 * dt : 0;
  return [yaw * slow + clamp(dYaw, -pull, pull), pitch * slow + clamp(dPitch, -pull, pull)];
}
