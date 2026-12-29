import { idleInput, type Input } from './sim/world.ts';
import type { Settings } from './settings.ts';

const GAME_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyC', 'KeyR', 'KeyG', 'KeyQ', 'KeyF', 'KeyV', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Tab']);

/** Turns browser events into per-step simulation input. Presses are latched so a quick tap is never lost. */
export class Controls {
  enabled = false;
  private readonly held = new Set<string>(); private readonly taps = new Set<string>();
  private stickF = 0; private stickS = 0; private stickSprint = false;
  private left = false; private right = false; private leftTap = false; private wheel = 0; private crouch = false; private dx = 0; private dy = 0;

  constructor(private readonly canvas: HTMLElement, private settings: Settings) {
    window.addEventListener('keydown', e => {
      if (!this.enabled || e.metaKey || e.altKey) return;
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.down(e.code);
    });
    window.addEventListener('keyup', e => this.held.delete(e.code));
    window.addEventListener('blur', () => this.clear());
    document.addEventListener('mousedown', e => {
      if (!this.enabled) return;
      if (!this.locked) { if (e.target === this.canvas) this.lock(); return; }
      if (e.button === 0) { this.left = true; this.leftTap = true; } else if (e.button === 2) this.right = true;
    });
    document.addEventListener('mouseup', e => { if (e.button === 0) this.left = false; else if (e.button === 2) this.right = false; });
    document.addEventListener('mousemove', e => {
      // Some browsers report one huge jump when the pointer is first captured.
      if (this.enabled && this.locked && Math.abs(e.movementX) < 400 && Math.abs(e.movementY) < 400) { this.dx += e.movementX; this.dy += e.movementY; }
    });
    window.addEventListener('wheel', e => { if (this.enabled && e.deltaY) this.wheel = Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('contextmenu', e => { if (this.enabled) e.preventDefault(); });
  }
  // ---- Also used by the on-screen buttons ----
  down(code: string): void {
    this.held.add(code); this.taps.add(code);
    if (code === 'KeyC') this.crouch = !this.crouch;
    if (code === 'Space' || code.startsWith('Shift')) this.crouch = false;
  }
  up(code: string): void { this.held.delete(code); }
  tap(code: string): void { this.taps.add(code); }
  isHeld(code: string): boolean { return this.held.has(code); }
  get crouching(): boolean { return this.crouch; }
  get engaged(): boolean { return this.left || this.right || this.held.has('KeyF') || this.held.has('KeyV'); }
  addLook(dx: number, dy: number): void { this.dx += dx; this.dy += dy; }
  setStick(forward: number, strafe: number, sprint: boolean): void { this.stickF = forward; this.stickS = strafe; this.stickSprint = sprint; if (sprint) this.crouch = false; }

  get locked(): boolean { return document.pointerLockElement === this.canvas; }
  apply(s: Settings): void { this.settings = s; }
  lock(): void {
    // Refused right after Escape, or in embedded pages. Keyboard play still works, and clicking tries again.
    try { void Promise.resolve(this.canvas.requestPointerLock()).catch(() => {}); } catch { /* unsupported */ }
  }
  unlock(): void { if (this.locked) document.exitPointerLock(); }
  clear(): void { this.held.clear(); this.taps.clear(); this.left = this.right = this.leftTap = false; this.wheel = this.dx = this.dy = this.stickF = this.stickS = 0; this.crouch = this.stickSprint = false; }

  /** Mouse movement since the last call, in radians. */
  takeLook(zoom: number): [number, number] {
    const k = 0.0022 * this.settings.sensitivity * zoom, out: [number, number] = [this.dx * k, -this.dy * k * (this.settings.invertY ? -1 : 1)];
    this.dx = this.dy = 0; return out;
  }
  /** Read held state and consume presses. Call once per simulation step. */
  take(): Input {
    const h = (...c: string[]) => c.some(k => this.held.has(k)), t = (...c: string[]) => c.some(k => this.taps.has(k)), i = idleInput();
    i.forward = +h('KeyW', 'ArrowUp') - +h('KeyS', 'ArrowDown') + this.stickF; i.strafe = +h('KeyD') - +h('KeyA') + this.stickS; i.turn = +h('ArrowRight') - +h('ArrowLeft');
    i.jump = t('Space') || h('Space'); i.sprint = h('ShiftLeft', 'ShiftRight') || this.stickSprint; i.crouch = this.crouch;
    i.fire = this.left || h('KeyF'); i.firePressed = this.leftTap || t('KeyF'); i.ads = this.right || h('KeyV');
    i.reload = t('KeyR'); i.grenade = t('KeyG'); i.last = t('KeyQ'); i.cycle = this.wheel;
    for (let n = 0; n < 4; n++) if (t(`Digit${n + 1}`)) i.slot = n;
    this.taps.clear(); this.leftTap = false; this.wheel = 0;
    return i;
  }
}
