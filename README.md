# SELENE-IV — Photorealistic 3D Lunar Rover Simulator

A zero-dependency, photorealistic 3D lunar rover simulator built in pure WebGL2, vanilla JavaScript, and Web Audio API.

## Features
- **Zero 3rd-party dependencies** — open `index.html` directly in any modern browser.
- **Photorealistic Lunar Visuals** — Lommel-Seeliger + opposition surge regolith BRDF, 2048×2048 directional shadow maps, crinkled gold Kapton MLI foil, woven titanium chevron tires, persistent dynamic tire tracks, HDR bloom + ACES filmic tone mapping, and a 3D Earth with live phase lighting and atmospheric limb glow.
- **Realistic Lunar Physics ($g = 1.625\text{ m/s}^2$)** — 6-DOF rigid-body dynamics, independent 4-wheel progressive suspension, 4WD overdrive boost for massive crater-rim jumps, mid-air cold-gas RCS attitude control, and live jump telemetry.
- **Ballistic Vacuum Lunar Dust Simulation** — GPU-instanced drag-free parabolic Apollo "rooster-tail" dust plumes, radial touchdown impact ejecta curtains, backlit sun scattering, and shadow-map darkening.
- **Procedural Web Audio** — Synthesized electric hub-motor hum, regolith rumble, landing impacts, and cold-gas RCS hiss.

## Controls
- `W` `A` `S` `D` / Arrow Keys — Drive & steer (mid-air RCS pitch/roll when airborne)
- `Shift` — Overdrive Boost
- `Space` — Drift / Handbrake
- `C` — Cycle Camera (`Chase`, `Rooster-Tail Cam`, `Mastcam FPV`, `Free Orbit`)
- `Mouse Drag` / `Scroll` — Orbit & zoom
- `[` / `]` or `SUN` slider — Adjust lunar Sun elevation
- `L` / `M` / `H` — Toggle Headlights / Audio / HUD
- `R` / `T` — Flip upright / Respawn at Lander Base
