import { expect, test } from 'vitest';
import { assistLook } from '../../src/aim.ts';
import { loadProfile } from '../../src/settings.ts';
import { World } from '../../src/sim/world.ts';

function scene(yaw: number, x = 13) {
  const w = new World({ map: 'pit', mode: 'operation', difficulty: 'easy', seed: 1 }); w.player.x = 5; w.player.z = 5; w.player.yaw = yaw; w.player.pitch = -0.03; w.spawn('rook', { x, z: 5 }); return w;
}
test('slows turning near a bot and leaves it alone elsewhere', () => {
  expect(Math.abs(assistLook(scene(0.02), 0.1, 0, 1 / 60, false)[0])).toBeLessThan(0.07);
  expect(assistLook(scene(0.6), 0.1, 0.02, 1 / 60, true)).toEqual([0.1, 0.02]);
});
test('drifts on to the bot only while firing or aiming, and never overshoots', () => {
  expect(assistLook(scene(0.06), 0, 0, 1 / 60, false)[0]).toBe(0);
  const w = scene(0.06); for (let i = 0; i < 60; i++) w.look(...assistLook(w, 0, 0, 1 / 60, true)); expect(Math.abs(w.player.yaw)).toBeLessThan(0.01);
});
test('ignores dead bots and bots behind walls', () => {
  const dead = scene(0.02); dead.bots[0]!.dead = true; expect(assistLook(dead, 0.1, 0, 1 / 60, true)).toEqual([0.1, 0]);
  const hidden = scene(0.02), at = { x: 13, y: 1.2, z: 5 }; hidden.level.clear = (_a, b) => Math.abs(b.x - at.x) > 0.01; expect(assistLook(hidden, 0.1, 0, 1 / 60, true)).toEqual([0.1, 0]);
});
test('phones start on low quality, and a saved choice still wins', () => {
  expect(loadProfile(null, false, true).settings.quality).toBe('low'); expect(loadProfile(null).settings.quality).toBe('medium');
  expect(loadProfile({ getItem: () => '{"settings":{"quality":"high","aimAssist":false}}', setItem: () => {} }, false, true).settings).toMatchObject({ quality: 'high', aimAssist: false });
});
