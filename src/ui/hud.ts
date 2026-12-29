import { BOTS, MODES, OPERATION_WAVES, WEAPON_ORDER, WEAPONS } from '../sim/config.ts';
import { CONTAINER_H, CRATE_H, WALL_H } from '../sim/level.ts';
import type { GameEvent, World } from '../sim/world.ts';

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Missing element #${id}`);
  return e as T;
};
export const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const PICKUP_TEXT = { health: 'HEALTH RESTORED', armour: 'ARMOUR FITTED', ammo: 'AMMO RESTOCKED' };
const MAP_PX = 6;

/** Reads the world and writes the DOM, touching only values that changed. */
export class Hud {
  private readonly last = new Map<string, string>();
  private readonly heard = new Map<number, number>();
  private base: HTMLCanvasElement | null = null; private mapT = 0; private motion = true;
  private readonly crosshair = $('crosshair'); private readonly map = $<HTMLCanvasElement>('minimap');

  constructor() {
    $('slots').replaceChildren(...WEAPON_ORDER.map((id, i) => {
      const d = document.createElement('div'); d.className = 'slot'; d.id = `slot-${id}`;
      const k = document.createElement('kbd'), n = document.createElement('span'), a = document.createElement('b'); k.textContent = String(i + 1); n.textContent = WEAPONS[id].name; a.id = `slot-ammo-${id}`; d.append(k, n, a); return d;
    }));
  }
  setReduceMotion(on: boolean): void { this.motion = !on; }
  private text(id: string, v: string): void { if (this.last.get(id) !== v) { this.last.set(id, v); $(id).textContent = v; } }
  private cls(id: string, name: string, on: boolean): void { const k = `${id}.${name}`, v = String(on); if (this.last.get(k) !== v) { this.last.set(k, v); $(id).classList.toggle(name, on); } }
  private css(id: string, prop: string, v: string): void { const k = `${id}:${prop}`; if (this.last.get(k) !== v) { this.last.set(k, v); $(id).style.setProperty(prop, v); } }

  start(w: World): void {
    this.heard.clear(); for (const id of ['feed', 'damage-dirs']) $(id).replaceChildren();
    for (const id of ['banner', 'toast', 'hitmarker', 'hurt']) for (const a of $(id).getAnimations()) a.cancel();
    this.text('hud-map', w.level.def.name); this.text('hud-mode', `${MODES[w.opts.mode].label} · ${w.diff.label}`);
    const { level } = w, c = document.createElement('canvas'); c.width = level.w * MAP_PX; c.height = level.h * MAP_PX;
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    level.heights.forEach((h, i) => {
      g.fillStyle = h >= WALL_H - 0.01 ? '#7c878a' : h >= CONTAINER_H - 0.01 ? '#5a666a' : h >= CRATE_H - 0.01 ? '#3d484b' : 'rgba(12,17,19,.72)';
      g.fillRect(i % level.w * MAP_PX, Math.floor(i / level.w) * MAP_PX, MAP_PX, MAP_PX);
    });
    this.base = c; this.map.width = c.width; this.map.height = c.height;
  }

  events(w: World, list: readonly GameEvent[]): void {
    for (const e of list) switch (e.type) {
      case 'hit': {
        const m = $('hitmarker'); m.className = e.kill ? 'kill' : e.head ? 'head' : '';
        m.animate([{ opacity: 1, transform: `translate(-50%,-50%) scale(${e.kill ? 1.5 : 1.15})` }, { opacity: 0, transform: 'translate(-50%,-50%) scale(1)' }], { duration: e.kill ? 380 : 190, easing: 'ease-out' }); break;
      }
      case 'kill': {
        const li = document.createElement('li'), a = document.createElement('b'), how = document.createElement('i'), v = document.createElement('span'), s = document.createElement('em');
        a.textContent = 'YOU'; how.textContent = `${e.by === 'frag' ? 'FRAG' : WEAPONS[e.by].name}${e.head ? ' · HEADSHOT' : ''}`; v.textContent = BOTS[e.kind].name; s.textContent = `+${e.score}${e.combo > 1 ? ` ×${e.combo}` : ''}`;
        li.append(a, how, v, s); const feed = $('feed'); feed.prepend(li); while (feed.children.length > 5) feed.lastElementChild?.remove(); setTimeout(() => li.remove(), 5000); break;
      }
      case 'hurt': {
        const p = w.player, d = document.createElement('i'), a = Math.atan2(e.from.z - p.z, e.from.x - p.x) - p.yaw; d.style.transform = `rotate(${a}rad)`;
        const box = $('damage-dirs'); box.append(d); while (box.children.length > 6) box.firstElementChild?.remove(); d.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900 }).onfinish = () => d.remove();
        $('hurt').animate([{ opacity: Math.min(0.85, 0.3 + e.amount / 35) }, { opacity: 0 }], { duration: 420 }); break;
      }
      case 'wave': this.banner(w.opts.mode === 'operation' ? `WAVE ${e.n} / ${OPERATION_WAVES}` : `WAVE ${e.n}`, `${e.count} HOSTILES INBOUND`); break;
      case 'waveClear': this.banner('WAVE CLEARED', w.status === 'won' ? 'SECTOR SECURED' : 'RESUPPLIED · +25 HEALTH'); break;
      case 'pickup': this.toast(PICKUP_TEXT[e.kind]); break;
      case 'dry': this.toast('OUT OF AMMO · SWITCH WEAPON'); break;
      case 'botShot': this.heard.set(e.id, w.time); break;
    }
  }
  private banner(a: string, b: string): void {
    this.text('banner-title', a); this.text('banner-sub', b); const el = $('banner'); for (const x of el.getAnimations()) x.cancel();
    const y = this.motion ? '-14px' : '0'; el.animate([{ opacity: 0, transform: `translate(-50%,${y})` }, { opacity: 1, transform: 'translate(-50%,0)', offset: 0.1 }, { opacity: 1, transform: 'translate(-50%,0)', offset: 0.8 }, { opacity: 0, transform: 'translate(-50%,0)' }], { duration: 2800 });
  }
  toast(t: string): void { this.text('toast', t); const el = $('toast'); for (const x of el.getAnimations()) x.cancel(); el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: 1500 }); }

  update(w: World, dt: number, focalPx: number, locked: boolean, touch: boolean): void {
    const p = w.player, ammo = p.ammo[p.weapon], def = w.def, hp = Math.ceil(p.hp);
    this.text('hp', String(hp)); this.css('hp-fill', 'width', `${hp}%`); this.cls('vitals', 'low', hp <= 30);
    this.text('armour', String(Math.ceil(p.armour))); this.css('armour-fill', 'width', `${Math.ceil(p.armour)}%`); this.css('low-health', 'opacity', hp <= 30 && hp > 0 ? String(Math.round((1 - hp / 34) * 100) / 100) : '0');
    this.text('mag', String(ammo.mag)); this.text('reserve', String(ammo.reserve)); this.cls('ammo', 'low', ammo.mag <= def.mag * 0.25); this.text('frags', String(p.frags)); this.text('touch-frags', String(p.frags)); this.text('weapon-name', def.name); this.text('weapon-label', def.label);
    for (const id of WEAPON_ORDER) { this.cls(`slot-${id}`, 'on', id === p.weapon); this.text(`slot-ammo-${id}`, String(p.ammo[id].mag + p.ammo[id].reserve)); }
    this.text('score', String(w.stats.score).padStart(5, '0')); this.text('clock', clock(w.time)); this.text('combo', w.combo > 1 ? `STREAK ×${w.combo}` : '');
    this.text('objective', w.phase === 'intermission' ? `NEXT WAVE IN ${Math.max(0, Math.ceil(w.phaseT))}` : `WAVE ${w.wave} · ${w.remaining} HOSTILE${w.remaining === 1 ? '' : 'S'}`);
    const reloading = p.reloadT > 0; this.cls('reload', 'on', reloading); if (reloading) this.css('reload-fill', 'width', `${Math.round((1 - p.reloadT / def.reload) * 100)}%`);
    this.cls('prompt', 'on', !reloading && ammo.mag === 0 || !locked && !touch); this.text('prompt', !locked && !touch ? 'CLICK TO AIM WITH THE MOUSE' : ammo.reserve ? touch ? 'TAP RELOAD' : 'RELOAD [R]' : 'NO AMMO · SWITCH WEAPON');
    const scope = p.weapon === 'marksman' && p.ads > 0.8; this.cls('scope', 'on', scope); this.cls('crosshair', 'hide', scope || (p.ads > 0.7 && p.weapon !== 'shotgun') || p.sprinting);
    const gap = Math.max(3, Math.round(w.spread * focalPx)); if (this.last.get('gap') !== String(gap)) { this.last.set('gap', String(gap)); this.crosshair.style.setProperty('--gap', `${gap}px`); }
    this.mapT -= dt; if (this.mapT <= 0) { this.mapT = 1 / 20; this.drawMap(w); }
  }
  private drawMap(w: World): void {
    const g = this.map.getContext('2d'), p = w.player, k = MAP_PX / 2; if (!g || !this.base) return;
    g.clearRect(0, 0, this.map.width, this.map.height); g.drawImage(this.base, 0, 0);
    for (const q of w.pickups) if (q.wait <= 0) { g.fillStyle = q.kind === 'health' ? '#4dff9a' : q.kind === 'armour' ? '#57b8ff' : '#ffc64d'; g.fillRect(q.x * k - 2, q.z * k - 2, 4, 4); }
    // Bots appear when they can see the player or have fired recently, so staying quiet keeps them hidden both ways.
    for (const b of w.bots) if (!b.dead && (b.visible || w.time - (this.heard.get(b.id) ?? -9) < 2 || w.remaining <= 2)) { g.fillStyle = '#ff5357'; g.beginPath(); g.arc(b.x * k, b.z * k, 3.4, 0, 7); g.fill(); }
    g.save(); g.translate(p.x * k, p.z * k); g.rotate(p.yaw); g.fillStyle = 'rgba(219,255,70,.16)'; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 34, -0.75, 0.75); g.fill(); g.fillStyle = '#dbff46'; g.beginPath(); g.moveTo(7, 0); g.lineTo(-4, -4.5); g.lineTo(-2, 0); g.lineTo(-4, 4.5); g.fill(); g.restore();
  }
}
