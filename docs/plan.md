# AFTERHOURS overhaul plan

Goal: turn the one-bot raycaster demo into a commercial-quality, maintainable single-player FPS:
squads of bots, real navigation, switchable weapons, and combat that feels good.

## Approach
1. **Foundation.** TypeScript (strict), Vite, Three.js (WebGL), Vitest. The original is kept in `legacy/`.
2. **Simulation separate from presentation.** `src/sim` has no DOM or Three.js imports, runs at a fixed
   60 Hz from a seeded RNG, and reports what happened through events. Rendering, audio and HUD only read it.
   This is what makes thousands of simulated seconds testable in Node.
3. **Data-driven content.** Weapons, bot types, difficulties and maps are tables, not code branches.

## Workstreams
### Player movement
- WASD + mouse look with pointer lock, sprint, crouch, jump, smooth acceleration. Arrow keys still work
- Circle-vs-grid collision with wall sliding; low crates can be vaulted onto or crouched behind

### Bot navigation and AI
- A* over the map grid, no corner cutting, path smoothing by swept-width checks
- Separation between bots, stuck detection, and re-pathing
- Senses: view cone, line of sight, hearing, reaction delay, last known position, squad callouts
- States: patrol, investigate, engage (strafe), flank, take cover/reload
- Four types: Rook (assault), Jackal (rusher), Kestrel (marksman), Bastion (heavy)
- Attack tokens cap how many bots shoot at once, so squads are threatening but fair

### Weapons and combat
- Pistol, carbine, shotgun, marksman rifle, plus frag grenades; switch by 1-4, wheel or Q
- Timed reload and switching, reserve ammo, spread, bloom, recoil, damage falloff, aiming, headshots
- Feedback: hit/headshot/kill markers, damage direction, tracers, impacts, flashes, synthesised audio

### Game structure
- Three maps; Operation (5 waves, winnable) and Survival (endless); three difficulties
- Health, armour, ammo pickups; score, streaks, accuracy, saved best scores
- Full-screen HUD, minimap, kill feed, pause, settings (sensitivity, FOV, volume, quality, invert)

### Production quality
- Bundled fonts, strict Content-Security-Policy, no runtime network calls, validated saved data
- `npm run check` = typecheck + unit tests + build + browser tests; CI workflow

## Verification
- Unit tests for collision, line of sight, paths, weapons, damage, waves
- Content tests: every map enclosed and fully connected, all spawns reachable
- Soak tests: scripted player fights full matches on every map/difficulty; no NaN, clipping or stuck bots
- Browser tests in real Chrome: menu, play, weapons, pause, win, loss, saved settings, no console errors
- Screenshots reviewed by eye; frame time measured

## Out of scope
Online multiplayer, accounts, payments, licensed art/audio, touch controls.

## Status: implemented
Every workstream above is done. Changes made along the way:
- Medium became the default quality, with adaptive resolution, after profiling on integrated graphics
- CI covers typecheck, unit tests and build; browser tests run locally with `npm run check` because they need a GPU

Sensible next steps: playtest with people, gamepad support, licensed art and audio, bots that throw frags.
