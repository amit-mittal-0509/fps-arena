import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { Settings } from '../settings.ts';
import { WEAPON_ORDER, WEAPONS, type WeaponId } from '../sim/config.ts';
import { CELL, CONTAINER_H, CRATE_H, WALL_H } from '../sim/level.ts';
import { wrapAngle } from '../sim/math.ts';
import type { GameEvent, World } from '../sim/world.ts';
import { Effects } from './effects.ts';
import { buildBot, buildPickup, buildViewModel, fragMesh, pickupColor, type BotModel, type ViewModel } from './models.ts';
import { containerTexture, crateTexture, flashTexture, floorTexture, skyTexture, wallTexture } from './textures.ts';

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
interface BotView { model: BotModel; phase: number; laser: THREE.Mesh; bar: THREE.Group; fill: THREE.Mesh; shown: number }

export class GameRenderer {
  readonly gl: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene(); private readonly camera = new THREE.PerspectiveCamera(70, 1, 0.05, 220);
  private readonly viewScene = new THREE.Scene(); private readonly viewCam = new THREE.PerspectiveCamera(58, 1, 0.01, 10);
  private composer: EffectComposer | null = null; private bloom: UnrealBloomPass | null = null;
  /** Resolution multiplier steered by measured frame time, so slower GPUs lose sharpness instead of smoothness. */
  resolution = 1; private slowT = 0; private fastT = 0; private avg = 16;
  private readonly fx = new Effects(); private arena = new THREE.Group(); private readonly actors = new THREE.Group();
  private readonly moon = new THREE.DirectionalLight(0xbdd4ff, 2.1); private readonly hemi = new THREE.HemisphereLight(0x9fb4c8, 0x4a453e, 2.1);
  private readonly bots = new Map<number, BotView>(); private readonly pickups = new Map<number, THREE.Group>(); private readonly frags = new Map<number, THREE.Mesh>();
  private readonly guns: Record<WeaponId, ViewModel>; private readonly holder = new THREE.Group();
  private readonly muzzle: THREE.Sprite; private readonly gunLight = new THREE.PointLight(0xffc070, 0, 3, 1.5); private muzzleT = 0;
  private readonly laserGeo = new THREE.BoxGeometry(1, 0.006, 0.006).translate(0.5, 0, 0); private readonly laserMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff3030).multiplyScalar(2), transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false });
  private readonly barGeo = new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0); private readonly barBack = new THREE.MeshBasicMaterial({ color: 0x0c0f10, transparent: true, opacity: 0.75, fog: false }); private readonly barFill = new THREE.MeshBasicMaterial({ color: 0xff5357, fog: false });
  private kick = 0; private slide = 0; private shake = 0; private bob = 0; private swayX = 0; private swayY = 0; private lastYaw = 0; private lastPitch = 0; private landDip = 0; private deathT = 0; private drawn = 0; private time = 0; private drop = 0;
  private settings: Settings;
  private readonly tmp = new THREE.Vector3();

  constructor(private readonly canvas: HTMLCanvasElement, settings: Settings) {
    this.settings = settings;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.gl.toneMapping = THREE.ACESFilmicToneMapping; this.gl.toneMappingExposure = 1.15; this.gl.shadowMap.type = THREE.PCFShadowMap; this.gl.autoClear = false;
    this.moon.castShadow = true; this.moon.shadow.bias = -0.0006; this.moon.shadow.normalBias = 0.03;
    this.scene.add(this.hemi, this.moon, this.moon.target, this.actors, this.fx.group);
    this.guns = Object.fromEntries(WEAPON_ORDER.map(id => [id, buildViewModel(id)])) as Record<WeaponId, ViewModel>;
    for (const g of Object.values(this.guns)) this.holder.add(g.root);
    this.muzzle = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: new THREE.Color(1.6, 1.4, 1) })); this.muzzle.visible = false;
    const key = new THREE.DirectionalLight(0xdfeaff, 2.4); key.position.set(-1, 2, 1.2);
    this.viewScene.add(this.holder, this.muzzle, this.gunLight, key, new THREE.HemisphereLight(0xaebccc, 0x3c3a34, 1.7));
    this.apply(settings);
  }

  apply(s: Settings): void {
    this.settings = s;
    const size = s.quality === 'high' ? 2048 : 1024;
    if (this.moon.shadow.mapSize.x !== size) { this.moon.shadow.mapSize.set(size, size); this.moon.shadow.map?.dispose(); this.moon.shadow.map = null; }
    const shadows = s.quality !== 'low';
    if (this.gl.shadowMap.enabled !== shadows) { this.gl.shadowMap.enabled = shadows; this.scene.traverse(o => { if (o instanceof THREE.Mesh) for (const m of [o.material].flat() as THREE.Material[]) m.needsUpdate = true; }); }
    this.composer?.dispose(); this.composer = null; this.bloom?.dispose(); this.bloom = null;
    if (s.quality !== 'low') {
      const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: s.quality === 'high' ? 4 : 0 });
      this.composer = new EffectComposer(this.gl, target);
      const gun = new RenderPass(this.viewScene, this.viewCam); gun.clear = false; gun.clearDepth = true;
      this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.3, 0.35, 0.95);
      this.composer.addPass(new RenderPass(this.scene, this.camera)); this.composer.addPass(gun); this.composer.addPass(this.bloom); this.composer.addPass(new OutputPass());
      if (s.quality === 'medium') this.composer.addPass(new FXAAPass());
    }
    this.resize();
  }

  /** Lower the resolution after sustained slow frames; raise it again only after a long smooth spell. */
  private adapt(dt: number): void {
    if (dt <= 0 || dt > 0.09) return;
    this.avg += (dt * 1000 - this.avg) * 0.08;
    this.slowT = this.avg > 21 ? this.slowT + dt : 0; this.fastT = this.avg < 17.5 ? this.fastT + dt : 0;
    if (this.slowT > 0.6 && this.resolution > 0.6) { this.resolution = Math.max(0.6, this.resolution - 0.1); this.slowT = 0; this.resize(); }
    else if (this.fastT > 12 && this.resolution < 1) { this.resolution = Math.min(1, this.resolution + 0.1); this.fastT = 0; this.resize(); }
  }

  resize(): void {
    const q = this.settings.quality, ratio = window.devicePixelRatio || 1;
    const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight);
    // Phones have few CSS pixels but dense screens, so they get up to about 900,000 real pixels before the usual caps apply.
    const dense = Math.min(ratio, Math.sqrt(900_000 / (w * h)));
    this.gl.setPixelRatio((q === 'low' ? Math.max(Math.min(1, ratio), dense) * 0.85 : Math.max(Math.min(ratio, q === 'high' ? 1.75 : 1.25), dense)) * this.resolution);
    this.gl.setSize(w, h, false); this.composer?.setPixelRatio(this.gl.getPixelRatio()); this.composer?.setSize(w, h);
    // Glow is blurry anyway, so half size looks the same and costs a quarter.
    if (this.bloom && q === 'medium') this.bloom.setSize(Math.ceil(w * this.gl.getPixelRatio() / 2), Math.ceil(h * this.gl.getPixelRatio() / 2));
    this.camera.aspect = this.viewCam.aspect = w / h; this.viewCam.updateProjectionMatrix();
  }

  load(world: World): void {
    const { level } = world, { def } = level, W = level.w * CELL, H = level.h * CELL;
    this.scene.remove(this.arena);
    this.arena.traverse(o => { if (o instanceof THREE.InstancedMesh) o.dispose(); if (o instanceof THREE.Mesh) { o.geometry.dispose(); for (const m of [o.material].flat() as THREE.Material[]) m.dispose(); } });
    this.arena = new THREE.Group();
    this.scene.fog = new THREE.FogExp2(def.fog, 0.012);
    const sky = new THREE.Mesh(new THREE.SphereGeometry(180, 32, 16), new THREE.MeshBasicMaterial({ map: skyTexture(def.fog), side: THREE.BackSide, fog: false, depthWrite: false })); sky.position.set(W / 2, 0, H / 2); this.arena.add(sky);
    const ft = floorTexture(); ft.repeat.set(W / 4, H / 4);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, H).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: ft })); floor.position.set(W / 2, 0, H / 2); floor.receiveShadow = true; this.arena.add(floor);
    const accent = new THREE.Color(def.accent);
    for (const [height, map, base, bump] of [[WALL_H, wallTexture(), 0xb5bfc2, 0], [CONTAINER_H, containerTexture(), 0xffffff, 1], [CRATE_H, crateTexture(), 0xffffff, 2]] as const) {
      const cells: number[] = []; level.heights.forEach((h, i) => { if (Math.abs(h - height) < 1e-4) cells.push(i); });
      if (!cells.length) continue;
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(CELL, height, CELL).translate(0, height / 2, 0), new THREE.MeshLambertMaterial({ map, bumpMap: map, bumpScale: 1.2 }), cells.length);
      const paints = [accent.clone().multiplyScalar(0.55), new THREE.Color(0x4f6b73), new THREE.Color(0x8a4334), new THREE.Color(0x56604f)];
      cells.forEach((c, n) => {
        const p = level.center(c), cx = c % level.w, cz = Math.floor(c / level.w);
        mesh.setMatrixAt(n, new THREE.Matrix4().makeTranslation(p.x, 0, p.z));
        mesh.setColorAt(n, bump === 1 ? paints[(Math.floor(cx / 5) + Math.floor(cz / 3) * 2) % paints.length] as THREE.Color : new THREE.Color(base).multiplyScalar(0.88 + ((cx * 7 + cz * 13) % 5) * 0.03));
      });
      mesh.castShadow = mesh.receiveShadow = true; this.arena.add(mesh);
    }
    const neon = new THREE.MeshBasicMaterial({ color: accent.clone().multiplyScalar(1.25) }), e = CELL + 0.03;
    for (const [w, d, x, z] of [[W - 2 * CELL, 0.05, W / 2, e], [W - 2 * CELL, 0.05, W / 2, H - e], [0.05, H - 2 * CELL, e, H / 2], [0.05, H - 2 * CELL, W - e, H / 2]] as const) { const s = new THREE.Mesh(new THREE.BoxGeometry(w, 0.07, d), neon); s.position.set(x, 3.3, z); this.arena.add(s); }
    // Coloured lights mark the supply points, which also makes them easy to find.
    for (const k of level.pickups.slice(0, 6)) { const l = new THREE.PointLight(pickupColor(k.kind), 26, 11, 1.8); l.position.set(k.pos.x, 2.2, k.pos.z); this.arena.add(l); }
    this.scene.add(this.arena);
    this.moon.position.set(W / 2 - 22, 38, H / 2 - 16); this.moon.target.position.set(W / 2, 0, H / 2);
    const r = Math.hypot(W, H) / 2, sc = this.moon.shadow.camera; sc.left = sc.bottom = -r; sc.right = sc.top = r; sc.near = 5; sc.far = 95; sc.updateProjectionMatrix();
    for (const b of this.bots.values()) { this.actors.remove(b.model.root, b.laser, b.bar); b.model.dispose(); }
    for (const g of this.pickups.values()) this.actors.remove(g); for (const g of this.frags.values()) { this.actors.remove(g); g.geometry.dispose(); }
    this.bots.clear(); this.pickups.clear(); this.frags.clear(); this.fx.reset();
    this.shake = this.deathT = this.kick = this.muzzleT = 0; this.muzzle.visible = false; this.lastYaw = world.player.yaw; this.lastPitch = world.player.pitch;
  }

  /** Vertical field of view for a horizontal setting defined at 16:9. */
  /** The setting is horizontal at 16:9. A phone held upright gets a taller view, so its width still shows enough of the arena. */
  private fov(zoom: number): number { return 2 * Math.atan(Math.max(Math.tan(this.settings.fov * Math.PI / 360) * 9 / 16, 0.42 / this.camera.aspect) * zoom) * 180 / Math.PI; }

  events(world: World, list: readonly GameEvent[]): void {
    const p = world.player;
    for (const e of list) switch (e.type) {
      case 'shot': {
        const heavy = e.weapon === 'shotgun' || e.weapon === 'marksman'; this.kick = Math.min(1.6, this.kick + (heavy ? 1.3 : e.weapon === 'pistol' ? 0.7 : 0.42)); this.slide = 1; this.muzzleT = 0.045; this.muzzle.material.rotation = Math.random() * 6; this.addShake(heavy ? 0.16 : 0.05);
        this.fx.flash({ x: p.x + Math.cos(p.yaw), y: world.eye.y, z: p.z + Math.sin(p.yaw) }, 0xffc070, heavy ? 34 : 18, 0.06); break;
      }
      case 'tracer': {
        const from = new THREE.Vector3(e.from.x, e.from.y, e.from.z); this.fx.tracer(from, e.to, e.mine); break;
      }
      case 'impact': this.fx.hole(e.pos, e.normal); this.fx.burst(e.pos, 4, 0xffcf80, 4.5, 0.025, 0.3, e.normal, 1.8); this.fx.burst(e.pos, 3, 0x7d8486, 2, 0.045, 0.5, e.normal); break;
      case 'blood': this.fx.burst(e.pos, 7, 0xffd060, 4, 0.03, 0.35, undefined, 1.8); break;
      case 'botShot': this.fx.puff(e.pos, 'flash', 0xffd9a0, 0.45, 0.7, 0.05, 1.6); this.fx.flash(e.pos, 0xffa060, 14, 0.06); break;
      case 'kill': this.fx.burst(e.pos, 22, 0xffb050, 6, 0.045, 0.7, undefined, 1.8); this.fx.burst(e.pos, 12, 0x2c3234, 4, 0.09, 1.2); break;
      case 'explosion': this.fx.explosion(e.pos); this.addShake(Math.max(0, 1 - Math.hypot(e.pos.x - p.x, e.pos.z - p.z) / 22)); break;
      case 'hurt': this.addShake(Math.min(0.5, e.amount / 40)); break;
      case 'land': this.landDip = Math.min(0.16, e.speed * 0.02); break;
      case 'switch': this.drop = 1; break;
    }
  }
  private addShake(v: number): void { if (!this.settings.reduceMotion) this.shake = Math.min(1, this.shake + v); }

  get verticalFov(): number { return this.camera.fov * Math.PI / 180; }

  /** Slow orbit used behind the menus. */
  menu(world: World, dt: number): void {
    this.time += dt;
    const { level } = world, cx = level.w * CELL / 2, cz = level.h * CELL / 2, a = this.settings.reduceMotion ? 0.7 : this.time * 0.05;
    this.camera.fov = 50; this.camera.updateProjectionMatrix(); this.camera.rotation.set(0, 0, 0);
    this.camera.position.set(cx + Math.cos(a) * cx * 0.95, 13, cz + Math.sin(a) * cz * 0.95); this.camera.lookAt(cx, 0, cz);
    this.syncPickups(world, dt); this.fx.update(dt); this.holder.visible = false; this.muzzle.visible = false; this.draw();
  }

  frame(world: World, alpha: number, dt: number): void {
    this.time += dt; this.adapt(dt);
    const p = world.player, moving = Math.hypot(p.vx, p.vz) * (p.grounded ? 1 : 0), calm = this.settings.reduceMotion ? 0.25 : 1;
    this.bob += moving * dt * 1.55; this.landDip *= Math.exp(-dt * 9); this.shake = Math.max(0, this.shake - dt * 1.9);
    const dead = world.status === 'lost'; this.deathT = dead ? Math.min(1, this.deathT + dt * 1.6) : 0;
    const x = lerp(p.prev.x, p.x, alpha), y = lerp(p.prev.y, p.y, alpha), z = lerp(p.prev.z, p.z, alpha), s2 = this.shake * this.shake;
    const eye = lerp(world.eyeHeight - this.landDip + Math.sin(this.bob * 2) * 0.018 * Math.min(1, moving / 5) * calm * (1 - p.ads), 0.35, this.deathT);
    this.camera.position.set(x, y + eye, z);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(p.pitch + p.recoilP + Math.sin(this.time * 61) * 0.028 * s2, -(p.yaw + p.recoilY) - Math.PI / 2 + Math.sin(this.time * 53) * 0.028 * s2, this.deathT * 0.9 + Math.sin(this.time * 47) * 0.02 * s2);
    const zoom = lerp(1, world.def.adsFov, p.ads * p.ads * (3 - 2 * p.ads));
    this.camera.fov = this.fov(zoom * (p.sprinting && !this.settings.reduceMotion ? 1.05 : 1)); this.camera.updateProjectionMatrix();
    this.syncGun(world, dt, moving, calm); this.syncBots(world, alpha, dt); this.syncPickups(world, dt); this.syncFrags(world, alpha); this.fx.update(dt);
    this.draw();
  }

  private syncGun(world: World, dt: number, moving: number, calm: number): void {
    const p = world.player, gun = this.guns[p.weapon], ads = p.ads, scoped = p.weapon === 'marksman' && ads > 0.8;
    for (const id of WEAPON_ORDER) this.guns[id].root.visible = id === p.weapon;
    this.holder.visible = world.status !== 'lost' && !scoped;
    this.kick *= Math.exp(-dt * 13); this.slide *= Math.exp(-dt * 22); this.drop = p.equipT > 0 ? Math.min(1, p.equipT / WEAPONS[p.weapon].equip) : 0;
    const k = 1 - Math.exp(-dt * 12);
    this.swayX += (Math.max(-0.05, Math.min(0.05, wrapAngle(p.yaw - this.lastYaw) * 0.6)) - this.swayX) * k; this.swayY += (Math.max(-0.05, Math.min(0.05, (p.pitch - this.lastPitch) * 0.6)) - this.swayY) * k;
    this.lastYaw = p.yaw; this.lastPitch = p.pitch;
    const amt = Math.min(1, moving / 5) * calm * (1 - ads * 0.92), reload = p.reloadT > 0 ? Math.sin(Math.min(1, (1 - p.reloadT / WEAPONS[p.weapon].reload) * 1.0) * Math.PI) : 0, run = p.sprinting ? 1 : 0;
    const bx = Math.sin(this.bob) * 0.014 * amt, by = -Math.abs(Math.cos(this.bob)) * 0.014 * amt + Math.sin(this.time * 1.6) * 0.002 * (1 - ads);
    this.holder.position.set(lerp(0.2, 0, ads) + bx - this.swayX * (1 - ads * 0.8), lerp(-0.22, -gun.sight, ads) + by - this.swayY * (1 - ads * 0.8) - this.drop * 0.35 - reload * 0.09 - run * 0.03 - this.kick * 0.006, lerp(-0.56, -0.5, ads) + this.kick * 0.055);
    this.holder.rotation.set(this.kick * 0.06 * (1 - ads * 0.6) - this.drop * 0.7 - reload * 0.35 - run * 0.12, -this.swayX * 0.8 + run * 0.35 + reload * 0.15, reload * 0.45 + this.swayX * 0.9 + run * 0.1);
    const g = gun.slide as THREE.Object3D & { userData: { z?: number } }; g.userData.z ??= g.position.z; g.position.z = g.userData.z + this.slide * (p.weapon === 'pistol' ? 0.05 : 0.07);
    gun.mag.visible = !(p.reloadT > 0 && reload > 0.6);
    this.muzzleT -= dt; const lit = this.muzzleT > 0 && this.holder.visible;
    this.muzzle.visible = lit; this.gunLight.intensity = lit ? 3 : 0;
    if (lit) { this.holder.updateMatrixWorld(); this.muzzle.position.copy(this.tmp.copy(gun.muzzle).applyMatrix4(this.holder.matrixWorld)); this.muzzle.scale.setScalar((p.weapon === 'shotgun' ? 0.42 : 0.26) * (1 - ads * 0.45)); this.gunLight.position.copy(this.muzzle.position); }
  }

  private syncBots(world: World, alpha: number, dt: number): void {
    const live = new Set<number>();
    for (const b of world.bots) {
      live.add(b.id);
      let v = this.bots.get(b.id);
      if (!v) {
        const model = buildBot(b.kind), laser = new THREE.Mesh(this.laserGeo, this.laserMat), bar = new THREE.Group(), back = new THREE.Mesh(this.barGeo, this.barBack), fill = new THREE.Mesh(this.barGeo, this.barFill);
        back.scale.set(0.84, 0.09, 1); back.position.x = -0.42; fill.scale.set(0.8, 0.05, 1); fill.position.set(-0.4, 0, 0.005); bar.add(back, fill);
        v = { model, phase: b.id, laser, bar, fill, shown: 0 }; this.bots.set(b.id, v); this.actors.add(model.root, laser, bar);
      }
      const { model } = v, x = lerp(b.prev.x, b.x, alpha), z = lerp(b.prev.z, b.z, alpha), speed = b.dead ? 0 : Math.hypot(b.vx, b.vz), yaw = b.prevYaw + wrapAngle(b.yaw - b.prevYaw) * alpha;
      const fwd = b.vx * Math.cos(yaw) + b.vz * Math.sin(yaw); v.phase += (fwd < -0.3 ? -1 : 1) * speed * dt * 2.7 / b.def.scale;
      const swing = Math.sin(v.phase) * Math.min(0.75, speed * 0.17), sink = Math.max(0, b.deadT - 4) * 0.4;
      model.root.position.set(x, -sink, z); model.root.rotation.y = -yaw;
      model.legs[0].rotation.z = swing; model.legs[1].rotation.z = -swing; model.body.position.y = Math.abs(Math.cos(v.phase)) * 0.03 * Math.min(1, speed / 3);
      const fall = b.dead ? Math.min(1, b.deadT / 0.45) : 0; model.body.rotation.z = fall * fall * 1.5 - speed * 0.02; if (b.dead) model.body.position.y = 0.14 * fall;
      model.arms.rotation.z = b.pitch - (b.reloadT > 0 ? 0.5 : 0); model.paint.emissiveIntensity = b.flash > 0 ? 0.7 : 0; model.visor.color.set(b.dead ? 0x101314 : b.state === 'patrol' ? 0xdfff65 : b.seen >= 1 ? 0xff5040 : 0xffb040).multiplyScalar(b.dead ? 1 : 1.8);
      v.laser.visible = b.telegraph > 0 && !b.dead;
      if (v.laser.visible) { const m = b.muzzle, dx = b.aim.x - m.x, dy = b.aim.y - m.y, dz = b.aim.z - m.z, len = Math.hypot(dx, dy, dz); v.laser.position.set(m.x, m.y, m.z); v.laser.quaternion.setFromUnitVectors(this.tmp.set(1, 0, 0), new THREE.Vector3(dx / len, dy / len, dz / len)); v.laser.scale.set(len, 1, 1); }
      v.shown = b.flash > 0 ? 2.5 : v.shown - dt; v.bar.visible = v.shown > 0 && !b.dead;
      if (v.bar.visible) { v.bar.position.set(x, b.height + 0.32, z); v.bar.quaternion.copy(this.camera.quaternion); v.fill.scale.x = Math.max(0.001, 0.8 * b.hp / b.maxHp); }
    }
    for (const [id, v] of this.bots) if (!live.has(id)) { this.actors.remove(v.model.root, v.laser, v.bar); v.model.dispose(); this.bots.delete(id); }
  }

  private syncPickups(world: World, dt: number): void {
    const live = new Set<number>();
    for (const k of world.pickups) {
      live.add(k.id);
      let g = this.pickups.get(k.id);
      if (!g) { g = buildPickup(k.kind, !k.fixed); this.pickups.set(k.id, g); this.actors.add(g); }
      g.visible = k.wait <= 0 && (k.life > 5 || Math.floor(k.life * 5) % 2 === 0); g.rotation.y += dt * 1.3; g.position.set(k.x, 0.55 + Math.sin(this.time * 2 + k.id) * 0.07, k.z);
    }
    for (const [id, g] of this.pickups) if (!live.has(id)) { this.actors.remove(g); this.pickups.delete(id); }
  }
  private syncFrags(world: World, alpha: number): void {
    const live = new Set<number>();
    for (const g of world.grenades) {
      live.add(g.id);
      let m = this.frags.get(g.id); if (!m) { m = fragMesh(); this.frags.set(g.id, m); this.actors.add(m); }
      m.position.set(lerp(g.prev.x, g.x, alpha), lerp(g.prev.y, g.y, alpha) + 0.03, lerp(g.prev.z, g.z, alpha)); m.rotation.x += 0.15;
    }
    for (const [id, m] of this.frags) if (!live.has(id)) { this.actors.remove(m); m.geometry.dispose(); this.frags.delete(id); }
  }

  private draw(): void {
    this.gl.shadowMap.autoUpdate = this.settings.quality === 'high';
    if (this.settings.quality === 'medium' && this.drawn++ % 2 === 0) this.gl.shadowMap.needsUpdate = true;
    if (this.composer) { this.composer.render(); return; }
    this.gl.clear(); this.gl.render(this.scene, this.camera); this.gl.clearDepth(); this.gl.render(this.viewScene, this.viewCam);
  }
}
