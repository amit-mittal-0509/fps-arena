import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BOTS, type BotKind, type WeaponId } from '../sim/config.ts';
import type { PickupKind } from '../sim/level.ts';

const unit = new THREE.BoxGeometry(1, 1, 1);
const tube = new THREE.CylinderGeometry(1, 1, 1, 14).rotateX(Math.PI / 2);
const mats = new Map<string, THREE.MeshStandardMaterial>();
const mat = (color: number, metal = 0.35, rough = 0.6): THREE.MeshStandardMaterial => {
  const k = `${color}/${metal}/${rough}`;
  let m = mats.get(k);
  if (!m) mats.set(k, m = new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: rough }));
  return m;
};
type V = [number, number, number];
function box(parent: THREE.Object3D, m: THREE.Material, size: V, at: V, rot: V = [0, 0, 0]): THREE.Mesh {
  const o = new THREE.Mesh(unit, m); o.scale.set(...size); o.position.set(...at); o.rotation.set(...rot); o.castShadow = true; parent.add(o); return o;
}
function pipe(parent: THREE.Object3D, m: THREE.Material, r: number, len: number, at: V): THREE.Mesh {
  const o = new THREE.Mesh(tube, m); o.scale.set(r, r, len); o.position.set(...at); o.castShadow = true; parent.add(o); return o;
}

/** Merge the meshes directly inside each group by material, so a model costs a handful of draw calls instead of dozens. */
function bake(root: THREE.Object3D): void {
  const groups: THREE.Object3D[] = [];
  root.traverse(o => { if (!(o instanceof THREE.Mesh)) groups.push(o); });
  for (const g of groups) {
    const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
    for (const m of g.children.filter(c => c instanceof THREE.Mesh)) { m.updateMatrix(); const k = m.material as THREE.Material; byMat.set(k, [...(byMat.get(k) ?? []), m.geometry.clone().applyMatrix4(m.matrix)]); g.remove(m); }
    for (const [material, parts] of byMat) { const o = new THREE.Mesh(mergeGeometries(parts), material); o.castShadow = true; g.add(o); }
  }
}

export interface BotModel { root: THREE.Group; body: THREE.Group; legs: [THREE.Group, THREE.Group]; arms: THREE.Group; paint: THREE.MeshStandardMaterial; visor: THREE.MeshBasicMaterial; dispose(): void }

const templates = new Map<BotKind, BotModel>();
/** A bot sharing baked geometry with others of its kind, but with its own paint and visor so it can flash. */
export function buildBot(kind: BotKind): BotModel {
  let t = templates.get(kind);
  if (!t) { t = sculpt(kind); bake(t.root); templates.set(kind, t); }
  const from = t, root = from.root.clone(), paint = from.paint.clone(), visor = from.visor.clone(), find = (n: string) => root.getObjectByName(n) as THREE.Group;
  root.traverse(o => { if (o instanceof THREE.Mesh) { if (o.material === from.paint) o.material = paint; else if (o.material === from.visor) o.material = visor; } });
  return { root, body: find('body'), legs: [find('leg-1'), find('leg1')], arms: find('arms'), paint, visor, dispose() { paint.dispose(); visor.dispose(); } };
}

/** Humanoid facing +x, 1.8 m tall before scaling. */
function sculpt(kind: BotKind): BotModel {
  const def = BOTS[kind], heavy = kind === 'bastion', slim = kind === 'jackal' || kind === 'kestrel';
  const paint = new THREE.MeshStandardMaterial({ color: def.color, metalness: 0.3, roughness: 0.5, emissive: 0xffffff, emissiveIntensity: 0 });
  const visor = new THREE.MeshBasicMaterial({ color: new THREE.Color(kind === 'kestrel' ? 0x7fe0ff : 0xdfff65).multiplyScalar(1.8) });
  const dark = mat(0x23292b), mid = mat(0x4a5152), root = new THREE.Group(), body = new THREE.Group();
  const w = heavy ? 0.62 : slim ? 0.42 : 0.48;
  root.add(body); body.name = 'body';
  const leg = (side: number): THREE.Group => {
    const g = new THREE.Group(); g.name = `leg${side}`; g.position.set(0, 0.88, side * 0.13);
    box(g, dark, [0.19, 0.42, 0.17], [0, -0.2, 0]); box(g, paint, [0.08, 0.2, 0.18], [0.09, -0.18, 0]);
    box(g, mid, [0.16, 0.42, 0.14], [0, -0.6, 0]); box(g, dark, [0.2, 0.09, 0.19], [0.1, -0.43, 0]); box(g, dark, [0.3, 0.1, 0.17], [0.05, -0.83, 0]);
    body.add(g); return g;
  };
  const legs: [THREE.Group, THREE.Group] = [leg(-1), leg(1)];
  box(body, dark, [0.25, 0.16, w * 0.8], [0, 0.93, 0]);
  box(body, dark, [0.26, 0.45, w * 0.86], [0, 1.2, 0]);
  box(body, paint, [0.13, 0.34, w * 0.84], [0.12, 1.25, 0], [0, 0, -0.08]);
  box(body, mid, [0.05, 0.12, w * 0.4], [0.185, 1.12, 0]);
  box(body, mid, [0.14, 0.36, w * 0.6], [-0.18, 1.24, 0]);
  for (const s of [-1, 1]) box(body, paint, [0.25, 0.13, heavy ? 0.22 : 0.15], [0, 1.42, s * (w / 2 + 0.03)], [s * 0.2, 0, 0]);
  box(body, dark, [0.13, 0.1, 0.13], [0, 1.47, 0]);
  box(body, paint, [0.29, 0.25, 0.25], [0, 1.64, 0]); box(body, dark, [0.05, 0.15, 0.2], [0.135, 1.62, 0]);
  box(body, visor, [0.025, 0.035, 0.17], [0.166, 1.645, 0]);
  if (kind === 'jackal') for (const s of [-1, 1]) box(body, paint, [0.2, 0.12, 0.03], [-0.06, 1.8, s * 0.09], [0, 0, 0.5]);
  if (kind === 'kestrel') box(body, mid, [0.02, 0.34, 0.02], [-0.08, 1.9, 0.1]);
  if (heavy) { box(body, mid, [0.3, 0.52, 0.5], [-0.32, 1.25, 0]); box(body, paint, [0.1, 0.12, 0.27], [0.1, 1.78, 0]); }
  const arms = new THREE.Group(); arms.name = 'arms'; arms.position.set(0, 1.36, 0); body.add(arms);
  box(arms, dark, [0.14, 0.3, 0.12], [0.03, -0.12, w / 2 + 0.05], [0, 0, 0.35]); box(arms, mid, [0.3, 0.11, 0.11], [0.2, -0.22, w / 2 - 0.03], [0, 0.35, 0]);
  box(arms, dark, [0.14, 0.3, 0.12], [0.05, -0.12, -w / 2 - 0.05], [0, 0, 0.5]); box(arms, mid, [0.36, 0.11, 0.11], [0.26, -0.2, -w / 2 + 0.1], [0, -0.6, 0]);
  const len = kind === 'kestrel' ? 0.95 : kind === 'jackal' ? 0.5 : heavy ? 0.85 : 0.68, thick = heavy ? 0.13 : 0.08, z = w / 2 - 0.09;
  box(arms, dark, [len * 0.6, thick * 1.5, thick], [0.36, -0.13, z]); box(arms, mid, [len * 0.6, 0.035, 0.035], [0.36 + len * 0.5, -0.12, z]); box(arms, dark, [0.07, 0.16, 0.05], [0.34, -0.25, z], [0, 0, 0.2]);
  root.scale.setScalar(def.scale);
  return { root, body, legs, arms, paint, visor, dispose() { paint.dispose(); visor.dispose(); } };
}

export interface ViewModel { root: THREE.Group; muzzle: THREE.Vector3; sight: number; slide: THREE.Object3D; mag: THREE.Object3D }
/** First-person weapons, pointing toward -z with the origin at the grip. */
export function buildViewModel(id: WeaponId): ViewModel {
  const root = new THREE.Group(), gun = mat(0x2b3133, 0.7, 0.42), poly = mat(0x3d4538, 0.15, 0.75), steel = mat(0x747d7f, 0.85, 0.3), glove = mat(0x1b1f21, 0.05, 0.9), sleeve = mat(0x4b5540, 0.05, 0.9);
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xdbff46).multiplyScalar(1.6) });
  let muzzle: V = [0, 0.05, -0.4], sight = 0.1, slide: THREE.Object3D, mag: THREE.Object3D;
  const hands = (front: V | null) => {
    box(root, glove, [0.075, 0.1, 0.1], [0, -0.055, 0.03], [0.2, 0, 0]); box(root, sleeve, [0.075, 0.08, 0.3], [0.03, -0.12, 0.2], [0.35, 0.15, 0]);
    if (front) { box(root, glove, [0.09, 0.07, 0.11], front); box(root, sleeve, [0.07, 0.07, 0.4], [front[0] - 0.12, front[1] - 0.11, front[2] + 0.17], [0.42, -0.55, 0]); }
  };
  if (id === 'pistol') {
    slide = box(root, steel, [0.042, 0.045, 0.25], [0, 0.055, -0.1]); box(root, gun, [0.038, 0.03, 0.22], [0, 0.02, -0.09]); box(root, poly, [0.04, 0.13, 0.06], [0, -0.05, 0.01], [0.2, 0, 0]);
    mag = box(root, gun, [0.032, 0.03, 0.05], [0, -0.12, 0.025], [0.2, 0, 0]); box(root, glow, [0.007, 0.012, 0.006], [0, 0.085, -0.215]);
    for (const s of [-1, 1]) box(root, gun, [0.01, 0.014, 0.01], [s * 0.012, 0.085, 0.01]);
    muzzle = [0, 0.055, -0.25]; sight = 0.09; hands([-0.03, -0.06, 0.02]);
  } else if (id === 'carbine') {
    box(root, gun, [0.055, 0.085, 0.32], [0, 0.03, -0.1]); box(root, poly, [0.06, 0.07, 0.25], [0, 0.035, -0.37]); pipe(root, steel, 0.012, 0.22, [0, 0.045, -0.58]); pipe(root, gun, 0.02, 0.07, [0, 0.045, -0.68]);
    box(root, poly, [0.045, 0.1, 0.2], [0, 0.01, 0.16]); box(root, poly, [0.042, 0.12, 0.05], [0, -0.06, 0.03], [0.3, 0, 0]); mag = box(root, gun, [0.035, 0.17, 0.07], [0, -0.09, -0.13], [-0.18, 0, 0]);
    slide = box(root, steel, [0.012, 0.02, 0.06], [0.034, 0.055, -0.06]);
    box(root, gun, [0.05, 0.012, 0.08], [0, 0.085, -0.08]); for (const s of [-1, 1]) box(root, gun, [0.006, 0.055, 0.045], [s * 0.026, 0.118, -0.08]); box(root, gun, [0.058, 0.006, 0.045], [0, 0.147, -0.08]);
    box(root, glow, [0.004, 0.004, 0.002], [0, 0.118, -0.1]); box(root, glow, [0.002, 0.012, 0.1], [0.031, 0.05, -0.38]);
    muzzle = [0, 0.045, -0.73]; sight = 0.118; hands([0, -0.02, -0.38]);
  } else if (id === 'shotgun') {
    box(root, gun, [0.06, 0.09, 0.28], [0, 0.02, -0.08]); pipe(root, steel, 0.021, 0.5, [0, 0.05, -0.45]); pipe(root, gun, 0.018, 0.44, [0, 0.008, -0.42]);
    slide = box(root, poly, [0.065, 0.06, 0.17], [0, 0.005, -0.4]); mag = box(root, mat(0xc0392b, 0.1, 0.6), [0.025, 0.025, 0.06], [0.036, 0.02, -0.08]); box(root, poly, [0.05, 0.1, 0.24], [0, -0.03, 0.17], [-0.15, 0, 0]);
    box(root, glow, [0.008, 0.012, 0.008], [0, 0.078, -0.68]); muzzle = [0, 0.05, -0.72]; sight = 0.087; hands([0, -0.045, -0.4]);
  } else {
    box(root, poly, [0.06, 0.085, 0.42], [0, 0.015, -0.12]); pipe(root, steel, 0.015, 0.55, [0, 0.04, -0.6]); pipe(root, gun, 0.027, 0.12, [0, 0.04, -0.9]); box(root, poly, [0.05, 0.12, 0.26], [0, -0.02, 0.2]);
    mag = box(root, gun, [0.04, 0.09, 0.09], [0, -0.06, -0.13]); slide = box(root, steel, [0.06, 0.016, 0.016], [0.05, 0.04, -0.02]);
    pipe(root, gun, 0.026, 0.26, [0, 0.115, -0.1]); pipe(root, gun, 0.034, 0.06, [0, 0.115, -0.25]); box(root, gun, [0.02, 0.04, 0.12], [0, 0.075, -0.1]); box(root, glow, [0.002, 0.01, 0.16], [0.031, 0.02, -0.15]);
    muzzle = [0, 0.04, -0.97]; sight = 0.115; hands([0, -0.045, -0.36]);
  }
  root.traverse(o => { o.castShadow = false; });
  return { root, muzzle: new THREE.Vector3(...muzzle), sight, slide, mag };
}

const PICKUP_COLOR: Record<PickupKind, number> = { health: 0x4dff9a, armour: 0x57b8ff, ammo: 0xffc64d };
export const pickupColor = (k: PickupKind): number => PICKUP_COLOR[k];
const glows = new Map<PickupKind, THREE.MeshBasicMaterial>();
export function buildPickup(kind: PickupKind, small: boolean): THREE.Group {
  const g = new THREE.Group(), shell = mat(0x2a3032);
  let glow = glows.get(kind);
  if (!glow) glows.set(kind, glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(PICKUP_COLOR[kind]).multiplyScalar(1.5) }));
  box(g, shell, [0.5, 0.32, 0.36], [0, 0, 0]); box(g, glow, [0.52, 0.03, 0.38], [0, -0.1, 0]);
  if (kind === 'health') for (const z of [-0.185, 0.185]) { box(g, glow, [0.06, 0.18, 0.01], [0, 0.03, z]); box(g, glow, [0.18, 0.06, 0.01], [0, 0.03, z]); }
  else if (kind === 'armour') for (const z of [-0.185, 0.185]) { box(g, glow, [0.17, 0.09, 0.01], [0, 0.07, z]); box(g, glow, [0.09, 0.09, 0.01], [0, 0, z]); }
  else for (const z of [-0.185, 0.185]) for (const x of [-0.08, 0, 0.08]) box(g, glow, [0.04, 0.16, 0.01], [x, 0.04, z]);
  if (small) g.scale.setScalar(0.65);
  return g;
}
export const fragMesh = (): THREE.Mesh => { const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.08, 1), mat(0x3f4a34, 0.4, 0.6)); m.castShadow = true; return m; };
