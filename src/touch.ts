import type { Controls } from './input.ts';
import { WEAPON_ORDER } from './sim/config.ts';
import { $ } from './ui/hud.ts';

const RADIUS = 52, SPRINT_AT = 1.3, LOOK_SCALE = 2.4;
/** Buttons act as the matching key, so the match rules never know which device is in use. Toggles stay on until tapped again. */
const BUTTONS: Record<string, { key: string; toggle?: boolean }> = {
  'touch-fire': { key: 'KeyF' }, 'touch-aim': { key: 'KeyV', toggle: true }, 'touch-jump': { key: 'Space' },
  'touch-crouch': { key: 'KeyC' }, 'touch-reload': { key: 'KeyR' }, 'touch-frag': { key: 'KeyG' },
};
type Finger = { role: 'move' | 'look'; x: number; y: number; key?: string; button?: HTMLElement };

/** On-screen controls: a stick wherever the left thumb lands, and look by dragging anywhere else, including from the fire button. */
export class TouchControls {
  private readonly fingers = new Map<number, Finger>(); private readonly stick = $('stick'); private readonly knob = $('stick-knob');

  constructor(private readonly controls: Controls, onPause: () => void) {
    const layer = $('touch');
    // Without this, iOS adds its own scrolling, magnifier and delayed mouse events.
    for (const el of [layer, $('slots')]) for (const type of ['touchstart', 'touchmove'] as const) el.addEventListener(type, e => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    layer.addEventListener('pointerdown', e => {
      if (!controls.enabled || e.pointerType === 'mouse') return;
      const button = (e.target as Element).closest<HTMLElement>('button'), spec = button && BUTTONS[button.id];
      if (button && !spec) return;
      try { layer.setPointerCapture(e.pointerId); } catch { /* the finger has already lifted */ }
      if (button && spec) {
        if (spec.toggle && controls.isHeld(spec.key)) controls.up(spec.key); else controls.down(spec.key);
        this.fingers.set(e.pointerId, { role: 'look', x: e.clientX, y: e.clientY, button, ...(spec.toggle ? {} : { key: spec.key }) }); button.classList.add('down');
      } else if (e.clientX < layer.clientWidth * 0.45 && ![...this.fingers.values()].some(f => f.role === 'move')) {
        this.fingers.set(e.pointerId, { role: 'move', x: e.clientX, y: e.clientY });
        this.stick.style.left = `${e.clientX}px`; this.stick.style.top = `${e.clientY}px`; this.stick.classList.add('on'); this.move(0, 0);
      } else this.fingers.set(e.pointerId, { role: 'look', x: e.clientX, y: e.clientY });
      this.sync();
    });
    layer.addEventListener('pointermove', e => {
      const f = this.fingers.get(e.pointerId); if (!f) return;
      if (f.role === 'move') this.move((e.clientX - f.x) / RADIUS, (e.clientY - f.y) / RADIUS);
      else { controls.addLook((e.clientX - f.x) * LOOK_SCALE, (e.clientY - f.y) * LOOK_SCALE); f.x = e.clientX; f.y = e.clientY; }
    });
    const lift = (e: PointerEvent) => this.lift(e.pointerId);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) layer.addEventListener(type, lift);
    WEAPON_ORDER.forEach((id, i) => $(`slot-${id}`).addEventListener('pointerdown', () => { if (controls.enabled) controls.tap(`Digit${i + 1}`); }));
    $('touch-pause').addEventListener('pointerdown', e => { e.stopPropagation(); onPause(); });
  }
  private move(x: number, y: number): void {
    const len = Math.hypot(x, y), k = len > 1 ? 1 / len : 1, dead = len < 0.12 ? 0 : 1;
    this.knob.style.transform = `translate(${x * k * RADIUS}px,${y * k * RADIUS}px)`;
    const sprint = -y > SPRINT_AT && Math.abs(x) < -y; this.stick.classList.toggle('sprint', sprint);
    this.controls.setStick(-y * k * dead, x * k * dead, sprint);
  }
  private lift(id: number): void {
    const f = this.fingers.get(id); if (!f) return;
    this.fingers.delete(id); f.button?.classList.remove('down'); if (f.key) this.controls.up(f.key);
    if (f.role === 'move') { this.stick.classList.remove('on'); this.move(0, 0); }
    this.sync();
  }
  /** Shows which toggles are on. Called every frame too, because jumping also ends a crouch. */
  sync(): void {
    for (const [id, on] of [['touch-aim', this.controls.isHeld('KeyV')], ['touch-crouch', this.controls.crouching]] as const) if ($(id).classList.contains('on') !== on) { $(id).classList.toggle('on', on); $(id).setAttribute('aria-pressed', String(on)); }
  }
  /** Forgets every finger, for when a match pauses or ends. */
  clear(): void { for (const id of [...this.fingers.keys()]) this.lift(id); this.sync(); }
}

/** Browsers that allow it fill the screen and turn sideways. iPhones do not, and simply carry on. */
export async function goFullscreen(): Promise<void> {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await (screen.orientation as ScreenOrientation & { lock?(o: string): Promise<void> }).lock?.('landscape');
  } catch { /* not supported here */ }
}
