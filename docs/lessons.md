# Lessons learnt

## Architecture
- **Keep the game rules away from the screen.** With no DOM or Three.js in `src/sim`, 75 matches run in about 8 seconds.
  Collision, AI and balance were proven before a single pixel was drawn.
- **Events beat callbacks.** The sim emits facts ("hit", "explosion"); graphics, sound and HUD react. Adding feedback never touches rules.
- **Seed the randomness.** A failing match can be replayed exactly.

## Bots
- **Check that your alarm measures the right thing.** "Stuck" first meant "ended up near where it started", which flagged bots
  that strafed out and back. Measuring distance travelled removed the false alarms.
- **Simple rules have odd edges.** Patrolling bots turned their backs on a player they were halfway to noticing. They now stop and look.
- **Fairness needs a rule, not tuning.** Attack tokens cap simultaneous shooters, so ten bots are tense rather than instant death.
- **Waves can stall** if the last bot never finds the player. Rough position hints fix that without giving bots perfect knowledge.

## Performance
- **Measure on the hardware you have.** The first version looked finished but took 50 ms a frame on integrated graphics (Intel Iris Xe).
- **Frame rate hides the cause.** Displays round frame times to refresh steps, so every setting seemed to cost the same.
  Timing synchronous frames showed real costs: MSAA on an HDR target about 17 ms, bloom, FXAA and shadow redraw 3-4 ms each.
- **What fixed it:** Lambert instead of physically based materials for the arena, FXAA, half-size bloom, shadows redrawn every
  other frame, bots merged into a few meshes, and adaptive resolution. Result: about 60 fps with ten bots on the largest map.

## Testing
- **A failing test can be the bug.** Two were mine: a player placed beside a crate, and a helper that waited for an empty spawn
  queue that the ten-bot limit kept full. Find out which side is wrong before changing code.
- **A strict Content-Security-Policy also blocks test tools** that evaluate strings in the page. Fix the test, not the policy.
- **Overloading the GPU makes timing tests lie.** Functional tests use Low quality, three at a time; performance runs alone.
- **Look at screenshots.** Oversized guns, ballooning laser sights and heavy glow passed every automated check.

- **A one-off step is not a leak.** The GPU memory test failed when a bot type first came into view late. Twenty restarts showed
  one rise, then a flat line. The test now draws every bot from the first round.

- **Know what a simulated finger does.** Chrome's test protocol lifts the finger named in the "end" event. The test named the
  wrong one, and the game rightly kept firing. Logging the pointer events settled it in one run.

## Phones
- **Make touch buttons press the existing keys.** Match rules needed no changes, and every device shares one input path.
- **The fire button must also turn the view,** or the right thumb has to choose between shooting and aiming.
- **Fixed vertical field of view is too narrow upright.** The view now gets taller so its width stays usable.
- **CSS pixels mislead on dense screens.** Low quality looked blurred until its limit counted real pixels.

## Browser details
- Module scripts do not load from `file://`, so the build produces a classic script. The page still opens by double-click, but playing now needs the server for sign-in.
- Avoid Ctrl for crouch: Ctrl+W closes the tab and a page cannot prevent it.
- Pointer lock is refused for about a second after Escape. The game carries on and asks for a click.

## Sign-in
- **A client secret needs a server.** The game had none, so the auth endpoints run inside Vite's dev and preview servers.
- **Ignore `.env` before `git init`,** not after. It was missing from `.gitignore`.
- **Put a required step where the eye already goes.** The sign-in button floated in the header; it now replaces the start button.
- **GitHub Pages cannot run server code,** so it cannot hold a client secret. The Pages build is a separate mode without sign-in.
- **OAuth needs a fixed port.** Vite moves to the next free port by default, which breaks the registered redirect address.

## Still to verify by a person
- How the audio sounds: tests only show that it runs without errors.
- Touch controls on real phones: tests use emulated touch in Chrome and WebKit, so comfort, heat and frame rate are unmeasured.
- Feel and balance: difficulty was tuned against a scripted player, not people.
