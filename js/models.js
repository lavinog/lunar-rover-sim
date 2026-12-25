// Detailed 3D Aerospace Models: Articulated SELENE-IV Lunar Rover & Descent Lander Base
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  const { Mat4 } = NS.Math;
  const { GeometryBuilder, makeBox, makeCylinder, makeSphere, makeDish, createMesh } = NS.GL;

  // Helper to build a local transform matrix cleanly
  function xform(tx = 0, ty = 0, tz = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    const m = Mat4.create();
    Mat4.fromTranslation(m, tx, ty, tz);
    if (ry) Mat4.rotateY(m, m, ry);
    if (rx) Mat4.rotateX(m, m, rx);
    if (rz) Mat4.rotateZ(m, m, rz);
    if (sx !== 1 || sy !== 1 || sz !== 1) Mat4.scale(m, m, sx, sy, sz);
    return m;
  }

  // Material alpha codes matching PBR_FS:
  // 0.0 = White ceramic/thermal paint
  // 0.2 = Brushed titanium/aluminum
  // 0.4 = Crinkled Gold Kapton MLI foil
  // 0.6 = Dark carbon composite / solar
  // 0.8 = Woven titanium lunar tire
  // 1.0 = Emissive LED / beacon
  const MAT_WHITE = [0.92, 0.92, 0.90, 0.0];
  const MAT_TITAN = [0.76, 0.78, 0.80, 0.2];
  const MAT_DARK_MET = [0.35, 0.37, 0.40, 0.2];
  const MAT_GOLD = [1.0, 0.88, 0.55, 0.4];
  const MAT_CARBON = [0.14, 0.15, 0.17, 0.6];
  const MAT_SOLAR = [0.06, 0.10, 0.22, 0.6];
  const MAT_TIRE = [0.88, 0.86, 0.82, 0.8];
  const MAT_HEADLIGHT = [1.0, 0.96, 0.88, 1.0];
  const MAT_TAILLIGHT = [1.0, 0.14, 0.08, 1.0];
  const MAT_AMBER = [1.0, 0.62, 0.08, 1.0];
  const MAT_CYAN = [0.18, 0.86, 1.0, 1.0];
  const MAT_ORANGE = [0.88, 0.34, 0.10, 0.0];

  // ---- 1. Articulated SELENE-IV Lunar Rover Mesh Set ----
  // Local coordinate system: +X right, +Y up, -Z forward (standard OpenGL right-handed)
  function createRoverModels(gl) {
    // --- A. Main Chassis Body ---
    const b = new GeometryBuilder();

    // Central armored structural tub & Kapton-wrapped thermal battery core
    b.addGeom(makeBox(1.36, 0.32, 2.75), xform(0, 0.08, 0.05), MAT_CARBON);
    // Detailed aerospace underbelly skid-plate ribs & gold thermal insulation pan (looks awesome during big jumps!)
    b.addGeom(makeBox(1.06, 0.08, 2.20), xform(0, -0.09, 0.05), MAT_GOLD);
    for (let z = -0.85; z <= 0.95; z += 0.45) {
      b.addGeom(makeBox(1.26, 0.05, 0.08), xform(0, -0.11, z), MAT_TITAN);
    }
    b.addGeom(makeBox(0.14, 0.07, 2.55), xform(-0.46, -0.11, 0.05), MAT_DARK_MET);
    b.addGeom(makeBox(0.14, 0.07, 2.55), xform( 0.46, -0.11, 0.05), MAT_DARK_MET);
    // Gold Kapton MLI insulated avionics & battery pack belly/sides
    b.addGeom(makeBox(1.24, 0.38, 1.32), xform(0, 0.34, 0.15), MAT_GOLD);
    // White thermal-control radiator deck & nose fairing
    b.addGeom(makeBox(1.28, 0.16, 0.95), xform(0, 0.56, 0.20), MAT_WHITE);
    // Aerodynamic sloped lunar nose cowling (forward is -Z)
    b.addGeom(makeBox(1.18, 0.24, 0.78), xform(0, 0.32, -1.06, 0.22), MAT_WHITE);
    b.addGeom(makeBox(1.04, 0.26, 0.55), xform(0, 0.24, -1.25), MAT_GOLD);
    // High-visibility Artemis mission stripe on nose
    b.addGeom(makeBox(0.32, 0.04, 0.66), xform(0, 0.45, -1.04, 0.22), MAT_ORANGE);

    // Front bumper guard bar (tubular titanium)
    b.addGeom(makeCylinder(0.032, 0.032, 1.38, 10), xform(0, 0.12, -1.62, 0, 0, Math.PI * 0.5), MAT_TITAN);
    b.addGeom(makeCylinder(0.025, 0.025, 0.38, 8), xform(-0.52, 0.16, -1.45, Math.PI * 0.44), MAT_TITAN);
    b.addGeom(makeCylinder(0.025, 0.025, 0.38, 8), xform(0.52, 0.16, -1.45, Math.PI * 0.44), MAT_TITAN);

    // Rear power pack, RTG cooling fins & roll cage
    b.addGeom(makeBox(1.14, 0.48, 0.74), xform(0, 0.42, 1.12), MAT_GOLD);
    b.addGeom(makeBox(1.20, 0.12, 0.80), xform(0, 0.68, 1.12), MAT_WHITE);
    // Rear RTG / radiator fins
    for (let i = -3; i <= 3; i++) {
      b.addGeom(makeBox(0.025, 0.36, 0.26), xform(i * 0.15, 0.44, 1.54), MAT_DARK_MET);
    }
    // Solar wing deck angled slightly on rear rack
    b.addGeom(makeBox(1.10, 0.03, 0.64), xform(0, 0.77, 1.14, -0.14), MAT_SOLAR);

    // Open-cockpit tubular titanium roll cage & twin astronaut seats (Apollo LRV / Artemis LTV fusion)
    const pillars = [
      [-0.58, 0.82, -0.45, 0.26],
      [0.58, 0.82, -0.45, 0.26],
      [-0.58, 0.86, 0.72, -0.14],
      [0.58, 0.86, 0.72, -0.14],
    ];
    for (const [px, py, pz, tilt] of pillars) {
      b.addGeom(makeCylinder(0.028, 0.028, 0.78, 10), xform(px, py, pz, tilt), MAT_TITAN);
    }
    // Top longitudinal & cross roll bars
    b.addGeom(makeCylinder(0.028, 0.028, 1.18, 10), xform(-0.58, 1.20, 0.14, Math.PI * 0.5), MAT_TITAN);
    b.addGeom(makeCylinder(0.028, 0.028, 1.18, 10), xform(0.58, 1.20, 0.14, Math.PI * 0.5), MAT_TITAN);
    b.addGeom(makeCylinder(0.028, 0.028, 1.20, 10), xform(0, 1.18, -0.40, 0, 0, Math.PI * 0.5), MAT_TITAN);
    b.addGeom(makeCylinder(0.028, 0.028, 1.20, 10), xform(0, 1.22, 0.70, 0, 0, Math.PI * 0.5), MAT_TITAN);

    // Twin sculpted lunar-suit seats & central control console
    for (const sx of [-0.34, 0.34]) {
      b.addGeom(makeBox(0.42, 0.08, 0.44), xform(sx, 0.65, 0.18), MAT_CARBON);
      b.addGeom(makeBox(0.40, 0.52, 0.08), xform(sx, 0.90, 0.40, -0.22), MAT_WHITE);
      b.addGeom(makeBox(0.28, 0.18, 0.09), xform(sx, 1.18, 0.45, -0.12), MAT_CARBON);
    }
    // T-handle lunar hand controller & telemetry display
    b.addGeom(makeBox(0.24, 0.28, 0.22), xform(0, 0.76, -0.32, -0.35), MAT_DARK_MET);
    b.addGeom(makeBox(0.18, 0.12, 0.02), xform(0, 0.84, -0.22, -0.35), MAT_CYAN);
    b.addGeom(makeCylinder(0.018, 0.018, 0.24, 8), xform(0, 0.88, -0.12, 0.25), MAT_TITAN);

    // Forward Stereo Mastcam / Navcam Tower
    b.addGeom(makeCylinder(0.032, 0.038, 0.68, 10), xform(-0.42, 0.78, -0.96), MAT_TITAN);
    b.addGeom(makeBox(0.32, 0.14, 0.16), xform(-0.42, 1.16, -0.96), MAT_WHITE);
    b.addGeom(makeCylinder(0.038, 0.038, 0.08, 12), xform(-0.51, 1.16, -1.04, Math.PI * 0.5), MAT_CARBON);
    b.addGeom(makeCylinder(0.038, 0.038, 0.08, 12), xform(-0.33, 1.16, -1.04, Math.PI * 0.5), MAT_CARBON);

    // S-Band High-Gain Dish Mast Base (dish itself rotates dynamically to track Earth!)
    b.addGeom(makeCylinder(0.03, 0.04, 0.65, 10), xform(0.46, 0.98, 1.05), MAT_TITAN);

    // Curved Dust Fenders over all 4 wheel wells (authentic Apollo dust guards!)
    const wheelMounts = [
      [-1.08, -1.22], [1.08, -1.22],
      [-1.08,  1.24], [1.08,  1.24],
    ];
    for (const [wx, wz] of wheelMounts) {
      b.addGeom(makeBox(0.44, 0.045, 0.72), xform(wx, 0.58, wz), MAT_WHITE);
      b.addGeom(makeBox(0.44, 0.04, 0.34), xform(wx, 0.50, wz + 0.44, -0.52), MAT_CARBON);
      b.addGeom(makeBox(0.44, 0.04, 0.34), xform(wx, 0.50, wz - 0.44, 0.52), MAT_CARBON);
      // Suspension chassis mounting brackets
      b.addGeom(makeBox(0.18, 0.22, 0.30), xform(Math.sign(wx) * 0.68, 0.14, wz), MAT_DARK_MET);
    }

    // Twin High-Intensity LED Headlights (front)
    for (const hx of [-0.52, 0.52]) {
      b.addGeom(makeBox(0.24, 0.12, 0.12), xform(hx, 0.38, -1.46), MAT_DARK_MET);
      b.addGeom(makeBox(0.19, 0.08, 0.04), xform(hx, 0.38, -1.52), MAT_HEADLIGHT);
    }
    // Roof Aux Light Bar
    b.addGeom(makeBox(0.84, 0.07, 0.09), xform(0, 1.24, -0.44), MAT_DARK_MET);
    b.addGeom(makeBox(0.76, 0.045, 0.03), xform(0, 1.24, -0.49), MAT_HEADLIGHT);

    // Rear Red Brake/Position LEDs & Amber Strobe Beacon
    for (const tx of [-0.48, 0.48]) {
      b.addGeom(makeBox(0.22, 0.08, 0.05), xform(tx, 0.58, 1.52), MAT_TAILLIGHT);
    }
    b.addGeom(makeSphere(0.055, 8, 12), xform(0, 1.28, 0.70), MAT_AMBER);

    // 4 Corner Cold-Gas RCS Attitude Thruster Pods (for mid-air pitch/roll control!)
    const rcsPos = [
      [-0.64, 0.36, -1.28], [0.64, 0.36, -1.28],
      [-0.64, 0.52,  1.28], [0.64, 0.52,  1.28],
    ];
    for (const [rx, ry, rz] of rcsPos) {
      b.addGeom(makeCylinder(0.042, 0.025, 0.10, 10), xform(rx, ry + 0.04, rz), MAT_DARK_MET);
      b.addGeom(makeCylinder(0.025, 0.042, 0.10, 10), xform(rx, ry - 0.08, rz), MAT_DARK_MET);
    }

    const chassis = createMesh(gl, b.build());

    // --- B. Articulated High-Gain Parabolic Dish (tracks Earth) ---
    const dB = new GeometryBuilder();
    dB.addGeom(makeDish(0.46, 0.14, 6, 22), xform(0, 0, 0, Math.PI * 0.5), MAT_GOLD);
    dB.addGeom(makeCylinder(0.015, 0.015, 0.36, 8), xform(0, 0, -0.18, Math.PI * 0.5), MAT_TITAN);
    dB.addGeom(makeCylinder(0.045, 0.035, 0.08, 10), xform(0, 0, -0.36, Math.PI * 0.5), MAT_WHITE);
    const dish = createMesh(gl, dB.build());

    // --- C. Detailed Lunar Mesh Wheel (Radius = 0.48m, Width = 0.32m) ---
    const wB = new GeometryBuilder();
    // Main woven-titanium chevron tire barrel (cylinder axis along X)
    wB.addGeom(makeCylinder(0.48, 0.48, 0.32, 28, false), xform(0, 0, 0, 0, 0, Math.PI * 0.5), MAT_TIRE);
    // Outer & inner rim rings + deep-dish hub motor housing
    wB.addGeom(makeCylinder(0.36, 0.47, 0.05, 24, true), xform(0.145, 0, 0, 0, 0, Math.PI * 0.5), MAT_DARK_MET);
    wB.addGeom(makeCylinder(0.47, 0.36, 0.05, 24, true), xform(-0.145, 0, 0, 0, 0, Math.PI * 0.5), MAT_DARK_MET);
    // Electric hub motor core (gold thermal cap + titanium bolts)
    wB.addGeom(makeCylinder(0.20, 0.20, 0.35, 16, true), xform(0, 0, 0, 0, 0, Math.PI * 0.5), MAT_GOLD);
    // 6 heavy-duty spokes so wheel rotation is unmistakably visible!
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      wB.addGeom(makeBox(0.06, 0.72, 0.065), xform(0.13, 0, 0, a), MAT_TITAN);
      wB.addGeom(makeBox(0.06, 0.72, 0.065), xform(-0.13, 0, 0, a), MAT_TITAN);
    }
    const wheel = createMesh(gl, wB.build());

    // --- D. Suspension Wishbone / Strut Unit (stretched dynamically from chassis to each hub!) ---
    const sB = new GeometryBuilder();
    // Unit cylinder along Z from 0 to 1
    sB.addGeom(makeCylinder(0.032, 0.032, 1.0, 8), xform(0, 0, 0.5, Math.PI * 0.5), MAT_TITAN);
    sB.addGeom(makeCylinder(0.048, 0.048, 0.45, 8), xform(0, 0, 0.32, Math.PI * 0.5), MAT_GOLD);
    const strut = createMesh(gl, sB.build());

    return { chassis, dish, wheel, strut };
  }

  // ---- 2. Selene-IV Lunar Descent Lander Base (placed near spawn as an iconic landmark!) ----
  function createLanderModel(gl) {
    const b = new GeometryBuilder();

    // Octagonal Gold-Kapton Descent Stage
    b.addGeom(makeCylinder(2.55, 2.75, 1.85, 8, true), xform(0, 2.35, 0), MAT_GOLD);
    // White Upper Ascent Crew Cabin Module
    b.addGeom(makeCylinder(1.68, 1.92, 2.15, 8, true), xform(0, 4.30, 0), MAT_WHITE);
    // Top docking collar & dark triangular Apollo-style cockpit windows
    b.addGeom(makeCylinder(0.85, 1.05, 0.52, 12, true), xform(0, 5.55, 0), MAT_TITAN);
    b.addGeom(makeBox(0.72, 0.46, 0.14), xform(-0.46, 4.55, 1.72, -0.18, -0.28), MAT_CARBON);
    b.addGeom(makeBox(0.72, 0.46, 0.14), xform(0.46, 4.55, 1.72, -0.18, 0.28), MAT_CARBON);
    // Descent engine nozzle bell underneath
    b.addGeom(makeCylinder(0.42, 0.92, 1.10, 18, false), xform(0, 1.02, 0), MAT_DARK_MET);

    // 4 Wide Splayed Landing Legs & Circular Footpads
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      const ca = Math.cos(a), sa = Math.sin(a);
      // Footpad resting on lunar regolith
      b.addGeom(makeCylinder(0.58, 0.64, 0.14, 14, true), xform(ca * 4.35, 0.08, sa * 4.35), MAT_GOLD);
      // Primary diagonal leg strut
      const legM = Mat4.create();
      Mat4.fromTranslation(legM, ca * 3.25, 1.45, sa * 3.25);
      Mat4.rotateY(legM, legM, -a);
      Mat4.rotateZ(legM, legM, 0.66);
      b.addGeom(makeCylinder(0.085, 0.075, 3.45, 10), legM, MAT_TITAN);
      // Secondary lower brace
      const brM = Mat4.create();
      Mat4.fromTranslation(brM, ca * 3.0, 1.02, sa * 3.0);
      Mat4.rotateY(brM, brM, -a);
      Mat4.rotateZ(brM, brM, 1.25);
      b.addGeom(makeCylinder(0.055, 0.055, 2.4, 8), brM, MAT_DARK_MET);
    }

    // Comm Dish & Blinking Base Beacon on roof
    b.addGeom(makeCylinder(0.05, 0.06, 1.4, 8), xform(1.15, 5.85, -0.6), MAT_TITAN);
    b.addGeom(makeDish(0.78, 0.22, 6, 20), xform(1.15, 6.45, -0.6, 0.72, -0.45), MAT_WHITE);
    b.addGeom(makeSphere(0.14, 10, 14), xform(0, 6.02, 0), MAT_AMBER);

    // External High-Tech Solar Array Wing
    b.addGeom(makeBox(3.4, 0.06, 1.35), xform(-3.65, 3.6, 0.0, 0.35), MAT_SOLAR);
    b.addGeom(makeCylinder(0.06, 0.06, 1.8, 8), xform(-2.1, 3.6, 0, 0, 0, Math.PI * 0.5), MAT_TITAN);

    return createMesh(gl, b.build());
  }

  // ---- 3. Photorealistic 3D Earth Sphere ----
  function createEarthMesh(gl) {
    return createMesh(gl, makeSphere(1.0, 32, 48));
  }

  // ---- 4. Jump Beacon Gate / Waypoint Pylon ----
  function createBeaconMesh(gl) {
    const b = new GeometryBuilder();
    b.addGeom(makeCylinder(0.32, 0.45, 0.4, 10), xform(0, 0.2, 0), MAT_DARK_MET);
    b.addGeom(makeCylinder(0.05, 0.06, 2.8, 8), xform(0, 1.6, 0), MAT_TITAN);
    b.addGeom(makeSphere(0.16, 10, 12), xform(0, 3.1, 0), MAT_CYAN);
    return createMesh(gl, b.build());
  }

  NS.Models = {
    createRoverModels,
    createLanderModel,
    createEarthMesh,
    createBeaconMesh,
  };
})(window.LunarSim);
