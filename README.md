# SELENE-IV — Photorealistic 3D Lunar Rover Simulator

A zero-dependency, photorealistic 3D lunar rover simulator built in pure WebGL2, vanilla JavaScript, and Web Audio API.

## Features
- **Zero 3rd-party dependencies** — open `index.html` directly in any modern browser.
- **5 Playable Vehicles** — **SELENE-IV LTV (4×4)** lunar buggy, **TITAN-6 HAB ROVER (6×6)** pressurized 6-wheel expedition rover with oversized monster tires, **TESLA ROADSTER (SpaceX Edition)** with Midnight Cherry metallic clearcoat paint and cold-gas overdrive thrusters, **TITAN-6 HAULER + TRAILER (10×6)** with an anti-clipping articulated 4-wheel lunar cargo trailer, and **APOLLO LRV-3 (Moon Buggy)** modeled after the Apollo 15/16/17 lunar rover with open aluminum frame, gold umbrella dish, color TV camera, folding seats, and T-handle controller.
- **Diverse Lunar Topography & Orbital Satellite Map** — Multi-scale craters, Hadley Rille canyon, distant Apennine mountain ridges, and smooth lava-flooded flat lunar mare basins, all viewable on an interactive LRO satellite map with click-drag panning, zoom, live rover trail/heading, and double-click vehicle deployment.
- **Photorealistic Lunar Visuals** — Lommel-Seeliger + opposition surge regolith BRDF, 2048×2048 directional shadow maps, object-space locked crinkled gold Kapton MLI foil, detailed vehicle underbodies, persistent dynamic tire tracks, full 1°–89° elevation & 360° azimuth Sun controls, HDR bloom + ACES filmic tone mapping, and a 3D Earth with live phase lighting.
- **Realistic Lunar Physics ($g = 1.625\text{ m/s}^2$)** — 6-DOF rigid-body dynamics, independent 4-wheel and 6-wheel progressive suspension, high-speed overdrive jumps, mid-air cold-gas RCS attitude control, and live jump telemetry.
- **Persistent Dark Ballistic Lunar Dust** — GPU-instanced drag-free parabolic Apollo "rooster-tail" plumes (up to 18,000 particles) that remain airborne until impacting the lunar surface.
- **Authentic Electric Powertrain Audio** — Synthesized high-voltage EV stator hum, reduction-gear & inverter PWM whine, regenerative braking pitch, regolith rumble, landing impacts, and cold-gas RCS hiss.

## Controls
- `W` `A` `S` `D` / Arrow Keys — Drive & steer (airborne: RCS forward/back thrust & yaw turning)
- `Q` / `E` — RCS Roll left / right
- `I` / `K` — RCS Pitch forward (nose down) / back (nose up)
- `U` / `J` — RCS Vertical thrust up / down (hover / boost-hop / press down)
- `Shift` — Overdrive Boost (SpaceX cold-gas booster on Tesla Roadster)
- `Space` — Drift / Handbrake
- `1`–`5` or `V` — Switch Vehicle (`Selene-IV 4×4`, `Titan-6 6×6`, `Tesla Roadster`, `Titan-6 + Trailer`, `Apollo LRV`)
- `Tab` / `N` — Toggle LRO Orbital Satellite Map (drag to pan, scroll to zoom, double-click to deploy)
- `[` / `]` and `;` / `'` — Adjust Sun Elevation (`1°–89°`) & Azimuth (`-180°–+180°`) or toggle `SUN: MOVING` cycle
- `C` — Cycle Camera (`Chase`, `Rooster-Tail Cam`, `Mastcam FPV`, `Free Orbit`)
- `Mouse Drag` / `Scroll` — Orbit & zoom camera
- `L` / `M` / `H` — Toggle Headlights / Audio / HUD
- `R` / `T` — Flip upright / Respawn at Lander Base
