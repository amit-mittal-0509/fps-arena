import { DIFFICULTIES, MODES, type Difficulty, type Mode } from './sim/config.ts';
import { MAPS } from './sim/maps.ts';

export interface Settings { sensitivity: number; fov: number; volume: number; quality: 'low' | 'medium' | 'high'; invertY: boolean; reduceMotion: boolean; aimAssist: boolean }
export interface Profile { settings: Settings; map: string; mode: Mode; difficulty: Difficulty; best: Record<string, number> }
export interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }

const KEY = 'afterhours.profile.v1';
export const RANGES = { sensitivity: [0.2, 3], fov: [70, 110], volume: [0, 1] } as const;
/** Phones start on low quality, which players can raise. */
export const defaults = (reduceMotion = false, phone = false): Profile => ({
  settings: { sensitivity: 1, fov: 90, volume: 0.7, quality: phone ? 'low' : 'medium', invertY: false, reduceMotion, aimAssist: true }, map: 'pit', mode: 'operation', difficulty: 'medium', best: {},
});
export const bestKey = (map: string, mode: Mode, difficulty: Difficulty) => `${map}/${mode}/${difficulty}`;

/** Saved data can be old, edited or corrupt, so every field is checked and falls back to its default. */
export function loadProfile(store: Store | null, reduceMotion = false, phone = false): Profile {
  const out = defaults(reduceMotion, phone);
  let raw: unknown;
  try { raw = JSON.parse(store?.getItem(KEY) ?? 'null'); } catch { return out; }
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>, s = (r.settings && typeof r.settings === 'object' ? r.settings : {}) as Record<string, unknown>;
  for (const k of ['sensitivity', 'fov', 'volume'] as const) { const v = s[k], [a, b] = RANGES[k]; if (typeof v === 'number' && Number.isFinite(v)) out.settings[k] = Math.min(b, Math.max(a, v)); }
  for (const k of ['invertY', 'reduceMotion', 'aimAssist'] as const) if (typeof s[k] === 'boolean') out.settings[k] = s[k];
  if (s.quality === 'low' || s.quality === 'medium' || s.quality === 'high') out.settings.quality = s.quality;
  if (MAPS.some(m => m.id === r.map)) out.map = r.map as string;
  if (typeof r.mode === 'string' && Object.hasOwn(MODES, r.mode)) out.mode = r.mode as Mode;
  if (typeof r.difficulty === 'string' && Object.hasOwn(DIFFICULTIES, r.difficulty)) out.difficulty = r.difficulty as Difficulty;
  if (r.best && typeof r.best === 'object') for (const m of MAPS) for (const mode of Object.keys(MODES) as Mode[]) for (const d of Object.keys(DIFFICULTIES) as Difficulty[]) {
    const v = (r.best as Record<string, unknown>)[bestKey(m.id, mode, d)]; if (typeof v === 'number' && Number.isFinite(v) && v > 0) out.best[bestKey(m.id, mode, d)] = Math.floor(v);
  }
  return out;
}
/** Returns false when the browser refuses storage (private mode, quota). The game carries on without saving. */
export function saveProfile(store: Store | null, p: Profile): boolean {
  try { store?.setItem(KEY, JSON.stringify(p)); return !!store; } catch { return false; }
}
export function browserStore(): Store | null { try { return window.localStorage; } catch { return null; } }
