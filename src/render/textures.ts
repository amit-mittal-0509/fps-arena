import * as THREE from 'three';

type Paint = (g: CanvasRenderingContext2D, w: number, h: number) => void;
const cache = new Map<string, THREE.CanvasTexture>();

function make(key: string, w: number, h: number, paint: Paint, color = true): THREE.CanvasTexture {
  const old = cache.get(key);
  if (old) return old;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  paint(c.getContext('2d') as CanvasRenderingContext2D, w, h);
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  cache.set(key, t);
  return t;
}
function speckle(g: CanvasRenderingContext2D, w: number, h: number, n: number, alpha: number): void {
  for (let i = 0; i < n; i++) {
    g.fillStyle = Math.random() < 0.5 ? `rgba(0,0,0,${Math.random() * alpha})` : `rgba(255,255,255,${Math.random() * alpha * 0.6})`;
    const s = 1 + Math.random() * 3; g.fillRect(Math.random() * w, Math.random() * h, s, s);
  }
}

export const wallTexture = () => make('wall', 256, 512, (g, w, h) => {
  g.fillStyle = '#7d878a'; g.fillRect(0, 0, w, h);
  speckle(g, w, h, 5200, 0.13);
  for (let i = 0; i < 14; i++) { const x = Math.random() * w, l = 40 + Math.random() * 220; const s = g.createLinearGradient(0, 0, 0, l); s.addColorStop(0, 'rgba(20,24,24,.35)'); s.addColorStop(1, 'rgba(20,24,24,0)'); g.fillStyle = s; g.fillRect(x, 0, 2 + Math.random() * 9, l); }
  g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(0, 0, w, 5); g.fillRect(0, 252, w, 4); g.fillRect(0, 0, 3, h); g.fillRect(w - 3, 0, 3, h);
  g.fillStyle = 'rgba(255,255,255,.16)'; g.fillRect(0, 5, w, 2); g.fillRect(0, 256, w, 2);
  g.fillStyle = 'rgba(10,12,12,.7)'; for (const y of [26, 232, 278, 486]) for (const x of [22, w - 22]) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
  const d = g.createLinearGradient(0, h * 0.72, 0, h); d.addColorStop(0, 'rgba(12,14,13,0)'); d.addColorStop(1, 'rgba(12,14,13,.62)'); g.fillStyle = d; g.fillRect(0, 0, w, h);
});
export const containerTexture = () => make('container', 256, 256, (g, w, h) => {
  g.fillStyle = '#b9bec0'; g.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 32) { const r = g.createLinearGradient(x, 0, x + 32, 0); r.addColorStop(0, 'rgba(0,0,0,.42)'); r.addColorStop(0.3, 'rgba(255,255,255,.2)'); r.addColorStop(0.6, 'rgba(255,255,255,.08)'); r.addColorStop(1, 'rgba(0,0,0,.36)'); g.fillStyle = r; g.fillRect(x, 12, 32, h - 24); }
  speckle(g, w, h, 1500, 0.12);
  for (let i = 0; i < 24; i++) { g.fillStyle = `rgba(105,58,30,${Math.random() * 0.4})`; g.fillRect(Math.random() * w, Math.random() < 0.6 ? h - 12 - Math.random() * 45 : Math.random() * h, 3 + Math.random() * 14, 2 + Math.random() * 16); }
  g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(0, 12, w, 3); g.fillRect(0, h - 15, w, 3);
});
export const crateTexture = () => make('crate', 256, 256, (g, w, h) => {
  g.fillStyle = '#6d7468'; g.fillRect(0, 0, w, h); speckle(g, w, h, 2200, 0.14);
  g.strokeStyle = 'rgba(0,0,0,.4)'; g.lineWidth = 3; g.strokeRect(34, 34, w - 68, h - 68);
  g.lineWidth = 16; g.strokeStyle = '#4c5249'; g.beginPath(); g.moveTo(34, 34); g.lineTo(w - 34, h - 34); g.moveTo(w - 34, 34); g.lineTo(34, h - 34); g.stroke();
  g.lineWidth = 30; g.strokeStyle = '#565d53'; g.strokeRect(12, 12, w - 24, h - 24);
  g.fillStyle = '#d6b23c'; g.fillRect(20, h - 24, 60, 10); g.fillStyle = '#15181a'; for (let i = 0; i < 4; i++) g.fillRect(26 + i * 15, h - 24, 7, 10);
  g.fillStyle = 'rgba(15,17,16,.8)'; for (const x of [13, w - 13]) for (const y of [13, h - 13]) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
});
export const floorTexture = () => make('floor', 512, 512, (g, w, h) => {
  g.fillStyle = '#5b6467'; g.fillRect(0, 0, w, h); speckle(g, w, h, 14000, 0.12);
  for (let i = 0; i < 16; i++) { const x = Math.random() * w, y = Math.random() * h, r = 20 + Math.random() * 80, s = g.createRadialGradient(x, y, 0, x, y, r); s.addColorStop(0, `rgba(14,17,18,${0.1 + Math.random() * 0.2})`); s.addColorStop(1, 'rgba(14,17,18,0)'); g.fillStyle = s; g.fillRect(0, 0, w, h); }
  g.strokeStyle = 'rgba(8,10,11,.65)'; g.lineWidth = 5; g.strokeRect(0, 0, w / 2, h / 2); g.strokeRect(w / 2, h / 2, w / 2, h / 2); g.strokeRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,.05)'; g.lineWidth = 2; g.strokeRect(4, 4, w / 2 - 8, h / 2 - 8); g.strokeRect(w / 2 + 4, h / 2 + 4, w / 2 - 8, h / 2 - 8);
});
export const skyTexture = (fog: number) => make(`sky${fog}`, 1024, 512, (g, w, h) => {
  const f = new THREE.Color(fog), s = g.createLinearGradient(0, 0, 0, h);
  s.addColorStop(0, '#05070b'); s.addColorStop(0.32, '#0a1018'); s.addColorStop(0.5, `#${f.clone().multiplyScalar(1.9).getHexString()}`); s.addColorStop(1, `#${f.getHexString()}`);
  g.fillStyle = s; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 420; i++) { g.fillStyle = `rgba(215,228,240,${Math.random() * 0.7})`; const r = Math.random() < 0.1 ? 2 : 1; g.fillRect(Math.random() * w, Math.random() * h * 0.42, r, r); }
});
export const glowTexture = () => make('glow', 64, 64, (g, w, h) => {
  const s = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  s.addColorStop(0, 'rgba(255,255,255,1)'); s.addColorStop(0.25, 'rgba(255,255,255,.55)'); s.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = s; g.fillRect(0, 0, w, h);
});
export const flashTexture = () => make('flash', 128, 128, (g, w) => {
  g.translate(w / 2, w / 2);
  const s = g.createRadialGradient(0, 0, 0, 0, 0, 62); s.addColorStop(0, '#fff'); s.addColorStop(0.3, 'rgba(255,226,150,.9)'); s.addColorStop(1, 'rgba(255,130,40,0)'); g.fillStyle = s;
  g.beginPath(); for (let i = 0; i < 18; i++) { const r = i % 2 ? 14 : 38 + Math.random() * 24, a = i / 18 * Math.PI * 2; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.fill();
});
export const holeTexture = () => make('hole', 32, 32, (g, w) => {
  const s = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); s.addColorStop(0, 'rgba(4,5,5,1)'); s.addColorStop(0.35, 'rgba(8,9,9,.95)'); s.addColorStop(0.5, 'rgba(120,125,120,.35)'); s.addColorStop(1, 'rgba(60,60,60,0)'); g.fillStyle = s; g.fillRect(0, 0, w, w);
});
