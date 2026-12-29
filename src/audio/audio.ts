import type { WeaponId } from '../sim/config.ts';
import type { Vec2 } from '../sim/math.ts';
import type { GameEvent, World } from '../sim/world.ts';

interface Place { gain: number; pan: number }
const HERE: Place = { gain: 1, pan: 0 };

/** All sound is synthesised, so there are no audio files to load or license. */
export class GameAudio {
  private ctx: AudioContext | null = null; private master: GainNode | null = null; private noiseBuf: AudioBuffer | null = null;
  private volume = 0.7; private voices = 0; private lastWhiz = 0; private lastImpact = 0;

  /** Must be called from a user gesture; browsers block audio before one. */
  unlock(): void {
    if (this.ctx) { void this.ctx.resume().catch(() => {}); return; }
    try {
      const ctx = new AudioContext(), comp = ctx.createDynamicsCompressor(), master = ctx.createGain();
      comp.threshold.value = -16; comp.ratio.value = 6; master.gain.value = this.volume; master.connect(comp).connect(ctx.destination);
      const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.ctx = ctx; this.master = master; this.noiseBuf = buf; this.ambience(ctx, master);
    } catch { this.ctx = null; }
  }
  setVolume(v: number): void { this.volume = v; if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); }
  suspend(on: boolean): void { if (this.ctx) void (on ? this.ctx.suspend() : this.ctx.resume()).catch(() => {}); }

  private ambience(ctx: AudioContext, out: AudioNode): void {
    const g = ctx.createGain(); g.gain.value = 0.035; g.connect(out);
    for (const f of [48, 48.6, 72.3]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; const l = ctx.createBiquadFilter(); l.type = 'lowpass'; l.frequency.value = 130; o.connect(l).connect(g); o.start(); }
  }
  private out(at: Place, gain: number, t: number, decay: number): GainNode | null {
    const { ctx, master } = this;
    if (!ctx || !master || ctx.state !== 'running' || this.voices > 48 || gain * at.gain < 0.004) return null;
    const g = ctx.createGain(), p = ctx.createStereoPanner(); p.pan.value = at.pan;
    g.gain.setValueAtTime(gain * at.gain, t); g.gain.exponentialRampToValueAtTime(0.0005, t + decay); g.connect(p).connect(master);
    return g;
  }
  private noise(at: Place, gain: number, decay: number, type: BiquadFilterType, freq: number, end = freq, delay = 0): void {
    const ctx = this.ctx; if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime + delay, g = this.out(at, gain, t, decay); if (!g) return;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(); s.buffer = this.noiseBuf; f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, end), t + decay);
    s.connect(f).connect(g); this.track(s); s.start(t, Math.random() * 0.4); s.stop(t + decay);
  }
  private tone(at: Place, gain: number, decay: number, type: OscillatorType, freq: number, end = freq, delay = 0): void {
    const ctx = this.ctx; if (!ctx) return;
    const t = ctx.currentTime + delay, g = this.out(at, gain, t, decay); if (!g) return;
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, end), t + decay); o.connect(g); this.track(o); o.start(t); o.stop(t + decay);
  }
  private track(n: AudioScheduledSourceNode): void { this.voices++; n.onended = () => { this.voices--; n.disconnect(); }; }

  private place(w: World, at: Vec2, reach: number): Place {
    const p = w.player, dx = at.x - p.x, dz = at.z - p.z, d = Math.hypot(dx, dz), side = d > 0.5 ? (-Math.sin(p.yaw) * dx + Math.cos(p.yaw) * dz) / d : 0;
    return { gain: Math.max(0, 1 - d / reach) ** 1.6, pan: side * 0.8 };
  }
  private gun(at: Place, id: WeaponId | 'bot' | 'botHeavy'): void {
    const [gain, decay, low, high] = { pistol: [0.5, 0.16, 150, 3400], carbine: [0.42, 0.13, 130, 4200], shotgun: [0.8, 0.34, 95, 2200], marksman: [0.8, 0.5, 80, 5200], bot: [0.42, 0.14, 120, 2600], botHeavy: [0.7, 0.4, 85, 3600] }[id] as [number, number, number, number];
    this.noise(at, gain, decay, 'lowpass', high, 260); this.noise(at, gain * 0.5, 0.03, 'highpass', 2500); this.tone(at, gain * 0.9, decay * 0.8, 'triangle', low * 1.8, low * 0.4); this.noise(at, gain * 0.16, decay * 4, 'bandpass', 700, 220, 0.03);
  }

  events(w: World, list: readonly GameEvent[]): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const e of list) switch (e.type) {
      case 'shot': this.gun(HERE, e.weapon); break;
      case 'botShot': this.gun(this.place(w, e.pos, 60), e.kind === 'kestrel' || e.kind === 'jackal' ? 'botHeavy' : 'bot'); break;
      case 'dry': this.tone(HERE, 0.12, 0.04, 'square', 1800, 900); break;
      case 'reload': this.noise(HERE, 0.2, 0.06, 'bandpass', 1900, 1200, 0.1); if (e.weapon !== 'shotgun') this.noise(HERE, 0.24, 0.07, 'bandpass', 1100, 700, 0.55); break;
      case 'shell': this.noise(HERE, 0.22, 0.05, 'bandpass', 1500, 900); break;
      case 'reloaded': this.noise(HERE, 0.26, 0.05, 'bandpass', 2400, 1500); this.noise(HERE, 0.2, 0.05, 'bandpass', 1500, 900, 0.07); break;
      case 'switch': this.noise(HERE, 0.14, 0.09, 'bandpass', 900, 1900); break;
      case 'hit': if (e.kill) { this.tone(HERE, 0.2, 0.16, 'square', 520, 180); this.tone(HERE, 0.2, 0.2, 'sine', 1250, 700, 0.03); } else this.tone(HERE, e.head ? 0.26 : 0.14, e.head ? 0.14 : 0.05, 'sine', e.head ? 1900 : 1150, e.head ? 1500 : 900); break;
      case 'impact': if (now - this.lastImpact > 0.05) { this.lastImpact = now; this.noise(this.place(w, e.pos, 25), 0.12, 0.07, 'bandpass', 2600, 900); } break;
      case 'whiz': if (now - this.lastWhiz > 0.08) { this.lastWhiz = now; this.noise({ gain: 1, pan: Math.random() * 1.6 - 0.8 }, 0.16, 0.13, 'bandpass', 4200, 1300); } break;
      case 'hurt': this.tone(HERE, 0.3, 0.16, 'sine', 170, 60); this.noise(HERE, 0.16, 0.1, 'lowpass', 900, 200); break;
      case 'step': this.noise(HERE, e.sprint ? 0.09 : 0.05, 0.08, 'lowpass', 420, 120); break;
      case 'jump': this.noise(HERE, 0.05, 0.1, 'lowpass', 600, 200); break;
      case 'land': this.noise(HERE, 0.14, 0.12, 'lowpass', 380, 90); break;
      case 'throw': this.noise(HERE, 0.12, 0.18, 'bandpass', 700, 1700); break;
      case 'bounce': this.tone(this.place(w, e.pos, 30), 0.14, 0.05, 'square', 900, 500); break;
      case 'explosion': { const at = this.place(w, e.pos, 90); this.noise(at, 1.2, 1.3, 'lowpass', 1500, 60); this.tone(at, 1, 0.7, 'sine', 95, 24); break; }
      case 'callout': { const at = this.place(w, e.pos, 40); this.tone(at, 0.1, 0.09, 'square', 640, 760); this.tone(at, 0.1, 0.11, 'square', 860, 700, 0.1); break; }
      case 'pickup': this.tone(HERE, 0.16, 0.1, 'sine', 620, 760); this.tone(HERE, 0.16, 0.16, 'sine', 930, 1100, 0.08); break;
      case 'wave': [220, 277, 330].forEach((f, i) => this.tone(HERE, 0.14, 0.5, 'sawtooth', f, f, i * 0.13)); break;
      case 'waveClear': [440, 554, 659].forEach((f, i) => this.tone(HERE, 0.13, 0.35, 'triangle', f, f, i * 0.1)); break;
      case 'end': (e.won ? [440, 554, 659, 880] : [330, 277, 220, 165]).forEach((f, i) => this.tone(HERE, 0.18, 0.7, 'triangle', f, f, i * 0.16)); break;
    }
  }
  ui(): void { this.tone(HERE, 0.07, 0.05, 'square', 1200, 900); }
}
