// Realistic 6-DOF Lunar Rover Physics (g = 1.625 m/s^2, 4-Wheel Articulated Suspension, Jump Telemetry)
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  const { clamp, Vec3, Quat, Mat4 } = NS.Math;
  const { getHeight, getNormal } = NS.Terrain;

  const LUNAR_GRAVITY = 1.625; // m/s^2 (exact mean lunar surface gravity!)
  const ROVER_MASS = 420.0;    // kg (loaded lunar rover + batteries + instruments)
  // Principal moments of inertia (kg*m^2) for box-like chassis
  const INERTIA_INV = [1 / 360, 1 / 520, 1 / 240];

  const WHEEL_RADIUS = 0.48;
  const SUSP_REST = 0.68;
  const SUSP_MIN = 0.14;
  const SUSP_K = 2600.0;       // Base spring rate (N/m)
  const SUSP_C = 1150.0;       // Damping rate (N*s/m)

  // Local chassis suspension attach points (FL, FR, RL, RR)
  // +X right, +Y up, -Z forward
  const WHEEL_MOUNTS = [
    { name: 'FL', x: -1.08, y: 0.12, z: -1.22, front: true,  side: -1 },
    { name: 'FR', x:  1.08, y: 0.12, z: -1.22, front: true,  side:  1 },
    { name: 'RL', x: -1.08, y: 0.12, z:  1.24, front: false, side: -1 },
    { name: 'RR', x:  1.08, y: 0.12, z:  1.24, front: false, side:  1 },
  ];

  // Chassis collision points (belly & roll-cage roof) so flips/hard landings never clip through Moon
  const BODY_COLLIDERS = [
    [-0.62, -0.05, -1.42], [0.62, -0.05, -1.42],
    [-0.62, -0.05,  1.42], [0.62, -0.05,  1.42],
    [-0.58,  1.22, -0.40], [0.58,  1.22, -0.40],
    [-0.58,  1.24,  0.70], [0.58,  1.24,  0.70],
  ];

  class LunarRoverPhysics {
    constructor(landerPos) {
      this.landerPos = landerPos || [16, 0, -14];
      this.pos = Vec3.create(0, 0, 0);
      this.vel = Vec3.create(0, 0, 0);
      this.quat = Quat.create();
      this.angVel = Vec3.create(0, 0, 0); // world-space angular velocity

      this.steerAngle = 0;
      this.boostEnergy = 1.0; // 0..1 rechargeable overdrive capacitor
      this.isBoosting = false;
      this.throttleState = 0;
      this.brakeState = 0;
      this.handbrake = false;
      this.groundedCount = 0;
      this.speed = 0;
      this.forwardSpeed = 0;
      this.altitude = 0; // height above terrain right below CoG
      this.impactIntensity = 0; // transient landing shock for camera shake / audio / dust burst

      // Active RCS thruster jets (for dust/gas visual emitters & audio)
      this.rcsActive = [];

      // Jump telemetry tracker
      this.jump = {
        airborne: false,
        airTime: 0,
        startPos: Vec3.create(),
        peakAlt: 0,
        lastDistance: 0,
        lastAirTime: 0,
        lastPeakAlt: 0,
        lastGrade: '',
        bannerTimer: 0,
        bestDistance: 0,
        bestAirTime: 0,
      };

      // Per-wheel dynamic state
      this.wheels = WHEEL_MOUNTS.map((m) => ({
        mount: m,
        compression: 0,
        prevCompression: 0,
        suspLen: SUSP_REST,
        grounded: false,
        contactPos: Vec3.create(),
        contactNormal: Vec3.create(0, 1, 0),
        worldHubPos: Vec3.create(),
        worldMountPos: Vec3.create(),
        spinAngle: 0,
        spinVel: 0, // rad/s
        steer: 0,
        load: 0, // Normal force (N)
        slipSpeed: 0,
        skidRatio: 0,
        justLandedVel: 0,
      }));

      // Reusable scratch vectors
      this._fwd = Vec3.create();
      this._right = Vec3.create();
      this._up = Vec3.create();
      this._force = Vec3.create();
      this._torque = Vec3.create();
      this._tmp1 = Vec3.create();
      this._tmp2 = Vec3.create();
      this._tmp3 = Vec3.create();

      this.reset();
    }

    reset(uprightOnly = false) {
      if (uprightOnly) {
        // Flip upright at current position with small hop
        const groundY = getHeight(this.pos[0], this.pos[2]);
        this.pos[1] = Math.max(this.pos[1], groundY + 1.45);
        // Preserve yaw heading
        this.getAxes(this._right, this._up, this._fwd);
        const yaw = Math.atan2(-this._fwd[0], -this._fwd[2]);
        Quat.setFromAxisAngle(this.quat, 0, 1, 0, yaw);
        Vec3.scale(this.vel, this.vel, 0.25);
        Vec3.set(this.angVel, 0, 0, 0);
      } else {
        // Spawn right by the Selene-IV Lander looking straight toward the hero launch crater & Earth!
        const sx = 0, sz = 0;
        const sy = getHeight(sx, sz) + 1.15;
        Vec3.set(this.pos, sx, sy, sz);
        Vec3.set(this.vel, 0, 0, 0);
        Quat.identity(this.quat);
        Vec3.set(this.angVel, 0, 0, 0);
        this.boostEnergy = 1.0;
      }
      for (const w of this.wheels) {
        w.compression = 0;
        w.prevCompression = 0;
        w.suspLen = SUSP_REST;
        w.spinVel = 0;
        w.grounded = false;
      }
    }

    getAxes(outRight, outUp, outFwd) {
      Vec3.set(outRight, 1, 0, 0); Vec3.transformQuat(outRight, outRight, this.quat);
      Vec3.set(outUp, 0, 1, 0);    Vec3.transformQuat(outUp, outUp, this.quat);
      Vec3.set(outFwd, 0, 0, -1);  Vec3.transformQuat(outFwd, outFwd, this.quat);
    }

    // Main simulation step (sub-stepped 4x for crisp suspension & high-speed landing stability)
    update(dt, input, rocks, dustSystem, terrain) {
      const clampedDt = Math.min(dt, 0.05);
      const subSteps = 4;
      const h = clampedDt / subSteps;

      this.impactIntensity *= Math.exp(-clampedDt * 8.0);
      this.rcsActive.length = 0;

      // Smooth steering input with speed-sensitive reduction for precision high-speed jumps
      const speedFactor = clamp(this.speed / 30.0, 0, 1);
      const maxSteer = 0.56 * (1.0 - speedFactor * 0.58);
      const targetSteer = input.steer * maxSteer;
      const steerRate = 5.5;
      this.steerAngle += clamp(targetSteer - this.steerAngle, -steerRate * clampedDt, steerRate * clampedDt);

      // Boost / Overdrive capacitor management
      const wantBoost = input.boost && Math.abs(input.throttle) > 0.1 && this.boostEnergy > 0.04;
      this.isBoosting = wantBoost;
      if (wantBoost) {
        this.boostEnergy = clamp(this.boostEnergy - clampedDt * 0.24, 0, 1);
      } else {
        this.boostEnergy = clamp(this.boostEnergy + clampedDt * 0.14, 0, 1);
      }
      this.throttleState = input.throttle;
      this.brakeState = input.brake;
      this.handbrake = input.handbrake;

      for (const w of this.wheels) w.justLandedVel = 0;

      for (let s = 0; s < subSteps; s++) {
        this._stepSub(h, input, rocks);
      }

      // Compute telemetry & ground altitude
      const groundBelow = getHeight(this.pos[0], this.pos[2]);
      this.altitude = Math.max(0, this.pos[1] - groundBelow - 0.85);
      this.speed = Vec3.len(this.vel);
      this.getAxes(this._right, this._up, this._fwd);
      this.forwardSpeed = Vec3.dot(this.vel, this._fwd);

      // Jump telemetry state machine
      this._updateJumpTelemetry(clampedDt);

      // Emit realistic ballistic lunar dust plumes & stamp tire tracks!
      this._emitDustAndTracks(clampedDt, dustSystem, terrain);
    }

    _stepSub(dt, input, rocks) {
      const right = this._right;
      const up = this._up;
      const fwd = this._fwd;
      this.getAxes(right, up, fwd);

      const force = this._force;
      const torque = this._torque;
      Vec3.set(force, 0, -ROVER_MASS * LUNAR_GRAVITY, 0);
      Vec3.set(torque, 0, 0, 0);

      let groundedCount = 0;
      const rVec = this._tmp1;
      const ptVel = this._tmp2;
      const wDir = this._tmp3;

      // 4-wheel steering: rear wheels counter-steer slightly at low speeds (real Apollo LRV feature!)
      const rearSteerRatio = clamp(1.0 - this.speed / 14.0, 0, 1) * -0.35;

      // ---- 1. Evaluate all 4 independent suspension wheels ----
      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i];
        const m = w.mount;

        // World position of upper chassis mount
        w.worldMountPos[0] = this.pos[0] + right[0] * m.x + up[0] * m.y + fwd[0] * (-m.z);
        w.worldMountPos[1] = this.pos[1] + right[1] * m.x + up[1] * m.y + fwd[1] * (-m.z);
        w.worldMountPos[2] = this.pos[2] + right[2] * m.x + up[2] * m.y + fwd[2] * (-m.z);

        // Steering angle for this wheel
        w.steer = m.front ? this.steerAngle : this.steerAngle * rearSteerRatio;

        // Wheel ray cast downward along chassis -up to find terrain clearance
        const maxReach = SUSP_REST + WHEEL_RADIUS;
        const probeX = w.worldMountPos[0] - up[0] * SUSP_REST;
        const probeZ = w.worldMountPos[2] - up[2] * SUSP_REST;
        const groundY = getHeight(probeX, probeZ);
        getNormal(probeX, probeZ, w.contactNormal);

        // Project height difference along chassis up vector (works cleanly even on steep crater walls!)
        const upY = Math.max(0.25, up[1]);
        const distToGround = (w.worldMountPos[1] - groundY) / upY;
        const wasGrounded = w.grounded;

        if (distToGround < maxReach && up[1] > 0.15) {
          w.grounded = true;
          groundedCount++;
          const comp = clamp(maxReach - distToGround, 0, SUSP_REST - SUSP_MIN + 0.18);
          w.prevCompression = w.compression;
          w.compression = comp;
          w.suspLen = clamp(SUSP_REST - comp, SUSP_MIN, SUSP_REST);

          const compVel = (w.compression - w.prevCompression) / dt;

          // Progressive lunar suspension spring + bump-stop + velocity damper
          const travelFrac = clamp(comp / (SUSP_REST - SUSP_MIN), 0, 1.4);
          let fSpring = SUSP_K * comp * (1.0 + 2.4 * travelFrac * travelFrac);
          if (comp > SUSP_REST - SUSP_MIN) {
            // Hydraulic bump-stop absorbs huge jump touchdowns smoothly
            const over = comp - (SUSP_REST - SUSP_MIN);
            fSpring += over * 18000.0;
          }
          const fDamp = SUSP_C * compVel;
          const normalLoad = Math.max(0, fSpring + fDamp);
          w.load = normalLoad;

          // Record touchdown impact velocity for dust shockwave & sound!
          if (!wasGrounded && compVel > 1.8) {
            w.justLandedVel = Math.max(w.justLandedVel, compVel);
            this.impactIntensity = Math.min(1.0, Math.max(this.impactIntensity, compVel / 14.0));
          }

          // Contact point in world space
          Vec3.addScaled(w.worldHubPos, w.worldMountPos, up, -w.suspLen);
          Vec3.set(w.contactPos, w.worldHubPos[0], groundY, w.worldHubPos[2]);

          // Apply suspension normal force along blended ground normal & chassis up
          const fnX = up[0] * 0.55 + w.contactNormal[0] * 0.45;
          const fnY = up[1] * 0.55 + w.contactNormal[1] * 0.45;
          const fnZ = up[2] * 0.55 + w.contactNormal[2] * 0.45;
          const fnL = Math.hypot(fnX, fnY, fnZ) || 1;
          const fx = (fnX / fnL) * normalLoad;
          const fy = (fnY / fnL) * normalLoad;
          const fz = (fnZ / fnL) * normalLoad;

          force[0] += fx; force[1] += fy; force[2] += fz;

          // Leverage arm from CoG to contact patch (slightly raised to prevent excessive rollover on high-speed lunar turns!)
          rVec[0] = w.contactPos[0] - this.pos[0];
          rVec[1] = (w.contactPos[1] - this.pos[1]) * 0.65;
          rVec[2] = w.contactPos[2] - this.pos[2];
          torque[0] += rVec[1] * fz - rVec[2] * fy;
          torque[1] += rVec[2] * fx - rVec[0] * fz;
          torque[2] += rVec[0] * fy - rVec[1] * fx;

          // Velocity of contact point: v + w x r
          ptVel[0] = this.vel[0] + (this.angVel[1] * rVec[2] - this.angVel[2] * rVec[1]);
          ptVel[1] = this.vel[1] + (this.angVel[2] * rVec[0] - this.angVel[0] * rVec[2]);
          ptVel[2] = this.vel[2] + (this.angVel[0] * rVec[1] - this.angVel[1] * rVec[0]);

          // Steered wheel forward & lateral vectors projected onto terrain slope
          const cs = Math.cos(w.steer), sn = Math.sin(w.steer);
          let wFwdX = fwd[0] * cs + right[0] * sn;
          let wFwdY = fwd[1] * cs + right[1] * sn;
          let wFwdZ = fwd[2] * cs + right[2] * sn;
          // Project onto ground normal plane
          const df = wFwdX * w.contactNormal[0] + wFwdY * w.contactNormal[1] + wFwdZ * w.contactNormal[2];
          wFwdX -= w.contactNormal[0] * df;
          wFwdY -= w.contactNormal[1] * df;
          wFwdZ -= w.contactNormal[2] * df;
          const wfl = Math.hypot(wFwdX, wFwdY, wFwdZ) || 1;
          wFwdX /= wfl; wFwdY /= wfl; wFwdZ /= wfl;

          // Lateral vector = cross(wFwd, contactNormal)
          let wLatX = wFwdY * w.contactNormal[2] - wFwdZ * w.contactNormal[1];
          let wLatY = wFwdZ * w.contactNormal[0] - wFwdX * w.contactNormal[2];
          let wLatZ = wFwdX * w.contactNormal[1] - wFwdY * w.contactNormal[0];
          const wll = Math.hypot(wLatX, wLatY, wLatZ) || 1;
          wLatX /= wll; wLatY /= wll; wLatZ /= wll;

          const vLong = ptVel[0] * wFwdX + ptVel[1] * wFwdY + ptVel[2] * wFwdZ;
          const vLat = ptVel[0] * wLatX + ptVel[1] * wLatY + ptVel[2] * wLatZ;

          // Effective tire grip (combines real lunar load + chevron grouser soil shear traction so the rover accelerates powerfully enough for epic jumps!)
          const effectiveGripBase = normalLoad + 360.0 * clamp(w.compression / 0.10, 0, 1);
          const maxSpeed = this.isBoosting ? 38.0 : 27.5; // m/s (~137 km/h boosted, ~99 km/h normal!)

          // Electric hub motor longitudinal drive / regenerative braking
          let fLong = 0;
          const throttle = input.throttle;
          if (input.handbrake && !m.front) {
            // Rear wheel lockup -> sweet low-gravity regolith drift!
            fLong = -clamp(vLong * 220, -effectiveGripBase * 0.9, effectiveGripBase * 0.9);
            w.spinVel *= Math.exp(-dt * 18.0);
          } else if (Math.abs(throttle) > 0.02) {
            const drivePower = this.isBoosting ? 1850.0 : 1220.0; // per wheel (4WD = up to 7400 N!)
            // Smooth torque taper near top speed
            const speedDir = throttle > 0 ? vLong : -vLong;
            const taper = clamp(1.0 - Math.max(0, speedDir - maxSpeed * 0.72) / (maxSpeed * 0.34), 0, 1);
            fLong = throttle * drivePower * taper;
            // Extra responsive braking when reversing against velocity
            if (throttle * vLong < -0.5) {
              fLong = throttle * 1650.0;
            }
            // Spin wheel slightly faster than ground speed under heavy torque -> realistic wheelspin rooster-tails!
            const targetSpin = vLong / WHEEL_RADIUS + throttle * (this.isBoosting ? 14.0 : 7.5);
            w.spinVel += (targetSpin - w.spinVel) * clamp(dt * 14.0, 0, 1);
          } else {
            // Gentle regolith rolling resistance
            fLong = -vLong * 18.0;
            w.spinVel += (vLong / WHEEL_RADIUS - w.spinVel) * clamp(dt * 16.0, 0, 1);
          }

          // Lateral tire friction (low-gravity lunar power-sliding!)
          const latGripScale = (input.handbrake && !m.front) ? 0.32 : 1.18;
          let fLat = -vLat * 540.0 * latGripScale;

          // Friction ellipse clamp
          const maxForce = effectiveGripBase * (input.handbrake && !m.front ? 0.65 : 1.38);
          const fTotal = Math.hypot(fLong, fLat);
          if (fTotal > maxForce && fTotal > 1e-4) {
            const s = maxForce / fTotal;
            fLong *= s;
            fLat *= s;
          }

          const tFx = wFwdX * fLong + wLatX * fLat;
          const tFy = wFwdY * fLong + wLatY * fLat;
          const tFz = wFwdZ * fLong + wLatZ * fLat;

          force[0] += tFx; force[1] += tFy; force[2] += tFz;

          // Tire torque applied slightly nearer CoG height to keep rover fun & controllable during aggressive lunar drifts
          const trY = rVec[1] * 0.38;
          torque[0] += trY * tFz - rVec[2] * tFy;
          torque[1] += rVec[2] * tFx - rVec[0] * tFz;
          torque[2] += rVec[0] * tFy - trY * tFx;

          w.slipSpeed = Math.hypot(w.spinVel * WHEEL_RADIUS - vLong, vLat);
          w.skidRatio = clamp(w.slipSpeed / 8.0, 0, 1.5);
        } else {
          // Airborne wheel extends smoothly toward full droop
          w.grounded = false;
          w.load = 0;
          w.prevCompression = w.compression;
          w.compression = 0;
          w.suspLen += (SUSP_REST - w.suspLen) * clamp(dt * 12.0, 0, 1);
          Vec3.addScaled(w.worldHubPos, w.worldMountPos, up, -w.suspLen);
          w.slipSpeed = 0;
          w.skidRatio = 0;
          // Free-spinning wheels respond slightly to throttle even in mid-air
          if (Math.abs(input.throttle) > 0.05) {
            w.spinVel += input.throttle * 18.0 * dt;
            w.spinVel = clamp(w.spinVel, -90, 90);
          } else {
            w.spinVel *= Math.exp(-dt * 1.4);
          }
        }

        // Advance wheel visual rotation
        w.spinAngle += w.spinVel * dt;
      }

      this.groundedCount = groundedCount;

      // ---- 2. Airborne Reaction-Wheel / Cold-Gas RCS Attitude Control ----
      if (groundedCount === 0) {
        // W/S pitches nose down/up; A/D rolls/yaws smoothly so players can stick huge lunar jumps!
        const pitchCmd = input.throttle; // W (+1) pitches nose slightly down for landing slope matching; S (-1) noses up
        const rollCmd = -input.steer;    // A/D rolls/corrects tilt

        if (Math.abs(pitchCmd) > 0.05) {
          const pT = -pitchCmd * 260.0;
          torque[0] += right[0] * pT;
          torque[1] += right[1] * pT;
          torque[2] += right[2] * pT;
          // Emit visible cold-gas RCS puffs from nose/tail nozzles!
          if (Math.random() < 0.45) {
            this.rcsActive.push({
              localPos: pitchCmd > 0 ? [-0.64, 0.36, -1.28] : [-0.64, 0.52, 1.28],
              localDir: [0, 1, 0],
            });
            this.rcsActive.push({
              localPos: pitchCmd > 0 ? [0.64, 0.36, -1.28] : [0.64, 0.52, 1.28],
              localDir: [0, 1, 0],
            });
          }
        }
        if (Math.abs(rollCmd) > 0.05) {
          const rT = rollCmd * 210.0;
          const yT = -input.steer * 130.0;
          torque[0] += fwd[0] * rT + up[0] * yT;
          torque[1] += fwd[1] * rT + up[1] * yT;
          torque[2] += fwd[2] * rT + up[2] * yT;
          if (Math.random() < 0.4) {
            const side = rollCmd > 0 ? 0.64 : -0.64;
            this.rcsActive.push({ localPos: [side, 0.36, -1.28], localDir: [0, 1, 0] });
          }
        }
        // Gentle automatic reaction-wheel damping keeps jumps graceful rather than chaotic tumbling
        torque[0] -= this.angVel[0] * 140.0;
        torque[1] -= this.angVel[1] * 180.0;
        torque[2] -= this.angVel[2] * 140.0;
      } else {
        // Subtle angular stabilization while grounded
        torque[0] -= this.angVel[0] * 160.0;
        torque[1] -= this.angVel[1] * 210.0;
        torque[2] -= this.angVel[2] * 160.0;
      }

      // ---- 3. Chassis Belly & Roll-Cage Ground Contact (prevents clipping if flipped or bottomed out) ----
      for (let i = 0; i < BODY_COLLIDERS.length; i++) {
        const c = BODY_COLLIDERS[i];
        const wx = this.pos[0] + right[0] * c[0] + up[0] * c[1] + fwd[0] * (-c[2]);
        const wy = this.pos[1] + right[1] * c[0] + up[1] * c[1] + fwd[1] * (-c[2]);
        const wz = this.pos[2] + right[2] * c[0] + up[2] * c[1] + fwd[2] * (-c[2]);
        const gy = getHeight(wx, wz);
        if (wy < gy + 0.06) {
          const pen = gy + 0.06 - wy;
          getNormal(wx, wz, wDir);
          rVec[0] = wx - this.pos[0];
          rVec[1] = wy - this.pos[1];
          rVec[2] = wz - this.pos[2];
          ptVel[0] = this.vel[0] + (this.angVel[1] * rVec[2] - this.angVel[2] * rVec[1]);
          ptVel[1] = this.vel[1] + (this.angVel[2] * rVec[0] - this.angVel[0] * rVec[2]);
          ptVel[2] = this.vel[2] + (this.angVel[0] * rVec[1] - this.angVel[1] * rVec[0]);
          const vn = Vec3.dot(ptVel, wDir);
          const fn = Math.max(0, pen * 16000.0 - vn * 1400.0);
          force[0] += wDir[0] * fn - ptVel[0] * 180.0;
          force[1] += wDir[1] * fn - ptVel[1] * 180.0;
          force[2] += wDir[2] * fn - ptVel[2] * 180.0;
          torque[0] += (rVec[1] * wDir[2] - rVec[2] * wDir[1]) * fn;
          torque[1] += (rVec[2] * wDir[0] - rVec[0] * wDir[2]) * fn;
          torque[2] += (rVec[0] * wDir[1] - rVec[1] * wDir[0]) * fn;
          if (vn < -3.0) {
            this.impactIntensity = Math.min(1.0, Math.max(this.impactIntensity, -vn / 12.0));
          }
        }
      }

      // ---- 4. Boulder & Lander Base Collisions ----
      const roverColR = 1.45;
      if (rocks) {
        for (let i = 0; i < rocks.length; i++) {
          const rk = rocks[i];
          if (rk.colR < 0.42) continue; // Tiny pebbles roll right under wheels!
          const dx = this.pos[0] - rk.x;
          const dy = this.pos[1] - rk.y;
          const dz = this.pos[2] - rk.z;
          const sumR = roverColR + rk.colR;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < sumR * sumR && d2 > 1e-5) {
            const d = Math.sqrt(d2);
            const nx = dx / d, ny = dy / d, nz = dz / d;
            const pen = sumR - d;
            this.pos[0] += nx * pen * 0.65;
            this.pos[1] += Math.max(0, ny) * pen * 0.65;
            this.pos[2] += nz * pen * 0.65;
            const vn = this.vel[0] * nx + this.vel[1] * ny + this.vel[2] * nz;
            if (vn < 0) {
              const imp = -1.35 * vn;
              this.vel[0] += nx * imp;
              this.vel[1] += ny * imp;
              this.vel[2] += nz * imp;
              this.impactIntensity = Math.min(1.0, Math.max(this.impactIntensity, -vn / 10.0));
            }
          }
        }
      }

      // Lander descent stage cylinder collision
      {
        const dx = this.pos[0] - this.landerPos[0];
        const dz = this.pos[2] - this.landerPos[2];
        const landerR = 4.6 + roverColR;
        const d2 = dx * dx + dz * dz;
        if (d2 < landerR * landerR && this.pos[1] < this.landerPos[1] + 6.5) {
          const d = Math.sqrt(d2) || 1;
          const nx = dx / d, nz = dz / d;
          const pen = landerR - d;
          this.pos[0] += nx * pen;
          this.pos[2] += nz * pen;
          const vn = this.vel[0] * nx + this.vel[2] * nz;
          if (vn < 0) {
            this.vel[0] -= nx * vn * 1.3;
            this.vel[2] -= nz * vn * 1.3;
            this.impactIntensity = Math.min(1.0, Math.max(this.impactIntensity, -vn / 10.0));
          }
        }
      }

      // ---- 5. Integrate Linear & Angular Momentum (Symplectic Euler) ----
      const invM = 1.0 / ROVER_MASS;
      this.vel[0] += force[0] * invM * dt;
      this.vel[1] += force[1] * invM * dt;
      this.vel[2] += force[2] * invM * dt;

      // Subtle cap against extreme numerical blowup
      const spd = Vec3.len(this.vel);
      if (spd > 65.0) Vec3.scale(this.vel, this.vel, 65.0 / spd);

      this.pos[0] += this.vel[0] * dt;
      this.pos[1] += this.vel[1] * dt;
      this.pos[2] += this.vel[2] * dt;

      // Transform world torque -> local frame -> divide by inertia -> back to world
      const tLocalX = Vec3.dot(torque, right) * INERTIA_INV[0];
      const tLocalY = Vec3.dot(torque, up)    * INERTIA_INV[1];
      const tLocalZ = Vec3.dot(torque, fwd)   * INERTIA_INV[2];

      this.angVel[0] += (right[0] * tLocalX + up[0] * tLocalY + fwd[0] * tLocalZ) * dt;
      this.angVel[1] += (right[1] * tLocalX + up[1] * tLocalY + fwd[1] * tLocalZ) * dt;
      this.angVel[2] += (right[2] * tLocalX + up[2] * tLocalY + fwd[2] * tLocalZ) * dt;

      const wSpd = Vec3.len(this.angVel);
      if (wSpd > 6.0) Vec3.scale(this.angVel, this.angVel, 6.0 / wSpd);

      Quat.integrateWorldAngVel(this.quat, this.quat, this.angVel[0], this.angVel[1], this.angVel[2], dt);
    }

    _updateJumpTelemetry(dt) {
      const j = this.jump;
      if (j.bannerTimer > 0) j.bannerTimer = Math.max(0, j.bannerTimer - dt);

      if (this.groundedCount === 0 && this.altitude > 0.35) {
        if (!j.airborne) {
          j.airborne = true;
          j.airTime = 0;
          j.peakAlt = this.altitude;
          Vec3.copy(j.startPos, this.pos);
        } else {
          j.airTime += dt;
          if (this.altitude > j.peakAlt) j.peakAlt = this.altitude;
        }
      } else if (this.groundedCount >= 2 && j.airborne) {
        // Touchdown! Evaluate jump if it was meaningful (> 0.65s airtime)
        j.airborne = false;
        const dist = Math.hypot(this.pos[0] - j.startPos[0], this.pos[2] - j.startPos[2]);
        if (j.airTime > 0.65 && dist > 6.0) {
          j.lastDistance = dist;
          j.lastAirTime = j.airTime;
          j.lastPeakAlt = j.peakAlt;
          // Rate landing smoothness based on upright alignment and impact intensity
          const upright = this._up[1];
          if (upright > 0.92 && this.impactIntensity < 0.55) j.lastGrade = 'PERFECT TOUCHDOWN';
          else if (upright > 0.78) j.lastGrade = 'CLEAN LANDING';
          else j.lastGrade = 'ROUGH LANDING';
          j.bannerTimer = 4.2;
          if (dist > j.bestDistance) j.bestDistance = dist;
          if (j.airTime > j.bestAirTime) j.bestAirTime = j.airTime;
        }
      }
    }

    _emitDustAndTracks(dt, dustSystem, terrain) {
      if (!dustSystem) return;
      const right = this._right, up = this._up, fwd = this._fwd;
      this.getAxes(right, up, fwd);

      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i];
        if (!w.grounded) continue;

        const wheelSurfaceSpeed = Math.abs(w.spinVel * WHEEL_RADIUS);
        const motionEnergy = Math.max(wheelSurfaceSpeed, this.speed);

        // Stamp persistent rover tire track into lunar regolith!
        if (terrain && motionEnergy > 0.35) {
          const cs = Math.cos(w.steer), sn = Math.sin(w.steer);
          const dirX = fwd[0] * cs + right[0] * sn;
          const dirZ = fwd[2] * cs + right[2] * sn;
          const loadNorm = clamp(w.load / 650.0, 0.25, 1.3);
          terrain.stampTireTrack(w.contactPos[0], w.contactPos[2], dirX, dirZ, loadNorm);
        }

        // Massive radial ballistic regolith shockwave curtain on jump touchdown!
        if (w.justLandedVel > 2.2) {
          dustSystem.emitLandingBurst(w.contactPos, w.contactNormal, w.justLandedVel, this.vel);
        }

        // Authentic Apollo LRV Vacuum "Rooster Tail" Ballistic Plumes!
        if (motionEnergy > 1.2) {
          const cs = Math.cos(w.steer), sn = Math.sin(w.steer);
          const wFwd = [fwd[0] * cs + right[0] * sn, fwd[1] * cs + right[1] * sn, fwd[2] * cs + right[2] * sn];
          dustSystem.emitWheelRoosterTail(
            w.contactPos,
            w.contactNormal,
            wFwd,
            this.vel,
            w.spinVel * WHEEL_RADIUS,
            w.slipSpeed,
            w.load,
            dt
          );
        }
      }

      // Emit crisp cold-gas RCS puffs when using airborne attitude control
      for (let i = 0; i < this.rcsActive.length; i++) {
        const jet = this.rcsActive[i];
        const p = jet.localPos;
        const d = jet.localDir;
        const wp = [
          this.pos[0] + right[0] * p[0] + up[0] * p[1] + fwd[0] * (-p[2]),
          this.pos[1] + right[1] * p[0] + up[1] * p[1] + fwd[1] * (-p[2]),
          this.pos[2] + right[2] * p[0] + up[2] * p[1] + fwd[2] * (-p[2]),
        ];
        const wd = [
          right[0] * d[0] + up[0] * d[1] + fwd[0] * (-d[2]),
          right[1] * d[0] + up[1] * d[1] + fwd[1] * (-d[2]),
          right[2] * d[0] + up[2] * d[1] + fwd[2] * (-d[2]),
        ];
        dustSystem.emitRcsPuff(wp, wd, this.vel);
      }
    }

    // Build chassis world model matrix
    getChassisMatrix(out) {
      return Mat4.fromRTS(out, this.quat, this.pos, [1, 1, 1]);
    }

    // Build world model matrix for wheel i (with steering + spin + suspension offset)
    getWheelMatrix(i, out) {
      const w = this.wheels[i];
      const qSteer = Quat.create();
      const qSpin = Quat.create();
      const qComb = Quat.create();
      Quat.setFromAxisAngle(qSteer, 0, 1, 0, -w.steer);
      // Spin around wheel axle (+X) so forward motion (-Z) rotates top forward!
      Quat.setFromAxisAngle(qSpin, 1, 0, 0, -w.spinAngle);
      Quat.multiply(qComb, qSteer, qSpin);
      Quat.multiply(qComb, this.quat, qComb);
      return Mat4.fromRTS(out, qComb, w.worldHubPos, [1, 1, 1]);
    }
  }

  NS.Physics = {
    LUNAR_GRAVITY,
    WHEEL_RADIUS,
    LunarRoverPhysics,
  };
})(window.LunarSim);
