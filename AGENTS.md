# AGENTS.md - AFTERHOURS

Single-player browser FPS: squads of bots, four weapons plus frags, three arenas, two modes.
TypeScript (strict), Three.js, Vite, Vitest. The game runs entirely in the browser. Google sign-in is required to play and is the only
server code and the only runtime network use.

## Commands
| Command | What it does |
|---|---|
| `npm install` | Install dependencies (Node 22.18+) |
| `npm run dev` | Development server with live reload and sign-in, at http://localhost:5173 |
| `npm run build:pages` | Public build without sign-in, to `dist-pages/`. `.github/workflows/pages.yml` deploys it from `main` |
| `npm run preview` | Serves the built `dist/` with sign-in, on the same address |
| `npm run build` | Build to `dist/`. Play it with `npm run preview`; opened from disk it only explains that sign-in needs the server |
| `npm test` | Unit and soak tests (about 10 s) |
| `npm run test:e2e [name]` | Browser tests against `dist/`; needs Chrome or Edge. Build first |
| `npm run check` | All of the above. Run it before calling a change done |

## Layout
- `src/sim/` - the game itself. **No DOM, Three.js, `Math.random` or clock reads in here**
  - `config.ts` balance tables for weapons, bots, difficulties and modes; `maps.ts` ASCII maps and legend
  - `level.ts` collision, rays, walkability; `nav.ts` A* and path smoothing
  - `bot.ts` senses, states, movement, firing; `world.ts` player, weapons, waves, scoring, events
- `src/render/` - `renderer.ts` scene, camera and quality; `models.ts` bots and guns; `effects.ts` pooled effects; `textures.ts` painted textures
- `src/audio/audio.ts` synthesised sound; `src/ui/hud.ts` HUD and minimap; `src/input.ts` keyboard and mouse
- `src/touch.ts` on-screen stick and buttons, which press the matching keys in `Controls`; `src/aim.ts` touch aim assist
- `server/auth.ts` Google sign-in endpoints, mounted by `vite.config.ts`; `src/account.ts` sign-in button and avatar
- `src/settings.ts` saved profile, validated on load; `src/main.ts` screens, menus and frame loop
- `tests/unit/`, `tests/e2e/`; `legacy/` is the original game, kept for reference and not built

## How it fits together
- `World.step(input, 1/60)` advances the match. `main.ts` runs it at a fixed rate; the renderer interpolates
- The sim reports happenings with `emit(event)`. Renderer, audio and HUD consume events and never change the world
- The same seed and inputs always give the same match
- Yaw 0 faces +x and increases turning right. One map character is 2 m
- Bots: `patrol -> investigate -> engage`, with `flank`, `cover` and `evade`. A bot needs an attack token to fire;
  the difficulty sets how many tokens exist. Searching bots get rough position hints so waves cannot stall
- `body[data-input]` is `touch` or `mouse`, following whichever was used last; it switches the layout. Phones default to Low quality
- Quality: Low has no shadows or post-processing; Medium uses FXAA and half-size bloom; High uses 4x MSAA.
  Resolution drops automatically, to 60% at most, when frames are slow

## Sign-in
- Settings are in `.env` (see `.env.example`). Never commit or print it, and never give a secret a `VITE_` prefix
- `/api/auth/google` -> Google -> `/api/auth/google/callback` checks state, PKCE, nonce and the ID token, then sets a signed,
  HttpOnly cookie for 7 days. `/api/auth/session` returns the user; `POST /api/auth/logout` signs out
- Only `GOOGLE_ALLOWED_EMAILS` can sign in, checked on every request. The port is fixed because Google needs an exact address
- `start()` in `main.ts` refuses to run until `canPlay()`, which is always true in the GitHub Pages build (`--mode pages`: no server there, open to all). This is a front-end gate: the game code itself is still
  downloadable, so anything that must be truly private has to be checked on the server. Scores stay in the browser and are not tied to the account
- A public deployment needs a host that runs `createAuth`

## Common changes
- **Weapon or bot stats:** edit `config.ts`, then check the soak output for the change in mean wave reached
- **New weapon:** add to `WeaponId`, `WEAPONS` and `WEAPON_ORDER`, a model in `buildViewModel`, a sound in `gun()`, and a digit key in `input.ts`
- **New map:** add to `maps.ts` and a one-line `tests/unit/soak-<id>.test.ts`. Tests check walls, reachability and spawns
- **Debugging:** open with `?debug` to get `window.afterhours` (`world`, `screen`, `renderer`, `controls`)

## Known limits
- No gamepad controls. iPhones do not let a page go full screen or lock rotation, so both orientations must stay playable. Bots stay on the ground and do not throw frags
- Art and audio are procedural placeholders in style. No multiplayer
- CI runs typecheck, unit tests and build; browser tests run locally because they need a GPU
