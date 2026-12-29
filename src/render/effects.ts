import * as THREE from 'three';
import type { Vec3 } from '../sim/math.ts';
import { flashTexture, glowTexture, holeTexture } from './textures.ts';

interface Particle { p: THREE.Vector3; v: THREE.Vector3; life: number; total: number; size: number; gravity: number }
interface Tracer { from: THREE.Vector3; dir: THREE.Vector3; len: number; life: number; total: number; color: THREE.Color }
interface Puff { s: THREE.Sprite; life: number; total: number; from: number; to: number; rise: number; alpha: number }

const PARTICLES = 500, TRACERS = 96, HOLES = 180;
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1), ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

/** Pooled, allocation-light visual effects. Every pool has a fixed size and recycles its oldest entry. */
export class Effects {
  readonly group = new THREE.Group();
  private readonly bits: THREE.InstancedMesh; private readonly particles: (Particle | null)[] = Array(PARTICLES).fill(null); private nextBit = 0;
  private readonly lines: THREE.InstancedMesh; private readonly tracers: (Tracer | null)[] = Array(TRACERS).fill(null); private nextLine = 0;
  private readonly holes: THREE.InstancedMesh; private nextHole = 0;
  private readonly puffs: Puff[] = []; private nextPuff = 0;
  private readonly light = new THREE.PointLight(0xffc070, 0, 14, 1.6); private lightT = 0; private lightI = 0;

  constructor() {
    this.bits = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), PARTICLES);
    this.lines = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }), TRACERS);
    this.holes = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: holeTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }), HOLES);
    for (const m of [this.bits, this.lines, this.holes]) { m.frustumCulled = false; for (let i = 0; i < m.count; i++) { m.setMatrixAt(i, ZERO); m.setColorAt(i, new THREE.Color(1, 1, 1)); } this.group.add(m); }
    for (let i = 0; i < 40; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false })); s.visible = false; this.group.add(s);
      this.puffs.push({ s, life: 0, total: 1, from: 0, to: 0, rise: 0, alpha: 1 });
    }
    this.group.add(this.light);
  }
  reset(): void {
    this.particles.fill(null); this.tracers.fill(null);
    for (const m of [this.bits, this.lines, this.holes]) { for (let i = 0; i < m.count; i++) m.setMatrixAt(i, ZERO); m.instanceMatrix.needsUpdate = true; }
    for (const p of this.puffs) { p.life = 0; p.s.visible = false; }
    this.light.intensity = 0; this.lightT = 0;
  }
  burst(at: Vec3, n: number, color: THREE.ColorRepresentation, speed: number, size: number, life: number, normal: Vec3 = { x: 0, y: 1, z: 0 }, bright = 1, gravity = 12): void {
    const c = new THREE.Color(color).multiplyScalar(bright);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(1.6).add(P.set(normal.x, normal.y, normal.z)).normalize().multiplyScalar(speed * (0.3 + Math.random()));
      const t = life * (0.5 + Math.random() * 0.7), k = this.nextBit; this.nextBit = (k + 1) % PARTICLES;
      this.particles[k] = { p: new THREE.Vector3(at.x, at.y, at.z), v, life: t, total: t, size: size * (0.5 + Math.random()), gravity };
      this.bits.setColorAt(k, c);
    }
    if (this.bits.instanceColor) this.bits.instanceColor.needsUpdate = true;
  }
  tracer(from: THREE.Vector3, to: Vec3, mine: boolean): void {
    const dir = new THREE.Vector3(to.x, to.y, to.z).sub(from), len = dir.length();
    if (len < 0.5) return;
    const k = this.nextLine; this.nextLine = (k + 1) % TRACERS;
    this.tracers[k] = { from: from.clone(), dir: dir.divideScalar(len), len, life: 0.09, total: 0.09, color: new THREE.Color(mine ? 0xffe2a0 : 0xff6a4a) };
  }
  hole(at: Vec3, n: Vec3): void {
    const k = this.nextHole; this.nextHole = (k + 1) % HOLES;
    Q.setFromUnitVectors(Z, P.set(n.x, n.y, n.z)); S.setScalar(0.1 + Math.random() * 0.06);
    M.compose(new THREE.Vector3(at.x + n.x * 0.006, at.y + n.y * 0.006, at.z + n.z * 0.006), Q, S);
    this.holes.setMatrixAt(k, M); this.holes.instanceMatrix.needsUpdate = true;
  }
  puff(at: Vec3, kind: 'flash' | 'glow' | 'smoke', color: number, from: number, to: number, life: number, bright = 1, rise = 0): void {
    const p = this.puffs[this.nextPuff] as Puff; this.nextPuff = (this.nextPuff + 1) % this.puffs.length;
    const m = p.s.material;
    m.map = kind === 'flash' ? flashTexture() : glowTexture(); m.blending = kind === 'smoke' ? THREE.NormalBlending : THREE.AdditiveBlending; m.needsUpdate = true;
    m.color.set(color).multiplyScalar(bright); m.rotation = Math.random() * 6.3;
    p.s.position.set(at.x, at.y, at.z); p.s.visible = true;
    Object.assign(p, { life, total: life, from, to, rise, alpha: kind === 'smoke' ? 0.35 : 1 });
  }
  flash(at: Vec3, color: number, intensity: number, time: number): void {
    if (this.lightT > 0 && this.light.intensity > intensity) return;
    this.light.position.set(at.x, at.y, at.z); this.light.color.set(color); this.lightI = intensity; this.lightT = time; this.light.intensity = intensity;
    this.light.userData.total = time;
  }
  explosion(at: Vec3): void {
    this.flash({ x: at.x, y: at.y + 0.8, z: at.z }, 0xffa050, 260, 0.4);
    this.puff({ x: at.x, y: at.y + 0.5, z: at.z }, 'glow', 0xffb050, 2, 9, 0.28, 2.2); this.puff({ x: at.x, y: at.y + 0.4, z: at.z }, 'flash', 0xffe0a0, 2, 6, 0.16, 2);
    for (let i = 0; i < 7; i++) this.puff({ x: at.x + (Math.random() - 0.5) * 2.4, y: at.y + 0.4 + Math.random(), z: at.z + (Math.random() - 0.5) * 2.4 }, 'smoke', 0x33383a, 1.5, 5, 1.1 + Math.random() * 0.8, 1, 1.1);
    this.burst(at, 46, 0xffa848, 13, 0.07, 0.7, undefined, 2); this.burst(at, 26, 0x3b4042, 8, 0.12, 1.1);
  }
  update(dt: number): void {
    for (let i = 0; i < PARTICLES; i++) {
      const p = this.particles[i]; if (!p) continue;
      p.life -= dt;
      if (p.life <= 0) { this.particles[i] = null; this.bits.setMatrixAt(i, ZERO); continue; }
      p.v.y -= p.gravity * dt; p.p.addScaledVector(p.v, dt);
      if (p.p.y < 0.02) { p.p.y = 0.02; p.v.y *= -0.35; p.v.x *= 0.7; p.v.z *= 0.7; }
      M.compose(p.p, Q.identity(), S.setScalar(p.size * Math.min(1, p.life / p.total * 1.6))); this.bits.setMatrixAt(i, M);
    }
    this.bits.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < TRACERS; i++) {
      const t = this.tracers[i]; if (!t) continue;
      t.life -= dt;
      if (t.life <= 0) { this.tracers[i] = null; this.lines.setMatrixAt(i, ZERO); continue; }
      // The streak travels down the line of fire while it fades.
      const k = 1 - t.life / t.total, a = Math.min(1, k * 0.9), seg = Math.max(0.5, t.len * (1 - a) * 0.8), mid = t.len * a + seg / 2;
      M.compose(P.copy(t.from).addScaledVector(t.dir, Math.min(mid, t.len - seg / 2)), Q.setFromUnitVectors(Z, t.dir), S.set(0.018, 0.018, Math.min(seg, t.len)));
      this.lines.setMatrixAt(i, M); this.lines.setColorAt(i, new THREE.Color(t.color).multiplyScalar(1.7 * (1 - k * 0.7)));
    }
    this.lines.instanceMatrix.needsUpdate = true; if (this.lines.instanceColor) this.lines.instanceColor.needsUpdate = true;
    for (const p of this.puffs) {
      if (p.life <= 0) continue;
      p.life -= dt; if (p.life <= 0) { p.s.visible = false; continue; }
      const k = 1 - p.life / p.total; p.s.scale.setScalar(p.from + (p.to - p.from) * Math.sqrt(k)); p.s.material.opacity = (1 - k) * p.alpha; p.s.position.y += p.rise * dt;
    }
    if (this.lightT > 0) { this.lightT -= dt; this.light.intensity = Math.max(0, this.lightI * this.lightT / (this.light.userData.total as number)); }
  }
}
