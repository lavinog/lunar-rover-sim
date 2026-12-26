// Detailed Sculpted 3D Aerospace & Supercar Vehicle Models + Lunar Lander & Landmarks
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  const { Mat4 } = NS.Math;
  const { GeometryBuilder, makeBox, makeCylinder, makeSphere, makeDish, makeLoftedBody, makeLatheX, createMesh } = NS.GL;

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
  // 0.00 = White ceramic / matte aerospace shell
  // 0.10 = Glossy Metallic Clearcoat Car Paint (Tesla Roadster!)
  // 0.22 = Brushed titanium / chrome alloy
  // 0.40 = Crinkled Gold Kapton MLI thermal foil (object-space locked!)
  // 0.56 = Dark carbon composite / solar panel
  // 0.68 = Glossy tinted reflective glass canopy
  // 0.82 = Woven titanium lunar chevron tire
  // 1.00 = Emissive LED / beacon
  const MAT_WHITE      = [0.92, 0.92, 0.90, 0.00];
  const MAT_TAN        = [0.76, 0.72, 0.62, 0.00]; // Classic Apollo LRV nylon seat webbing & thermal cloth
  const MAT_ORANGE     = [0.90, 0.34, 0.10, 0.00];
  const MAT_ROADSTER   = [0.68, 0.04, 0.06, 0.10]; // Deep Midnight Cherry Metallic Clearcoat!
  const MAT_CALIPER    = [0.92, 0.10, 0.08, 0.10];
  const MAT_TITAN      = [0.78, 0.80, 0.83, 0.22];
  const MAT_CHROME     = [0.92, 0.93, 0.96, 0.22];
  const MAT_DARK_MET   = [0.30, 0.32, 0.36, 0.22];
  const MAT_GOLD       = [1.00, 0.88, 0.54, 0.40];
  const MAT_CARBON     = [0.11, 0.12, 0.14, 0.56];
  const MAT_SOLAR      = [0.05, 0.09, 0.22, 0.56];
  const MAT_GLASS      = [0.08, 0.12, 0.18, 0.68];
  const MAT_TIRE       = [0.86, 0.84, 0.80, 0.82];
  const MAT_DARK_TIRE  = [0.22, 0.22, 0.24, 0.82];
  const MAT_HEADLIGHT  = [1.00, 0.96, 0.88, 1.00];
  const MAT_TAILLIGHT  = [1.00, 0.10, 0.06, 1.00];
  const MAT_AMBER      = [1.00, 0.62, 0.08, 1.00];
  const MAT_CYAN       = [0.18, 0.86, 1.00, 1.00];

  // Helper: symmetric 12-point cross-section ring around X=0 for lofted vehicle hulls
  function symRing(ptsRight) {
    // ptsRight: from bottom-center [0, yBot] up right side to top-center [0, yTop]
    // Produces counter-clockwise loop around +Z
    const ring = [];
    for (let i = 0; i < ptsRight.length; i++) ring.push([ptsRight[i][0], ptsRight[i][1]]);
    for (let i = ptsRight.length - 2; i >= 1; i--) ring.push([-ptsRight[i][0], ptsRight[i][1]]);
    return ring;
  }

  // Detailed Sculpted Wheel & Rim Builder (contoured toroidal tires, deep-dish machined rims, bolts, rotors & tread lugs!)
  function buildLunarWheelMesh(gl, radius, width, isSportAlloy = false) {
    const wB = new GeometryBuilder();
    const hw = width * 0.5;

    if (isSportAlloy) {
      // ---- TESLA ROADSTER FORGED AERO TURBINE WHEEL & LOW-PROFILE PERFORMANCE TIRE ----
      const rRim = radius * 0.72;
      const rLip = radius * 0.75;
      const rShoulder = radius * 0.96;

      // 1. Contoured rounded wide low-profile supercar tire (bulged sidewalls + smooth shoulders!)
      const tireProfile = [
        [-hw * 0.86, rRim * 0.96],
        [-hw * 0.98, rRim + (radius - rRim) * 0.34],
        [-hw * 1.02, rRim + (radius - rRim) * 0.68],
        [-hw * 0.94, rShoulder],
        [-hw * 0.76, radius * 0.995],
        [-hw * 0.40, radius],
        [ 0.0,       radius * 1.004],
        [ hw * 0.40, radius],
        [ hw * 0.76, radius * 0.995],
        [ hw * 0.94, rShoulder],
        [ hw * 1.02, rRim + (radius - rRim) * 0.68],
        [ hw * 0.98, rRim + (radius - rRim) * 0.34],
        [ hw * 0.86, rRim * 0.96],
      ];
      wB.addGeom(makeLatheX(tireProfile, 36), null, MAT_DARK_TIRE);

      // 2. Stepped polished machined chrome/alloy outer rim flange (both inner & outer lip!)
      const rimLipProfile = [
        [-hw * 0.91, rRim * 0.86],
        [-hw * 0.94, rRim * 0.96],
        [-hw * 0.94, rRim * 0.96], // sharp machined crease
        [-hw * 0.90, rLip],
        [-hw * 0.80, rLip],
        [-hw * 0.80, rLip],
        [-hw * 0.76, rRim * 0.88],
        [ hw * 0.76, rRim * 0.88],
        [ hw * 0.80, rLip],
        [ hw * 0.80, rLip],
        [ hw * 0.90, rLip],
        [ hw * 0.94, rRim * 0.96],
        [ hw * 0.94, rRim * 0.96],
        [ hw * 0.91, rRim * 0.86],
      ];
      wB.addGeom(makeLatheX(rimLipProfile, 36), null, MAT_CHROME);

      // 3. Recessed dark gunmetal inner rim barrel & center dish
      const barrelProfile = [
        [-hw * 0.76, rRim * 0.88],
        [-hw * 0.76, rRim * 0.88],
        [-hw * 0.32, rRim * 0.84],
        [ hw * 0.32, rRim * 0.84],
        [ hw * 0.76, rRim * 0.88],
      ];
      wB.addGeom(makeLatheX(barrelProfile, 32), null, MAT_DARK_MET);

      // 4. Ventilated cross-drilled steel brake rotor disc + bold crimson multi-piston Brembo caliper
      wB.addGeom(makeCylinder(rRim * 0.78, rRim * 0.78, 0.045, 28, true), xform(0, 0, 0, 0, 0, Math.PI * 0.5), MAT_TITAN);
      wB.addGeom(makeBox(0.11, rRim * 0.38, rRim * 0.24), xform(0.02, rRim * 0.56, 0.08), MAT_CALIPER);
      wB.addGeom(makeBox(0.11, rRim * 0.38, rRim * 0.24), xform(-0.02, rRim * 0.56, 0.08), MAT_CALIPER);

      // 5. Recessed center hub & brushed alloy center cap + 5 chrome lug bolts on both faces
      wB.addGeom(makeCylinder(rRim * 0.28, rRim * 0.28, width * 0.82, 20, true), xform(0, 0, 0, 0, 0, Math.PI * 0.5), MAT_DARK_MET);
      wB.addGeom(makeCylinder(rRim * 0.14, rRim * 0.14, width * 0.88, 16, true), xform(0, 0, 0, 0, 0, Math.PI * 0.5), MAT_CHROME);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const lr = rRim * 0.20;
        wB.addGeom(makeCylinder(0.015, 0.015, width * 0.88, 6, true), xform(0, Math.cos(a) * lr, Math.sin(a) * lr, 0, 0, Math.PI * 0.5), MAT_CHROME);
      }

      // 6. 10 Sculpted Angled Forged Turbine Alloy Spokes (sweeping outward into the rim lip!)
      const spokeLen = rRim * 0.70;
      const spokeMid = rRim * 0.54;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        for (const side of [-1, 1]) {
          // Slight dish taper (angled from recessed hub out to outer lip) + turbine twist
          const m = Mat4.create();
          Mat4.fromTranslation(m, side * (hw * 0.62), ca * spokeMid, sa * spokeMid);
          Mat4.rotateX(m, m, a + 0.16);
          Mat4.rotateZ(m, m, -side * 0.16);
          wB.addGeom(makeBox(0.032, spokeLen, 0.036), m, MAT_CHROME);
        }
      }
    } else {
      // ---- NASA / ARTEMIS CONTOURED LUNAR WIRE-MESH TIRE + DEEP-DISH TITANIUM BEADLOCK RIM ----
      const rRim = radius * 0.62;
      const rBead = radius * 0.67;
      const rShoulder = radius * 0.94;

      // 1. Contoured bulged toroidal lunar wire-mesh tire profile (rounded off-road crown & sidewalls!)
      const tireProfile = [
        [-hw * 0.82, rRim * 0.96],
        [-hw * 0.98, rRim + (radius - rRim) * 0.30],
        [-hw * 1.04, rRim + (radius - rRim) * 0.64],
        [-hw * 0.96, rShoulder],
        [-hw * 0.78, radius * 0.99],
        [-hw * 0.42, radius],
        [ 0.0,       radius * 1.01],
        [ hw * 0.42, radius],
        [ hw * 0.78, radius * 0.99],
        [ hw * 0.96, rShoulder],
        [ hw * 1.04, rRim + (radius - rRim) * 0.64],
        [ hw * 0.98, rRim + (radius - rRim) * 0.30],
        [ hw * 0.82, rRim * 0.96],
      ];
      wB.addGeom(makeLatheX(tireProfile, 36), null, MAT_TIRE);

      // 2. 22 Chunky 3D Chevron Lunar Grouser Tread Cleats around the tire crown (real tactile silhouette!)
      const numCleats = 22;
      for (let i = 0; i < numCleats; i++) {
        const a = (i / numCleats) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const cleatR = radius * 1.012;
        // Left & right angled herringbone grouser bars
        for (const side of [-1, 1]) {
          const m = Mat4.create();
          Mat4.fromTranslation(m, side * (hw * 0.38), ca * cleatR, sa * cleatR);
          Mat4.rotateX(m, m, a);
          Mat4.rotateY(m, m, side * 0.32);
          wB.addGeom(makeBox(hw * 0.72, 0.026, 0.044), m, MAT_DARK_MET);
        }
      }

      // 3. Heavy-Duty Machined Titanium Beadlock Rim Flange & Deep-Dish Stepped Outer Ring
      const beadProfile = [
        [-hw * 0.88, rRim * 0.82],
        [-hw * 0.92, rRim * 0.96],
        [-hw * 0.92, rRim * 0.96],
        [-hw * 0.88, rBead],
        [-hw * 0.74, rBead],
        [-hw * 0.74, rBead],
        [-hw * 0.68, rRim * 0.85],
        [-hw * 0.38, rRim * 0.78],
        [ hw * 0.38, rRim * 0.78],
        [ hw * 0.68, rRim * 0.85],
        [ hw * 0.74, rBead],
        [ hw * 0.74, rBead],
        [ hw * 0.88, rBead],
        [ hw * 0.92, rRim * 0.96],
        [ hw * 0.92, rRim * 0.96],
        [ hw * 0.88, rRim * 0.82],
      ];
      wB.addGeom(makeLatheX(beadProfile, 32), null, MAT_TITAN);

      // 4. Inner Recessed Structural Rim Web + Gold Kapton Hub-Motor Drum + Bolted Center Cap
      wB.addGeom(makeCylinder(rRim * 0.78, rRim * 0.78, width * 0.36, 24, true), xform(0, 0, 0, 0, 0, Math.PI * 0.5), MAT_DARK_MET);
      wB.addGeom(makeCylinder(rRim * 0.48, rRim * 0.48, width * 0.86, 20, true), xform(0, 0, 0, 0, 0, Math.PI * 0.5), MAT_GOLD);
      wB.addGeom(makeCylinder(rRim * 0.24, rRim * 0.24, width * 0.96, 14, true), xform(0, 0, 0, 0, 0, Math.PI * 0.5), MAT_TITAN);

      // 5. 12 Machined Perimeter Beadlock Bolts around the outer rim ring + 6 center hub lug nuts!
      const boltR = (rRim * 0.90 + rBead) * 0.5;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        wB.addGeom(makeCylinder(0.014, 0.014, width * 0.95, 6, true), xform(0, ca * boltR, sa * boltR, 0, 0, Math.PI * 0.5), MAT_CHROME);
      }
      const lugR = rRim * 0.34;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        wB.addGeom(makeCylinder(0.018, 0.018, width * 0.92, 6, true), xform(0, Math.cos(a) * lugR, Math.sin(a) * lugR, 0, 0, Math.PI * 0.5), MAT_DARK_MET);
      }

      // 6. 6 Deep-Dish Sculpted Dual-Strut Y-Spokes connecting hub-motor drum to outer beadlock barrel
      const spLen = rRim * 0.54;
      const spMid = rRim * 0.64;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        for (const side of [-1, 1]) {
          for (const fork of [-0.14, 0.14]) {
            const af = a + fork;
            const m = Mat4.create();
            Mat4.fromTranslation(m, side * (hw * 0.54), Math.cos(af) * spMid, Math.sin(af) * spMid);
            Mat4.rotateX(m, m, af - fork * 0.65);
            Mat4.rotateZ(m, m, -side * 0.24);
            wB.addGeom(makeBox(0.044, spLen, 0.046), m, MAT_TITAN);
          }
        }
      }
    }

    return createMesh(gl, wB.build());
  }

  function buildStrutMesh(gl, thickness = 0.032) {
    const sB = new GeometryBuilder();
    sB.addGeom(makeCylinder(thickness, thickness, 1.0, 8), xform(0, 0, 0.5, Math.PI * 0.5), MAT_TITAN);
    sB.addGeom(makeCylinder(thickness * 1.55, thickness * 1.55, 0.42, 8), xform(0, 0, 0.34, Math.PI * 0.5), MAT_GOLD);
    return createMesh(gl, sB.build());
  }

  function buildDishMesh(gl, radius = 0.46) {
    const dB = new GeometryBuilder();
    dB.addGeom(makeDish(radius, radius * 0.30, 6, 22), xform(0, 0, 0, Math.PI * 0.5), MAT_GOLD);
    dB.addGeom(makeCylinder(0.016, 0.016, radius * 0.78, 8), xform(0, 0, -radius * 0.39, Math.PI * 0.5), MAT_TITAN);
    dB.addGeom(makeCylinder(0.045, 0.035, 0.08, 10), xform(0, 0, -radius * 0.78, Math.PI * 0.5), MAT_WHITE);
    return createMesh(gl, dB.build());
  }

  // =========================================================================
  // VEHICLE 1: SELENE-IV LTV (Upgraded Sculpted 4x4 Agile Lunar Rover)
  // =========================================================================
  function createSelene4Vehicle(gl) {
    const b = new GeometryBuilder();

    // Sculpted chamfered aerospace lower hull tub (lofted nose-to-tail!)
    const hullSections = [
      { z: -1.62, pts: symRing([[0, 0.14], [0.44, 0.16], [0.52, 0.28], [0.42, 0.36], [0, 0.38]]) },
      { z: -1.15, pts: symRing([[0, 0.02], [0.58, 0.06], [0.68, 0.26], [0.56, 0.46], [0, 0.48]]) },
      { z: -0.45, pts: symRing([[0, -0.04], [0.64, 0.00], [0.72, 0.28], [0.64, 0.54], [0, 0.56]]) },
      { z:  0.85, pts: symRing([[0, -0.04], [0.64, 0.00], [0.72, 0.32], [0.64, 0.56], [0, 0.58]]) },
      { z:  1.52, pts: symRing([[0, 0.08], [0.54, 0.12], [0.62, 0.44], [0.54, 0.64], [0, 0.66]]) },
    ];
    b.addGeom(makeLoftedBody(hullSections), null, MAT_WHITE);

    // Crinkled Gold Kapton MLI Thermal Side & Nose Insulation Panels
    b.addGeom(makeBox(1.28, 0.30, 1.38), xform(0, 0.32, 0.18), MAT_GOLD);
    b.addGeom(makeBox(1.06, 0.22, 0.58), xform(0, 0.26, -1.24), MAT_GOLD);
    b.addGeom(makeBox(1.16, 0.44, 0.72), xform(0, 0.48, 1.12), MAT_GOLD);
    // Artemis orange mission racing stripes on sloped nose
    b.addGeom(makeBox(0.28, 0.03, 0.68), xform(0, 0.46, -1.05, 0.18), MAT_ORANGE);

    // ---- RICH UNDERBODY MECHANICAL DETAIL (visible during lunar flips & high jumps!) ----
    // Titanium central ladder spine & armored skid plates
    b.addGeom(makeBox(0.24, 0.10, 2.72), xform(0, -0.08, 0.0), MAT_TITAN);
    b.addGeom(makeBox(1.08, 0.08, 1.75), xform(0, -0.07, 0.10), MAT_GOLD); // Gold thermal battery belly vault
    for (let z = -0.95; z <= 1.05; z += 0.40) {
      b.addGeom(makeBox(1.26, 0.06, 0.09), xform(0, -0.11, z), MAT_DARK_MET); // Ribbed skid guards
    }
    // Front & rear armored differential/inverter housings & bash plates
    b.addGeom(makeBox(0.76, 0.16, 0.36), xform(0, -0.04, -1.22), MAT_DARK_MET);
    b.addGeom(makeBox(0.76, 0.16, 0.36), xform(0, -0.04,  1.24), MAT_DARK_MET);
    b.addGeom(makeBox(0.92, 0.05, 0.48), xform(0, 0.04, -1.46, -0.35), MAT_TITAN); // Front skid ramp
    // Underbody coolant conduit pipes
    b.addGeom(makeCylinder(0.025, 0.025, 2.2, 8), xform(-0.36, -0.10, 0.05, Math.PI * 0.5), MAT_CHROME);
    b.addGeom(makeCylinder(0.025, 0.025, 2.2, 8), xform( 0.36, -0.10, 0.05, Math.PI * 0.5), MAT_CHROME);

    // Front tubular titanium bull bar & tow hooks
    b.addGeom(makeCylinder(0.034, 0.034, 1.38, 10), xform(0, 0.22, -1.72, 0, 0, Math.PI * 0.5), MAT_TITAN);
    b.addGeom(makeCylinder(0.026, 0.026, 0.44, 8), xform(-0.52, 0.22, -1.52, Math.PI * 0.46), MAT_TITAN);
    b.addGeom(makeCylinder(0.026, 0.026, 0.44, 8), xform( 0.52, 0.22, -1.52, Math.PI * 0.46), MAT_TITAN);

    // Rear RTG radiator fins & angled solar wing
    b.addGeom(makeBox(1.22, 0.10, 0.80), xform(0, 0.72, 1.12), MAT_WHITE);
    for (let i = -3; i <= 3; i++) {
      b.addGeom(makeBox(0.028, 0.38, 0.26), xform(i * 0.15, 0.46, 1.56), MAT_DARK_MET);
    }
    b.addGeom(makeBox(1.12, 0.035, 0.66), xform(0, 0.82, 1.14, -0.14), MAT_SOLAR);

    // Open-cockpit tubular titanium roll cage + angled tinted wind deflector
    const pillars = [
      [-0.58, 0.84, -0.45, 0.26], [0.58, 0.84, -0.45, 0.26],
      [-0.58, 0.88,  0.72, -0.14], [0.58, 0.88,  0.72, -0.14],
    ];
    for (const [px, py, pz, tilt] of pillars) {
      b.addGeom(makeCylinder(0.030, 0.030, 0.78, 10), xform(px, py, pz, tilt), MAT_TITAN);
    }
    b.addGeom(makeCylinder(0.028, 0.028, 1.20, 10), xform(-0.58, 1.22, 0.14, Math.PI * 0.5), MAT_TITAN);
    b.addGeom(makeCylinder(0.028, 0.028, 1.20, 10), xform( 0.58, 1.22, 0.14, Math.PI * 0.5), MAT_TITAN);
    b.addGeom(makeCylinder(0.028, 0.028, 1.20, 10), xform(0, 1.20, -0.40, 0, 0, Math.PI * 0.5), MAT_TITAN);
    b.addGeom(makeCylinder(0.028, 0.028, 1.20, 10), xform(0, 1.24,  0.70, 0, 0, Math.PI * 0.5), MAT_TITAN);
    // Tinted polycarbonate dust windshield
    b.addGeom(makeBox(1.06, 0.36, 0.03), xform(0, 0.74, -0.58, -0.52), MAT_GLASS);

    // Twin astronaut seats + console + stereo mastcam + dish mast
    for (const sx of [-0.34, 0.34]) {
      b.addGeom(makeBox(0.42, 0.09, 0.44), xform(sx, 0.65, 0.18), MAT_CARBON);
      b.addGeom(makeBox(0.40, 0.52, 0.09), xform(sx, 0.90, 0.40, -0.22), MAT_WHITE);
      b.addGeom(makeBox(0.28, 0.18, 0.09), xform(sx, 1.18, 0.45, -0.12), MAT_CARBON);
    }
    b.addGeom(makeBox(0.26, 0.30, 0.24), xform(0, 0.76, -0.32, -0.35), MAT_DARK_MET);
    b.addGeom(makeBox(0.20, 0.13, 0.02), xform(0, 0.85, -0.21, -0.35), MAT_CYAN);
    b.addGeom(makeCylinder(0.032, 0.038, 0.68, 10), xform(-0.42, 0.78, -0.96), MAT_TITAN);
    b.addGeom(makeBox(0.34, 0.14, 0.17), xform(-0.42, 1.16, -0.96), MAT_WHITE);
    b.addGeom(makeCylinder(0.04, 0.04, 0.09, 12), xform(-0.51, 1.16, -1.04, Math.PI * 0.5), MAT_GLASS);
    b.addGeom(makeCylinder(0.04, 0.04, 0.09, 12), xform(-0.33, 1.16, -1.04, Math.PI * 0.5), MAT_GLASS);
    b.addGeom(makeCylinder(0.03, 0.04, 0.65, 10), xform(0.46, 0.98, 1.05), MAT_TITAN);

    // Sculpted arched dust fenders over all 4 wheel wells
    const wMounts = [[-1.08, -1.22], [1.08, -1.22], [-1.08, 1.24], [1.08, 1.24]];
    for (const [wx, wz] of wMounts) {
      b.addGeom(makeBox(0.44, 0.045, 0.70), xform(wx, 0.58, wz), MAT_WHITE);
      b.addGeom(makeBox(0.44, 0.04, 0.36), xform(wx, 0.49, wz + 0.44, -0.54), MAT_CARBON);
      b.addGeom(makeBox(0.44, 0.04, 0.36), xform(wx, 0.49, wz - 0.44,  0.54), MAT_CARBON);
      b.addGeom(makeBox(0.20, 0.24, 0.30), xform(Math.sign(wx) * 0.68, 0.14, wz), MAT_DARK_MET);
    }

    // Twin LED Headlights, Roof Light Bar, Tail Lights & RCS Pods
    for (const hx of [-0.52, 0.52]) {
      b.addGeom(makeBox(0.24, 0.12, 0.12), xform(hx, 0.38, -1.48), MAT_DARK_MET);
      b.addGeom(makeBox(0.19, 0.08, 0.04), xform(hx, 0.38, -1.55), MAT_HEADLIGHT);
    }
    b.addGeom(makeBox(0.84, 0.07, 0.09), xform(0, 1.26, -0.44), MAT_DARK_MET);
    b.addGeom(makeBox(0.76, 0.045, 0.03), xform(0, 1.26, -0.49), MAT_HEADLIGHT);
    for (const tx of [-0.48, 0.48]) {
      b.addGeom(makeBox(0.24, 0.08, 0.05), xform(tx, 0.58, 1.54), MAT_TAILLIGHT);
    }
    b.addGeom(makeSphere(0.055, 8, 12), xform(0, 1.30, 0.70), MAT_AMBER);
    const rcsPos = [[-0.64, 0.36, -1.28], [0.64, 0.36, -1.28], [-0.64, 0.52, 1.28], [0.64, 0.52, 1.28]];
    for (const [rx, ry, rz] of rcsPos) {
      b.addGeom(makeCylinder(0.042, 0.025, 0.10, 10), xform(rx, ry + 0.04, rz), MAT_DARK_MET);
      b.addGeom(makeCylinder(0.025, 0.042, 0.10, 10), xform(rx, ry - 0.08, rz), MAT_DARK_MET);
    }

    return {
      id: 'selene4',
      name: 'SELENE-IV LTV (4×4)',
      shortName: 'SELENE-IV 4×4',
      chassis: createMesh(gl, b.build()),
      dish: buildDishMesh(gl, 0.46),
      dishMount: [0.46, 1.32, 1.05],
      wheel: buildLunarWheelMesh(gl, 0.48, 0.32, false),
      strut: buildStrutMesh(gl, 0.032),
      spec: {
        mass: 420,
        inertiaInv: [1 / 360, 1 / 520, 1 / 240],
        wheelRadius: 0.48,
        wheelWidth: 0.34,
        suspRest: 0.68,
        suspMin: 0.14,
        suspK: 2600,
        suspC: 1150,
        drivePower: 1280,
        boostPower: 1960,
        maxSpeed: 28.5,
        boostSpeed: 39.5,
        maxSteer: 0.56,
        colRadius: 1.45,
        camBack: 6.8,
        camUp: 2.45,
        fpvPos: [-0.32, 1.38, -0.72],
        headlights: { x: 0.52, y: 0.42, z: -1.55 },
        motorPitchScale: 1.0,
        mounts: [
          { name: 'FL', x: -1.08, y: 0.12, z: -1.22, steerMode: 1,  side: -1, innerX: -0.62, upperY: 0.42 },
          { name: 'FR', x:  1.08, y: 0.12, z: -1.22, steerMode: 1,  side:  1, innerX:  0.62, upperY: 0.42 },
          { name: 'RL', x: -1.08, y: 0.12, z:  1.24, steerMode: -1, side: -1, innerX: -0.62, upperY: 0.42 },
          { name: 'RR', x:  1.08, y: 0.12, z:  1.24, steerMode: -1, side:  1, innerX:  0.62, upperY: 0.42 },
        ],
        bodyColliders: [
          [-0.62, -0.10, -1.42], [0.62, -0.10, -1.42], [-0.62, -0.10, 1.42], [0.62, -0.10, 1.42],
          [-0.58,  1.24, -0.40], [0.58,  1.24, -0.40], [-0.58,  1.26, 0.70], [0.58,  1.26, 0.70],
        ],
      },
    };
  }

  // =========================================================================
  // VEHICLE 2: TITAN-6 HAB ROVER (Large 6-Wheel Pressurized Rover with Oversized Monster Tires!)
  // =========================================================================
  function createTitan6Vehicle(gl, withTrailer = false) {
    const b = new GeometryBuilder();

    // Sculpted pressurized aerospace habitat hull (5.4m long, 2.2m wide cabin!)
    const habSections = [
      { z: -2.72, pts: symRing([[0, 0.42], [0.76, 0.46], [0.96, 0.72], [0.84, 1.08], [0, 1.14]]) },
      { z: -2.10, pts: symRing([[0, 0.16], [0.96, 0.22], [1.14, 0.74], [0.96, 1.68], [0, 1.78]]) },
      { z: -0.80, pts: symRing([[0, 0.08], [1.02, 0.16], [1.18, 0.80], [1.04, 1.88], [0, 1.98]]) },
      { z:  1.72, pts: symRing([[0, 0.08], [1.02, 0.16], [1.18, 0.80], [1.04, 1.88], [0, 1.98]]) },
      { z:  2.52, pts: symRing([[0, 0.22], [0.92, 0.28], [1.08, 0.82], [0.94, 1.74], [0, 1.82]]) },
      { z:  2.80, pts: symRing([[0, 0.38], [0.78, 0.44], [0.92, 0.84], [0.78, 1.52], [0, 1.60]]) },
    ];
    b.addGeom(makeLoftedBody(habSections), null, MAT_WHITE);

    // Panoramic dark tinted forward & side cockpit observation windows
    b.addGeom(makeBox(1.56, 0.64, 0.08), xform(0, 1.30, -2.30, -0.46), MAT_GLASS);
    b.addGeom(makeBox(0.08, 0.50, 0.92), xform(-1.08, 1.32, -1.50, 0, 0, -0.14), MAT_GLASS);
    b.addGeom(makeBox(0.08, 0.50, 0.92), xform( 1.08, 1.32, -1.50, 0, 0,  0.14), MAT_GLASS);
    for (const pz of [-0.1, 0.95]) {
      b.addGeom(makeCylinder(0.24, 0.24, 2.38, 16, true), xform(0, 1.30, pz, 0, 0, Math.PI * 0.5), MAT_GLASS);
      b.addGeom(makeCylinder(0.29, 0.29, 2.32, 16, true), xform(0, 1.30, pz, 0, 0, Math.PI * 0.5), MAT_DARK_MET);
    }

    // Gold Kapton MLI lower thermal skirt, nose bumper shield & rear airlock
    b.addGeom(makeBox(2.08, 0.42, 3.92), xform(0, 0.44, 0.10), MAT_GOLD);
    b.addGeom(makeBox(1.66, 0.34, 0.52), xform(0, 0.58, -2.48), MAT_GOLD);
    b.addGeom(makeBox(1.42, 0.96, 0.22), xform(0, 1.08, 2.82), MAT_DARK_MET);
    b.addGeom(makeBox(0.86, 0.76, 0.16), xform(0, 1.08, 2.90), MAT_WHITE);
    b.addGeom(makeBox(2.38, 0.12, 3.20), xform(0, 0.82, 0.20), MAT_ORANGE);

    // ---- HEAVY-DUTY 6x6 UNDERBELLY DETAIL ----
    b.addGeom(makeBox(0.24, 0.20, 5.15), xform(-0.58, 0.02, 0.0), MAT_TITAN);
    b.addGeom(makeBox(0.24, 0.20, 5.15), xform( 0.58, 0.02, 0.0), MAT_TITAN);
    for (const az of [-2.35, 0.0, 2.35]) {
      b.addGeom(makeCylinder(0.18, 0.18, 2.02, 12, true), xform(0, 0.04, az, 0, 0, Math.PI * 0.5), MAT_DARK_MET);
      b.addGeom(makeBox(0.74, 0.24, 0.48), xform(0, 0.0, az), MAT_GOLD);
    }
    b.addGeom(makeBox(0.96, 0.16, 1.62), xform(0, 0.0, -1.16), MAT_CARBON);
    b.addGeom(makeBox(0.96, 0.16, 1.62), xform(0, 0.0,  1.16), MAT_CARBON);
    for (let z = -1.80; z <= 1.80; z += 0.60) {
      b.addGeom(makeBox(1.56, 0.06, 0.10), xform(0, -0.09, z), MAT_TITAN);
    }
    b.addGeom(makeBox(1.48, 0.08, 0.78), xform(0, 0.22, -2.60, -0.48), MAT_TITAN);

    // Rear Heavy-Duty Tow Hitch Receiver & Ball Coupler (for Trailer variant!)
    if (withTrailer) {
      b.addGeom(makeBox(0.26, 0.14, 0.52), xform(0, 0.24, 2.86), MAT_DARK_MET);
      b.addGeom(makeSphere(0.11, 10, 12), xform(0, 0.28, 3.08), MAT_CHROME);
      b.addGeom(makeBox(1.10, 0.12, 0.14), xform(0, 0.24, 2.74), MAT_TITAN);
    }

    // Roof utility rack, dual solar arrays, cryo tanks & light bar
    b.addGeom(makeBox(1.88, 0.08, 2.95), xform(0, 2.04, 0.35), MAT_DARK_MET);
    b.addGeom(makeBox(1.76, 0.04, 1.28), xform(0, 2.12, -0.35), MAT_SOLAR);
    b.addGeom(makeBox(1.76, 0.04, 1.28), xform(0, 2.12,  1.12), MAT_SOLAR);
    b.addGeom(makeCylinder(0.22, 0.22, 1.24, 12, true), xform(-0.98, 1.90, 1.28, Math.PI * 0.5), MAT_GOLD);
    b.addGeom(makeCylinder(0.22, 0.22, 1.24, 12, true), xform( 0.98, 1.90, 1.28, Math.PI * 0.5), MAT_GOLD);
    b.addGeom(makeCylinder(0.045, 0.055, 0.72, 10), xform(0.68, 2.40, 1.48), MAT_TITAN);

    // Heavy front tubular bull-bar & 6 wide raised dust fenders sized cleanly for 0.78m monster tires!
    b.addGeom(makeCylinder(0.055, 0.055, 2.38, 10), xform(0, 0.58, -2.92, 0, 0, Math.PI * 0.5), MAT_TITAN);
    b.addGeom(makeCylinder(0.042, 0.042, 0.58, 8), xform(-0.82, 0.58, -2.68, Math.PI * 0.5), MAT_TITAN);
    b.addGeom(makeCylinder(0.042, 0.042, 0.58, 8), xform( 0.82, 0.58, -2.68, Math.PI * 0.5), MAT_TITAN);
    for (const wz of [-2.35, 0.0, 2.35]) {
      for (const sx of [-1, 1]) {
        const wx = sx * 1.66;
        b.addGeom(makeBox(0.72, 0.065, 1.12), xform(wx, 1.04, wz), MAT_WHITE);
        b.addGeom(makeBox(0.72, 0.055, 0.54), xform(wx, 0.88, wz + 0.68, -0.52), MAT_CARBON);
        b.addGeom(makeBox(0.72, 0.055, 0.54), xform(wx, 0.88, wz - 0.68,  0.52), MAT_CARBON);
      }
    }

    // Twin heavy headlights + roof floodlight bar + rear LEDs + amber beacon
    for (const hx of [-0.68, 0.68]) {
      b.addGeom(makeBox(0.34, 0.16, 0.14), xform(hx, 0.68, -2.74), MAT_DARK_MET);
      b.addGeom(makeBox(0.28, 0.11, 0.04), xform(hx, 0.68, -2.82), MAT_HEADLIGHT);
    }
    b.addGeom(makeBox(1.44, 0.10, 0.14), xform(0, 2.04, -1.58), MAT_DARK_MET);
    b.addGeom(makeBox(1.32, 0.07, 0.04), xform(0, 2.04, -1.66), MAT_HEADLIGHT);
    for (const tx of [-0.74, 0.74]) {
      b.addGeom(makeBox(0.30, 0.12, 0.06), xform(tx, 0.98, 2.83), MAT_TAILLIGHT);
    }
    b.addGeom(makeSphere(0.085, 10, 12), xform(-0.68, 2.22, 1.48), MAT_AMBER);

    // Optional Articulated 4-Wheel Lunar Science & Cryo-Cargo Trailer!
    let trailerModel = null;
    let trailerSpec = null;
    if (withTrailer) {
      const tb = new GeometryBuilder();

      // Structural flatbed chassis deck & armored underbelly (3.9m long x 2.12m wide)
      tb.addGeom(makeBox(2.08, 0.22, 3.85), xform(0, 0.28, 0.08), MAT_DARK_MET);
      tb.addGeom(makeBox(2.16, 0.06, 3.92), xform(0, 0.42, 0.08), MAT_TITAN);
      // Detailed trailer underbelly (twin ladder rails, gold battery tray, dual axle housings & skid ribs!)
      tb.addGeom(makeBox(0.20, 0.16, 3.60), xform(-0.56, 0.10, 0.08), MAT_TITAN);
      tb.addGeom(makeBox(0.20, 0.16, 3.60), xform( 0.56, 0.10, 0.08), MAT_TITAN);
      tb.addGeom(makeBox(0.92, 0.14, 1.50), xform(0, 0.10, 0.08), MAT_GOLD);
      for (const tz of [-0.88, 0.94]) {
        tb.addGeom(makeCylinder(0.15, 0.15, 1.88, 12, true), xform(0, 0.12, tz, 0, 0, Math.PI * 0.5), MAT_DARK_MET);
      }
      for (let z = -1.2; z <= 1.3; z += 0.5) {
        tb.addGeom(makeBox(1.44, 0.05, 0.08), xform(0, 0.01, z), MAT_TITAN);
      }

      // A-Frame Titanium Tow Tongue extending forward to ball-hitch coupler at z = -2.95, y = 0.24
      const leftBar = Mat4.create();
      Mat4.fromTranslation(leftBar, -0.34, 0.26, -2.36);
      Mat4.rotateY(leftBar, leftBar, -0.27);
      Mat4.rotateX(leftBar, leftBar, Math.PI * 0.5);
      tb.addGeom(makeCylinder(0.058, 0.058, 1.35, 10), leftBar, MAT_TITAN);
      const rightBar = Mat4.create();
      Mat4.fromTranslation(rightBar, 0.34, 0.26, -2.36);
      Mat4.rotateY(rightBar, rightBar, 0.27);
      Mat4.rotateX(rightBar, rightBar, Math.PI * 0.5);
      tb.addGeom(makeCylinder(0.058, 0.058, 1.35, 10), rightBar, MAT_TITAN);
      // Hitch coupler socket housing at exact front pivot (0, 0.24, -2.95)
      tb.addGeom(makeBox(0.22, 0.16, 0.34), xform(0, 0.26, -2.90), MAT_DARK_MET);
      tb.addGeom(makeCylinder(0.10, 0.11, 0.16, 12), xform(0, 0.28, -2.95), MAT_CHROME);

      // Cargo Deck Payload 1: Twin Forward Pressurized LOX / LH2 Cryogenic Propellant Tanks
      for (const sx of [-0.52, 0.52]) {
        tb.addGeom(makeCylinder(0.42, 0.42, 1.48, 20, true), xform(sx, 0.90, -0.95, Math.PI * 0.5), MAT_WHITE);
        tb.addGeom(makeCylinder(0.44, 0.44, 0.18, 20, true), xform(sx, 0.90, -0.95, Math.PI * 0.5), MAT_ORANGE);
        tb.addGeom(makeSphere(0.42, 12, 16), xform(sx, 0.90, -1.68), MAT_WHITE);
        tb.addGeom(makeSphere(0.42, 12, 16), xform(sx, 0.90, -0.22), MAT_WHITE);
        // Titanium cradle straps
        tb.addGeom(makeBox(0.92, 0.12, 0.14), xform(sx, 0.50, -1.30), MAT_DARK_MET);
        tb.addGeom(makeBox(0.92, 0.12, 0.14), xform(sx, 0.50, -0.60), MAT_DARK_MET);
      }

      // Cargo Deck Payload 2: Large Gold-Kapton Pressurized Habitat Supply & Power Core Vault
      tb.addGeom(makeBox(1.78, 1.12, 1.62), xform(0, 1.02, 0.96), MAT_GOLD);
      tb.addGeom(makeBox(1.86, 0.14, 1.70), xform(0, 1.62, 0.96), MAT_WHITE);
      // Structural titanium roll-cage frame strapping the cargo vault down
      for (const cx of [-0.92, 0.92]) {
        for (const cz of [0.16, 1.76]) {
          tb.addGeom(makeCylinder(0.04, 0.04, 1.24, 8), xform(cx, 1.04, cz), MAT_TITAN);
        }
      }
      // Folded Deployable Solar Array Wing on top of cargo module
      tb.addGeom(makeBox(1.68, 0.045, 1.44), xform(0, 1.74, 0.96), MAT_SOLAR);

      // Rear Telemetry Relay Mast, Blinking Amber Beacon & Twin Crimson LED Tail Lights
      tb.addGeom(makeCylinder(0.035, 0.042, 0.95, 8), xform(-0.76, 2.08, 1.68), MAT_TITAN);
      tb.addGeom(makeSphere(0.085, 10, 12), xform(-0.76, 2.58, 1.68), MAT_AMBER);
      for (const tx of [-0.74, 0.74]) {
        tb.addGeom(makeBox(0.38, 0.12, 0.06), xform(tx, 0.44, 2.04), MAT_TAILLIGHT);
      }

      // 4 Arched Dust Fenders over Trailer Tandem Axle Wheels
      for (const tz of [-0.88, 0.94]) {
        for (const sx of [-1, 1]) {
          const wx = sx * 1.56;
          tb.addGeom(makeBox(0.62, 0.055, 0.98), xform(wx, 0.94, tz), MAT_WHITE);
          tb.addGeom(makeBox(0.62, 0.05, 0.46), xform(wx, 0.80, tz + 0.58, -0.52), MAT_CARBON);
          tb.addGeom(makeBox(0.62, 0.05, 0.46), xform(wx, 0.80, tz - 0.58,  0.52), MAT_CARBON);
        }
      }

      trailerModel = {
        chassis: createMesh(gl, tb.build()),
        wheel: buildLunarWheelMesh(gl, 0.68, 0.48, false),
        strut: buildStrutMesh(gl, 0.042),
      };

      trailerSpec = {
        mass: 520,
        inertiaInv: [1 / 640, 1 / 820, 1 / 380],
        wheelRadius: 0.68,
        wheelWidth: 0.50,
        suspRest: 0.82,
        suspMin: 0.20,
        suspK: 2900,
        suspC: 1350,
        tractorHitchLocal: [0, 0.26, 3.08],   // Rear tow ball on Titan-6 tractor
        trailerHitchLocal: [0, 0.26, -2.95],  // Front tongue coupler on cargo trailer
        mounts: [
          { name: 'TFL', x: -1.56, y: 0.24, z: -0.88, side: -1, innerX: -0.88, upperY: 0.54 },
          { name: 'TFR', x:  1.56, y: 0.24, z: -0.88, side:  1, innerX:  0.88, upperY: 0.54 },
          { name: 'TRL', x: -1.56, y: 0.24, z:  0.94, side: -1, innerX: -0.88, upperY: 0.54 },
          { name: 'TRR', x:  1.56, y: 0.24, z:  0.94, side:  1, innerX:  0.88, upperY: 0.54 },
        ],
        bodyColliders: [
          [-0.96, 0.0, -1.80], [0.96, 0.0, -1.80], [-0.96, 0.0, 1.95], [0.96, 0.0, 1.95],
          [-0.86, 1.72, 0.20], [0.86, 1.72, 0.20], [-0.86, 1.72, 1.72], [0.86, 1.72, 1.72],
        ],
      };
    }

    return {
      id: withTrailer ? 'titan6_trailer' : 'titan6',
      name: withTrailer ? 'TITAN-6 HAULER + TRAILER (10×6)' : 'TITAN-6 HAB ROVER (6×6)',
      shortName: withTrailer ? 'TITAN-6 + TRAILER' : 'TITAN-6 6×6',
      chassis: createMesh(gl, b.build()),
      dish: buildDishMesh(gl, 0.58),
      dishMount: [0.68, 2.78, 1.48],
      wheel: buildLunarWheelMesh(gl, 0.78, 0.56, false), // Massive 1.56m-tall monster lunar tires!
      strut: buildStrutMesh(gl, 0.052),
      trailer: trailerModel,
      spec: {
        mass: 840,
        inertiaInv: [1 / 1050, 1 / 1450, 1 / 580],
        wheelRadius: 0.78,
        wheelWidth: 0.58,
        suspRest: 0.96,
        suspMin: 0.24,
        suspK: 3800,
        suspC: 1750,
        drivePower: withTrailer ? 1980 : 1620, // Extra hauling torque for the 10-wheel road train!
        boostPower: withTrailer ? 2950 : 2450,
        maxSpeed: withTrailer ? 26.0 : 27.5,
        boostSpeed: withTrailer ? 36.0 : 38.0,
        maxSteer: 0.48,
        colRadius: 2.25,
        camBack: withTrailer ? 12.6 : 9.8,
        camUp: withTrailer ? 4.2 : 3.55,
        fpvPos: [0.0, 1.60, -2.02],
        headlights: { x: 0.68, y: 0.74, z: -2.84 },
        motorPitchScale: withTrailer ? 0.70 : 0.76,
        trailer: trailerSpec,
        mounts: [
          { name: 'FL', x: -1.66, y: 0.28, z: -2.35, steerMode: 1,  side: -1, innerX: -0.88, upperY: 0.66 },
          { name: 'FR', x:  1.66, y: 0.28, z: -2.35, steerMode: 1,  side:  1, innerX:  0.88, upperY: 0.66 },
          { name: 'ML', x: -1.66, y: 0.28, z:  0.00, steerMode: 0,  side: -1, innerX: -0.88, upperY: 0.66 },
          { name: 'MR', x:  1.66, y: 0.28, z:  0.00, steerMode: 0,  side:  1, innerX:  0.88, upperY: 0.66 },
          { name: 'RL', x: -1.66, y: 0.28, z:  2.35, steerMode: -1, side: -1, innerX: -0.88, upperY: 0.66 },
          { name: 'RR', x:  1.66, y: 0.28, z:  2.35, steerMode: -1, side:  1, innerX:  0.88, upperY: 0.66 },
        ],
        bodyColliders: [
          [-0.98, -0.04, -2.52], [0.98, -0.04, -2.52], [-0.98, -0.04, 2.52], [0.98, -0.04, 2.52],
          [-0.98,  2.02, -1.62], [0.98,  2.02, -1.62], [-0.98,  2.02, 1.90], [0.98,  2.02, 1.90],
        ],
      },
    };
  }

  // =========================================================================
  // VEHICLE 3: TESLA ROADSTER (SpaceX Lunar Edition — Sculpted Electric Supercar!)
  // =========================================================================
  function createRoadsterVehicle(gl) {
    const b = new GeometryBuilder();

    // Sculpted aerodynamic 2-door fastback supercar lower body (glossy Midnight Cherry Red Clearcoat!)
    const bodySections = [
      // Razor-sharp aerodynamic nose splitter tip
      { z: -2.32, pts: symRing([[0, 0.06], [0.58, 0.08], [0.76, 0.16], [0.68, 0.28], [0.42, 0.34], [0, 0.36]]) },
      // Aggressive sloped hood & front fender bulge
      { z: -1.78, pts: symRing([[0, 0.02], [0.84, 0.04], [0.98, 0.26], [0.92, 0.54], [0.62, 0.58], [0, 0.54]]) },
      // Front wheel-arch crest & cowling
      { z: -1.12, pts: symRing([[0, 0.00], [0.88, 0.02], [1.02, 0.28], [0.96, 0.64], [0.74, 0.68], [0, 0.64]]) },
      // Sculpted pinched waist / side aero intake doors
      { z: -0.25, pts: symRing([[0, 0.00], [0.84, 0.02], [0.95, 0.26], [0.92, 0.62], [0.78, 0.68], [0, 0.66]]) },
      // Muscular flared rear haunches!
      { z:  0.85, pts: symRing([[0, 0.00], [0.90, 0.04], [1.04, 0.30], [0.98, 0.72], [0.76, 0.76], [0, 0.74]]) },
      // Sweeping fastback rear deck & ducktail lip
      { z:  1.72, pts: symRing([[0, 0.06], [0.88, 0.10], [1.00, 0.36], [0.92, 0.74], [0.68, 0.78], [0, 0.76]]) },
      // Kammback rear tail fascia
      { z:  2.22, pts: symRing([[0, 0.18], [0.78, 0.22], [0.90, 0.44], [0.82, 0.72], [0.58, 0.76], [0, 0.74]]) },
    ];
    b.addGeom(makeLoftedBody(bodySections), null, MAT_ROADSTER);

    // Teardrop Sleek Panoramic Tinted Glass Canopy / Fastback Greenhouse
    const canopySections = [
      { z: -0.96, pts: symRing([[0, 0.60], [0.68, 0.62], [0.64, 0.68], [0, 0.70]]) },
      { z: -0.35, pts: symRing([[0, 0.62], [0.72, 0.64], [0.60, 0.96], [0, 1.04]]) },
      { z:  0.32, pts: symRing([[0, 0.64], [0.70, 0.66], [0.56, 1.00], [0, 1.08]]) },
      { z:  1.08, pts: symRing([[0, 0.68], [0.66, 0.70], [0.48, 0.88], [0, 0.94]]) },
      { z:  1.72, pts: symRing([[0, 0.72], [0.54, 0.73], [0.40, 0.77], [0, 0.78]]) },
    ];
    b.addGeom(makeLoftedBody(canopySections), null, MAT_GLASS);

    // Carbon-Fiber Aero Package: Front Splitter, Side Skirts, Active Rear Wing & Rear Fascia
    b.addGeom(makeBox(1.88, 0.045, 0.48), xform(0, 0.02, -2.18), MAT_CARBON); // Front chin splitter
    b.addGeom(makeBox(0.14, 0.08, 2.20), xform(-0.94, 0.04, 0.0), MAT_CARBON); // Left side skirt
    b.addGeom(makeBox(0.14, 0.08, 2.20), xform( 0.94, 0.04, 0.0), MAT_CARBON); // Right side skirt
    b.addGeom(makeBox(1.56, 0.24, 0.08), xform(0, 0.42, 2.22), MAT_CARBON); // Rear recessed tail panel
    // Sleek raised carbon rear aero wing
    b.addGeom(makeBox(1.74, 0.035, 0.24), xform(0, 0.86, 2.08, 0.14), MAT_CARBON);
    b.addGeom(makeBox(0.05, 0.14, 0.16), xform(-0.56, 0.78, 2.06), MAT_CARBON);
    b.addGeom(makeBox(0.05, 0.14, 0.16), xform( 0.56, 0.78, 2.06), MAT_CARBON);

    // SpaceX Cold-Gas Thruster Package (tucked in rear license-plate bay + chrome side mirrors!)
    b.addGeom(makeCylinder(0.065, 0.045, 0.16, 12), xform(-0.18, 0.42, 2.28, Math.PI * 0.5), MAT_CHROME);
    b.addGeom(makeCylinder(0.065, 0.045, 0.16, 12), xform( 0.18, 0.42, 2.28, Math.PI * 0.5), MAT_CHROME);
    b.addGeom(makeBox(0.18, 0.07, 0.12), xform(-0.98, 0.72, -0.58), MAT_ROADSTER);
    b.addGeom(makeBox(0.18, 0.07, 0.12), xform( 0.98, 0.72, -0.58), MAT_ROADSTER);

    // ---- SUPERCAR AERODYNAMIC FLAT UNDERBODY & REAR VENTURI DIFFUSER (visible mid-flip!) ----
    // Full flat carbon floor pan + structural aluminum battery pack ribs
    b.addGeom(makeBox(1.64, 0.05, 3.60), xform(0, -0.02, -0.05), MAT_CARBON);
    b.addGeom(makeBox(1.36, 0.06, 2.10), xform(0, -0.04, 0.02), MAT_DARK_MET); // 200 kWh structural battery pack tray
    for (let z = -0.85; z <= 0.85; z += 0.34) {
      b.addGeom(makeBox(1.42, 0.03, 0.05), xform(0, -0.065, z), MAT_TITAN); // Battery armor cross-ribs
    }
    // Gold lunar-thermal foil lining around tri-motor inverter bays underneath
    b.addGeom(makeBox(0.76, 0.07, 0.52), xform(0, -0.04, -1.32), MAT_GOLD);
    b.addGeom(makeBox(0.92, 0.07, 0.58), xform(0, -0.04,  1.34), MAT_GOLD);
    // Aggressive Rear Venturi Diffuser Tunnels (6 vertical aero strakes!)
    for (let i = -2.5; i <= 2.5; i += 1.0) {
      b.addGeom(makeBox(0.035, 0.18, 0.68), xform(i * 0.26, 0.08, 1.92, 0.18), MAT_CARBON);
    }

    // Razor-Sharp Signature White LED Headlights & Full-Width Crimson LED Taillight Bar
    b.addGeom(makeBox(0.46, 0.055, 0.08), xform(-0.62, 0.36, -2.18, 0.15, 0.24), MAT_HEADLIGHT);
    b.addGeom(makeBox(0.46, 0.055, 0.08), xform( 0.62, 0.36, -2.18, 0.15, -0.24), MAT_HEADLIGHT);
    b.addGeom(makeBox(1.62, 0.065, 0.06), xform(0, 0.64, 2.23), MAT_TAILLIGHT);
    b.addGeom(makeBox(0.54, 0.035, 0.04), xform(0, 0.78, 1.78), MAT_TAILLIGHT); // Center brake light strip

    return {
      id: 'roadster',
      name: 'TESLA ROADSTER (SPACEX EDITION)',
      shortName: 'TESLA ROADSTER',
      chassis: createMesh(gl, b.build()),
      dish: null, // Sleek supercar has integrated conformal phased-array antenna (no bulky dish!)
      dishMount: null,
      wheel: buildLunarWheelMesh(gl, 0.42, 0.34, true),
      strut: buildStrutMesh(gl, 0.026),
      spec: {
        mass: 540,
        inertiaInv: [1 / 420, 1 / 620, 1 / 250],
        wheelRadius: 0.42,
        wheelWidth: 0.36,
        suspRest: 0.44,
        suspMin: 0.11,
        suspK: 3200,
        suspC: 1350,
        drivePower: 1950, // Plaid tri-motor blistering lunar acceleration!
        boostPower: 3100, // SpaceX Cold-Gas Thruster Overdrive!
        maxSpeed: 39.0,   // ~140 km/h normal
        boostSpeed: 54.0, // ~194 km/h SpaceX Overdrive!
        maxSteer: 0.50,
        colRadius: 1.55,
        camBack: 6.4,
        camUp: 2.15,
        fpvPos: [-0.34, 0.94, -0.18],
        headlights: { x: 0.62, y: 0.38, z: -2.22 },
        motorPitchScale: 1.32, // High-pitched futuristic Plaid/Roadster tri-motor whine!
        mounts: [
          { name: 'FL', x: -1.02, y: 0.14, z: -1.42, steerMode: 1,  side: -1, innerX: -0.58, upperY: 0.36 },
          { name: 'FR', x:  1.02, y: 0.14, z: -1.42, steerMode: 1,  side:  1, innerX:  0.58, upperY: 0.36 },
          { name: 'RL', x: -1.04, y: 0.14, z:  1.38, steerMode: -1, side: -1, innerX: -0.58, upperY: 0.36 },
          { name: 'RR', x:  1.04, y: 0.14, z:  1.38, steerMode: -1, side:  1, innerX:  0.58, upperY: 0.36 },
        ],
        bodyColliders: [
          [-0.82, -0.06, -2.05], [0.82, -0.06, -2.05], [-0.82, -0.06, 2.05], [0.82, -0.06, 2.05],
          [-0.56,  1.04, -0.25], [0.56,  1.04, -0.25], [-0.52,  1.06, 0.45], [0.52,  1.06, 0.45],
        ],
      },
    };
  }

  // =========================================================================
  // VEHICLE 5: APOLLO LRV (Authentic Apollo 15/16/17 Lunar Roving Vehicle "Moon Buggy"!)
  // =========================================================================
  function createApolloLRVVehicle(gl) {
    const b = new GeometryBuilder();

    // 1. Open Lightweight Tubular Aluminum Folded Chassis Floor & Perimeter Spaceframe
    b.addGeom(makeBox(1.36, 0.06, 2.52), xform(0, 0.08, 0.02), MAT_TITAN); // Honeycomb aluminum deck
    b.addGeom(makeBox(0.10, 0.14, 2.66), xform(-0.68, 0.10, 0.02), MAT_TITAN); // Left frame rail
    b.addGeom(makeBox(0.10, 0.14, 2.66), xform( 0.68, 0.10, 0.02), MAT_TITAN); // Right frame rail
    b.addGeom(makeBox(1.42, 0.10, 0.10), xform(0, 0.10, -1.32), MAT_TITAN); // Front bulkhead beam
    b.addGeom(makeBox(1.42, 0.10, 0.10), xform(0, 0.10,  1.34), MAT_TITAN); // Rear bulkhead beam

    // Detailed Exposed Apollo Tubular Underbelly (torsion bars, cross-trusses & gold battery floor pan!)
    b.addGeom(makeBox(1.06, 0.05, 0.88), xform(0, 0.03, -0.82), MAT_GOLD); // Under-battery thermal foil
    for (let z = -1.10; z <= 1.15; z += 0.45) {
      b.addGeom(makeCylinder(0.026, 0.026, 1.38, 8), xform(0, 0.02, z, 0, 0, Math.PI * 0.5), MAT_CHROME);
    }
    b.addGeom(makeCylinder(0.022, 0.022, 2.40, 8), xform(-0.28, 0.01, 0.0, Math.PI * 0.5), MAT_DARK_MET);
    b.addGeom(makeCylinder(0.022, 0.022, 2.40, 8), xform( 0.28, 0.01, 0.0, Math.PI * 0.5), MAT_DARK_MET);
    // Front & rear suspension torsion-bar cross-tubes
    b.addGeom(makeCylinder(0.048, 0.048, 1.62, 10), xform(0, 0.08, -1.14, 0, 0, Math.PI * 0.5), MAT_DARK_MET);
    b.addGeom(makeCylinder(0.048, 0.048, 1.62, 10), xform(0, 0.08,  1.14, 0, 0, Math.PI * 0.5), MAT_DARK_MET);

    // 2. Iconic Front Equipment Bay: Twin Gold-Kapton 36V Silver-Zinc Batteries + White Thermal Louvers
    for (const bx of [-0.34, 0.34]) {
      b.addGeom(makeBox(0.56, 0.38, 0.68), xform(bx, 0.30, -0.94), MAT_GOLD);
      // Hinged white thermal dust-cover radiator lids on top
      b.addGeom(makeBox(0.54, 0.04, 0.66), xform(bx, 0.51, -0.94, 0.06), MAT_WHITE);
      for (let l = -0.22; l <= 0.22; l += 0.11) {
        b.addGeom(makeBox(0.46, 0.02, 0.03), xform(bx, 0.54, -0.94 + l), MAT_TITAN);
      }
    }
    // Front LCRU (Lunar Communications Relay Unit) & thermal mirror box on the very nose
    b.addGeom(makeBox(0.52, 0.28, 0.34), xform(0.0, 0.26, -1.42), MAT_GOLD);
    b.addGeom(makeBox(0.44, 0.03, 0.28), xform(0.0, 0.42, -1.42), MAT_CHROME);
    // Slender aluminum front bumper frame & footrest pans
    b.addGeom(makeCylinder(0.020, 0.020, 1.36, 8), xform(0, 0.16, -1.62, 0, 0, Math.PI * 0.5), MAT_TITAN);
    for (const fx of [-0.38, 0.38]) {
      b.addGeom(makeBox(0.42, 0.03, 0.38), xform(fx, 0.14, -0.34, 0.12), MAT_TITAN); // Astronaut footrest pans
    }

    // 3. Iconic Front-Left Apollo Color TV Camera (GCTA) on Slender Pan-Tilt Mast
    b.addGeom(makeCylinder(0.022, 0.026, 0.88, 8), xform(-0.56, 0.72, -1.26), MAT_TITAN);
    b.addGeom(makeBox(0.16, 0.16, 0.34), xform(-0.56, 1.20, -1.26), MAT_WHITE);
    b.addGeom(makeCylinder(0.055, 0.062, 0.14, 12), xform(-0.56, 1.20, -1.46, Math.PI * 0.5), MAT_CARBON);
    b.addGeom(makeCylinder(0.045, 0.045, 0.04, 12), xform(-0.56, 1.20, -1.53, Math.PI * 0.5), MAT_GLASS);
    b.addGeom(makeBox(0.18, 0.06, 0.14), xform(-0.56, 1.08, -1.26), MAT_GOLD); // Gimbal motor housing

    // 4. Iconic Tall Front-Right Umbrella High-Gain Dish Mast (holds large gold umbrella dish tracking Earth!)
    b.addGeom(makeCylinder(0.022, 0.028, 1.24, 8), xform(0.54, 0.90, -1.16), MAT_TITAN);
    // Diagonal tripod mast braces
    b.addGeom(makeCylinder(0.014, 0.014, 0.55, 6), xform(0.38, 0.56, -1.16, 0, 0, -0.58), MAT_TITAN);
    b.addGeom(makeCylinder(0.014, 0.014, 0.55, 6), xform(0.54, 0.56, -0.96, 0.58, 0, 0), MAT_TITAN);

    // 5. Authentic Apollo Folding Lawn-Chair Style Astronaut Seats & Center T-Handle Console!
    for (const sx of [-0.40, 0.40]) {
      // Seat pan & slightly reclined slatted back (classic tan/beige nylon & aluminum tubing)
      b.addGeom(makeBox(0.46, 0.05, 0.44), xform(sx, 0.36, 0.22), MAT_TAN);
      b.addGeom(makeBox(0.46, 0.58, 0.05), xform(sx, 0.66, 0.46, -0.22), MAT_TAN);
      // Aluminum tubular seat frame rails & side armrests
      for (const arm of [-0.24, 0.24]) {
        b.addGeom(makeCylinder(0.015, 0.015, 0.30, 8), xform(sx + arm, 0.22, 0.04), MAT_TITAN);
        b.addGeom(makeCylinder(0.015, 0.015, 0.30, 8), xform(sx + arm, 0.22, 0.42), MAT_TITAN);
        b.addGeom(makeCylinder(0.015, 0.015, 0.44, 8), xform(sx + arm, 0.56, 0.24, Math.PI * 0.5), MAT_TITAN);
        b.addGeom(makeCylinder(0.015, 0.015, 0.60, 8), xform(sx + arm, 0.66, 0.46, -0.22), MAT_TITAN);
      }
      // Curved top backrest bar
      b.addGeom(makeCylinder(0.016, 0.016, 0.48, 8), xform(sx, 0.94, 0.53, 0, 0, Math.PI * 0.5), MAT_TITAN);
    }

    // Center Control & Display Console on Pedestal + Iconic T-Handle Hand Controller!
    b.addGeom(makeCylinder(0.028, 0.034, 0.58, 8), xform(0, 0.38, -0.18), MAT_TITAN);
    b.addGeom(makeBox(0.28, 0.24, 0.16), xform(0, 0.72, -0.24, -0.45), MAT_DARK_MET);
    b.addGeom(makeBox(0.22, 0.16, 0.02), xform(0, 0.75, -0.17, -0.45), MAT_CYAN); // Heading/speed gauges
    // T-Handle Joystick Controller right between seats
    b.addGeom(makeCylinder(0.016, 0.016, 0.22, 8), xform(0, 0.54, 0.10, 0.18), MAT_TITAN);
    b.addGeom(makeCylinder(0.018, 0.018, 0.16, 8), xform(0, 0.65, 0.12, 0, 0, Math.PI * 0.5), MAT_CARBON);

    // 6. Rear Lunar Geology Science Pallet, Tool Carrier & Low-Gain Helical Antenna
    b.addGeom(makeBox(1.22, 0.06, 0.64), xform(0, 0.24, 1.04), MAT_TITAN);
    // Gold-foil sample stowage boxes & silver core tubes / geology scoop rack
    b.addGeom(makeBox(0.44, 0.34, 0.44), xform(-0.34, 0.44, 1.06), MAT_GOLD);
    b.addGeom(makeBox(0.42, 0.32, 0.42), xform( 0.34, 0.42, 1.06), MAT_WHITE);
    b.addGeom(makeBox(0.24, 0.16, 0.04), xform( 0.34, 0.46, 1.28), MAT_ORANGE); // Mission plate
    // Vertical tubular tool rack frame & sample core tubes
    b.addGeom(makeCylinder(0.018, 0.018, 0.72, 8), xform(-0.56, 0.56, 1.32), MAT_TITAN);
    b.addGeom(makeCylinder(0.018, 0.018, 0.72, 8), xform( 0.56, 0.56, 1.32), MAT_TITAN);
    b.addGeom(makeCylinder(0.018, 0.018, 1.14, 8), xform(0, 0.90, 1.32, 0, 0, Math.PI * 0.5), MAT_TITAN);
    for (let tx = -0.30; tx <= 0.30; tx += 0.15) {
      b.addGeom(makeCylinder(0.016, 0.016, 0.64, 8), xform(tx, 0.68, 1.34, 0.12), MAT_CHROME);
    }
    // Tall Rear Low-Gain S-Band Mast & subtle amber strobe
    b.addGeom(makeCylinder(0.016, 0.020, 1.38, 8), xform(-0.56, 1.18, 0.86), MAT_TITAN);
    b.addGeom(makeCylinder(0.042, 0.042, 0.16, 10), xform(-0.56, 1.90, 0.86), MAT_WHITE);
    b.addGeom(makeSphere(0.045, 8, 10), xform(0.56, 0.96, 1.32), MAT_AMBER);

    // 7. Classic Thin White Curved Fiberglass Apollo Half-Fenders over all 4 wheels
    const wMounts = [[-0.96, -1.14], [0.96, -1.14], [-0.96, 1.14], [0.96, 1.14]];
    for (const [wx, wz] of wMounts) {
      b.addGeom(makeBox(0.32, 0.025, 0.56), xform(wx, 0.44, wz), MAT_WHITE);
      b.addGeom(makeBox(0.32, 0.025, 0.28), xform(wx, 0.36, wz + 0.36, -0.56), MAT_WHITE);
      b.addGeom(makeBox(0.32, 0.025, 0.28), xform(wx, 0.36, wz - 0.36,  0.56), MAT_WHITE);
      // Orange-accented Apollo dust-flap extension (nod to Apollo 17!)
      b.addGeom(makeBox(0.30, 0.02, 0.14), xform(wx, 0.26, wz + 0.48, -0.82), MAT_ORANGE);
    }

    // Compact Front Work LED & Rear Position Markers (subtle so it stays true to Apollo!)
    for (const hx of [-0.46, 0.46]) {
      b.addGeom(makeCylinder(0.055, 0.055, 0.06, 12), xform(hx, 0.36, -1.56, Math.PI * 0.5), MAT_HEADLIGHT);
    }
    for (const tx of [-0.44, 0.44]) {
      b.addGeom(makeBox(0.16, 0.05, 0.04), xform(tx, 0.26, 1.37), MAT_TAILLIGHT);
    }

    // Authentic Spindly Woven-Titanium Apollo LRV Wheel (narrower 0.24m width, 0.42m radius!)
    const apolloWheel = buildLunarWheelMesh(gl, 0.42, 0.24, false);

    return {
      id: 'apollo_lrv',
      name: 'APOLLO LRV-3 (MOON BUGGY)',
      shortName: 'APOLLO LRV',
      chassis: createMesh(gl, b.build()),
      dish: buildDishMesh(gl, 0.60), // Iconic large golden Apollo umbrella dish!
      dishMount: [0.54, 1.54, -1.16],
      wheel: apolloWheel,
      strut: buildStrutMesh(gl, 0.024),
      spec: {
        mass: 310, // Authentic featherweight Apollo LRV mass -> ultra-floaty & nimble!
        inertiaInv: [1 / 250, 1 / 360, 1 / 175],
        wheelRadius: 0.42,
        wheelWidth: 0.26,
        suspRest: 0.56,
        suspMin: 0.12,
        suspK: 2150,
        suspC: 920,
        drivePower: 1050, // Lively 4-wheel electric hub motors capable of awesome lunar jumps!
        boostPower: 1680,
        maxSpeed: 26.5,
        boostSpeed: 37.5,
        maxSteer: 0.60, // Authentic tight Apollo 4-wheel steering!
        colRadius: 1.38,
        camBack: 6.2,
        camUp: 2.25,
        fpvPos: [-0.40, 1.16, 0.10], // Right from the Commander's seat looking over the T-handle & batteries!
        headlights: { x: 0.46, y: 0.38, z: -1.58 },
        motorPitchScale: 1.18, // Crisp lightweight high-pitched Delco hub-motor hum!
        mounts: [
          { name: 'FL', x: -0.96, y: 0.08, z: -1.14, steerMode: 1,  side: -1, innerX: -0.62, upperY: 0.28 },
          { name: 'FR', x:  0.96, y: 0.08, z: -1.14, steerMode: 1,  side:  1, innerX:  0.62, upperY: 0.28 },
          { name: 'RL', x: -0.96, y: 0.08, z:  1.14, steerMode: -1, side: -1, innerX: -0.62, upperY: 0.28 },
          { name: 'RR', x:  0.96, y: 0.08, z:  1.14, steerMode: -1, side:  1, innerX:  0.62, upperY: 0.28 },
        ],
        bodyColliders: [
          [-0.64, 0.00, -1.32], [0.64, 0.00, -1.32], [-0.64, 0.00, 1.32], [0.64, 0.00, 1.32],
          [-0.54, 0.96,  0.50], [0.54, 0.96,  0.50], [-0.50, 0.92, 1.28], [0.50, 0.92, 1.28],
        ],
      },
    };
  }

  function createVehicleCatalog(gl) {
    return [
      createSelene4Vehicle(gl),
      createTitan6Vehicle(gl, false),
      createRoadsterVehicle(gl),
      createTitan6Vehicle(gl, true),
      createApolloLRVVehicle(gl),
    ];
  }

  // ---- Selene-IV Lunar Descent Lander Base ----
  function createLanderModel(gl) {
    const b = new GeometryBuilder();
    b.addGeom(makeCylinder(2.55, 2.75, 1.85, 8, true), xform(0, 2.35, 0), MAT_GOLD);
    b.addGeom(makeCylinder(1.68, 1.92, 2.15, 8, true), xform(0, 4.30, 0), MAT_WHITE);
    b.addGeom(makeCylinder(0.85, 1.05, 0.52, 12, true), xform(0, 5.55, 0), MAT_TITAN);
    b.addGeom(makeBox(0.72, 0.46, 0.14), xform(-0.46, 4.55, 1.72, -0.18, -0.28), MAT_GLASS);
    b.addGeom(makeBox(0.72, 0.46, 0.14), xform( 0.46, 4.55, 1.72, -0.18,  0.28), MAT_GLASS);
    b.addGeom(makeCylinder(0.42, 0.92, 1.10, 18, false), xform(0, 1.02, 0), MAT_DARK_MET);

    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      const ca = Math.cos(a), sa = Math.sin(a);
      b.addGeom(makeCylinder(0.58, 0.64, 0.14, 14, true), xform(ca * 4.35, 0.08, sa * 4.35), MAT_GOLD);
      const legM = Mat4.create();
      Mat4.fromTranslation(legM, ca * 3.25, 1.45, sa * 3.25);
      Mat4.rotateY(legM, legM, -a);
      Mat4.rotateZ(legM, legM, 0.66);
      b.addGeom(makeCylinder(0.085, 0.075, 3.45, 10), legM, MAT_TITAN);
      const brM = Mat4.create();
      Mat4.fromTranslation(brM, ca * 3.0, 1.02, sa * 3.0);
      Mat4.rotateY(brM, brM, -a);
      Mat4.rotateZ(brM, brM, 1.25);
      b.addGeom(makeCylinder(0.055, 0.055, 2.4, 8), brM, MAT_DARK_MET);
    }

    b.addGeom(makeCylinder(0.05, 0.06, 1.4, 8), xform(1.15, 5.85, -0.6), MAT_TITAN);
    b.addGeom(makeDish(0.78, 0.22, 6, 20), xform(1.15, 6.45, -0.6, 0.72, -0.45), MAT_WHITE);
    b.addGeom(makeSphere(0.14, 10, 14), xform(0, 6.02, 0), MAT_AMBER);
    b.addGeom(makeBox(3.4, 0.06, 1.35), xform(-3.65, 3.6, 0.0, 0.35), MAT_SOLAR);
    b.addGeom(makeCylinder(0.06, 0.06, 1.8, 8), xform(-2.1, 3.6, 0, 0, 0, Math.PI * 0.5), MAT_TITAN);
    return createMesh(gl, b.build());
  }

  function createEarthMesh(gl) {
    return createMesh(gl, makeSphere(1.0, 32, 48));
  }

  function createBeaconMesh(gl) {
    const b = new GeometryBuilder();
    b.addGeom(makeCylinder(0.32, 0.45, 0.4, 10), xform(0, 0.2, 0), MAT_DARK_MET);
    b.addGeom(makeCylinder(0.05, 0.06, 2.8, 8), xform(0, 1.6, 0), MAT_TITAN);
    b.addGeom(makeSphere(0.16, 10, 12), xform(0, 3.1, 0), MAT_CYAN);
    return createMesh(gl, b.build());
  }

  NS.Models = {
    createVehicleCatalog,
    createLanderModel,
    createEarthMesh,
    createBeaconMesh,
  };
})(window.LunarSim);
