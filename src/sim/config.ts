/** Balance tables. Distances in metres, times in seconds, angles in radians. */
export type WeaponId = 'pistol' | 'carbine' | 'shotgun' | 'marksman';
export interface WeaponDef {
  id: WeaponId; name: string; label: string; auto: boolean; damage: number; head: number; pellets: number; interval: number;
  mag: number; reserve: number; reload: number; /** Reloads one round at a time and can be interrupted. */ shells: boolean; equip: number;
  hip: number; ads: number; /** Spread added per shot, up to bloomMax. */ bloom: number; bloomMax: number;
  kick: number; kickYaw: number; adsFov: number; adsTime: number; falloff: [near: number, far: number, min: number]; move: number; noise: number;
}
export const WEAPON_ORDER: WeaponId[] = ['pistol', 'carbine', 'shotgun', 'marksman'];
export const WEAPONS: Record<WeaponId, WeaponDef> = {
  pistol: { id: 'pistol', name: 'AH/09', label: 'SIDEARM', auto: false, damage: 28, head: 2, pellets: 1, interval: 0.16, mag: 12, reserve: 72, reload: 1.15, shells: false, equip: 0.25,
    hip: 0.012, ads: 0.003, bloom: 0.007, bloomMax: 0.035, kick: 0.018, kickYaw: 0.006, adsFov: 0.85, adsTime: 0.13, falloff: [14, 34, 0.6], move: 1, noise: 22 },
  carbine: { id: 'carbine', name: 'VK-4', label: 'CARBINE', auto: true, damage: 22, head: 1.8, pellets: 1, interval: 0.092, mag: 30, reserve: 150, reload: 1.9, shells: false, equip: 0.42,
    hip: 0.02, ads: 0.004, bloom: 0.0035, bloomMax: 0.032, kick: 0.0095, kickYaw: 0.0055, adsFov: 0.72, adsTime: 0.2, falloff: [22, 50, 0.65], move: 0.96, noise: 30 },
  shotgun: { id: 'shotgun', name: 'BREAKER', label: 'SHOTGUN', auto: false, damage: 13, head: 1.35, pellets: 9, interval: 0.78, mag: 6, reserve: 30, reload: 0.48, shells: true, equip: 0.45,
    hip: 0.062, ads: 0.045, bloom: 0, bloomMax: 0, kick: 0.055, kickYaw: 0.012, adsFov: 0.88, adsTime: 0.2, falloff: [7, 20, 0.2], move: 0.95, noise: 32 },
  marksman: { id: 'marksman', name: 'LONGSHOT', label: 'MARKSMAN', auto: false, damage: 85, head: 2.5, pellets: 1, interval: 0.95, mag: 5, reserve: 25, reload: 2.4, shells: false, equip: 0.6,
    hip: 0.075, ads: 0.0004, bloom: 0, bloomMax: 0, kick: 0.05, kickYaw: 0.01, adsFov: 0.3, adsTime: 0.28, falloff: [60, 90, 0.9], move: 0.9, noise: 38 },
};
export const FRAG = { fuse: 2.1, radius: 7, damage: 150, start: 2, max: 4, speed: 15, cooldown: 0.8 };

export type BotKind = 'rook' | 'jackal' | 'kestrel' | 'bastion';
export interface BotDef {
  kind: BotKind; name: string; role: string; hp: number; speed: number; radius: number; scale: number; color: number; score: number; cost: number;
  range: [min: number, max: number]; damage: number; pellets: number; burst: [number, number]; interval: number; pause: [number, number];
  spread: number; turn: number; mag: number; reload: number; /** Aiming laser shown for this long before firing. */ telegraph: number;
  flank: number; /** Health fraction below which it breaks for cover once. */ retreat: number;
}
export const BOTS: Record<BotKind, BotDef> = {
  rook: { kind: 'rook', name: 'ROOK', role: 'ASSAULT', hp: 100, speed: 3.7, radius: 0.42, scale: 1, color: 0xd3413a, score: 100, cost: 2,
    range: [7, 16], damage: 7, pellets: 1, burst: [3, 5], interval: 0.12, pause: [0.7, 1.3], spread: 0.035, turn: 6, mag: 24, reload: 2, telegraph: 0, flank: 0.35, retreat: 0.35 },
  jackal: { kind: 'jackal', name: 'JACKAL', role: 'RUSHER', hp: 70, speed: 5.3, radius: 0.38, scale: 0.92, color: 0xe88a24, score: 120, cost: 2,
    range: [2.5, 7], damage: 4, pellets: 5, burst: [1, 1], interval: 0.2, pause: [0.9, 1.4], spread: 0.09, turn: 8, mag: 5, reload: 2.2, telegraph: 0.18, flank: 0.7, retreat: 0 },
  kestrel: { kind: 'kestrel', name: 'KESTREL', role: 'MARKSMAN', hp: 80, speed: 3.3, radius: 0.4, scale: 1.02, color: 0x45a6d9, score: 150, cost: 3,
    range: [16, 34], damage: 30, pellets: 1, burst: [1, 1], interval: 0.2, pause: [1.5, 2.4], spread: 0.008, turn: 3.2, mag: 4, reload: 2.8, telegraph: 0.85, flank: 0.15, retreat: 0.5 },
  bastion: { kind: 'bastion', name: 'BASTION', role: 'HEAVY', hp: 320, speed: 2.3, radius: 0.58, scale: 1.25, color: 0x9a5be0, score: 300, cost: 6,
    range: [5, 14], damage: 6, pellets: 1, burst: [10, 16], interval: 0.1, pause: [1.2, 1.9], spread: 0.055, turn: 2.6, mag: 60, reload: 3.4, telegraph: 0.45, flank: 0, retreat: 0 },
};

export type Difficulty = 'easy' | 'medium' | 'hard';
export interface DifficultyDef { label: string; blurb: string; damage: number; reaction: number; spread: number; speed: number; tokens: number; hp: number; score: number; budget: number }
export const DIFFICULTIES: Record<Difficulty, DifficultyDef> = {
  easy: { label: 'EASY', blurb: 'Smaller squads · slower reactions · lighter damage', damage: 0.6, reaction: 0.95, spread: 1.7, speed: 0.88, tokens: 2, hp: 0.85, score: 0.75, budget: 0.75 },
  medium: { label: 'MEDIUM', blurb: 'Balanced squads · standard damage', damage: 1, reaction: 0.55, spread: 1.15, speed: 1, tokens: 3, hp: 1, score: 1, budget: 1 },
  hard: { label: 'HARD', blurb: 'Large squads · fast reactions · heavy damage', damage: 1.4, reaction: 0.3, spread: 0.85, speed: 1.1, tokens: 4, hp: 1.1, score: 1.5, budget: 1.3 },
};

export type Mode = 'operation' | 'survival';
export const MODES: Record<Mode, { label: string; blurb: string }> = {
  operation: { label: 'OPERATION', blurb: 'Clear five waves to win' },
  survival: { label: 'SURVIVAL', blurb: 'Endless waves, go for a high score' },
};
export const OPERATION_WAVES = 5, MAX_ALIVE = 10, INTERMISSION = 6;

export const PLAYER = {
  radius: 0.4, eye: 1.65, crouchEye: 0.95, height: 1.8, crouchHeight: 1.05, walk: 5, sprint: 7.6, crouch: 2.6, adsMove: 0.6,
  accel: 55, airAccel: 14, jump: 6.3, gravity: 18, hp: 100, armour: 100, armourAbsorb: 0.6, turnKeys: 2.4,
};
export const PICKUP = { respawn: 22, reach: 1.1, health: 40, armour: 50, dropChance: 0.4, dropLife: 25 };
export const COMBO = { window: 5, max: 4 };
