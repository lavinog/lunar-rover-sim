// Realistic 6-DOF Multi-Wheel (4x4 & 6x6) Lunar Vehicle Physics (g = 1.625 m/s^2)
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  const { clamp, Vec3, Quat, Mat4 } = NS.Math;
  const { getHeight, getNormal } = NS.Terrain;

  const LUNAR_GRAVITY = 1.625; // m/s^2

  class LunarRoverPhysics {
    constructor(landerPos, initialSpec) {
      this.landerPos = landerPos || [16, 0, -14];
      this.pos = Vec3.create(0, 0, 0);
      this.vel = Vec3.create(0, 0, 0);
      this.quat = Quat.create();
      this.angVel = Vec3.create(0, 0, 0);

      this.steerAngle = 0;
      this.boostEnergy = 1.0;
      this.isBoosting = false;
      this.throttleState = 0;
      this.brakeState = 0;
      this.handbrake = false;
      this.groundedCount = 0;
      this.speed = 0;
      this.forwardSpeed = 0;
      this.altitude = 0;
      this.impactIntensity = 0;
      this.regenLevel = 0; // 0..1 regenerative braking intensity for EV audio!
      this.rcsFiring = false;
      this.rcsActive = [];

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

      this._fwd = Vec3.create();
      this._right = Vec3.create();
      this._up = Vec3.create();
      this._force = Vec3.create();
      this._torque = Vec3.create();
      this._tmp1 = Vec3.create();
      this._tmp2 = Vec3.create();
      this._tmp3 = Vec3.create();

      this.wheels = [];
      this.trailer = null;
      this.spec = null;
      this.applyVehicleSpec(initialSpec, false);
    }

    _makeWheelState(m, suspRest) {
      return {
        mount: m,
        compression: 0,
        prevCompression: 0,
        suspLen: suspRest,
        grounded: false,
        contactPos: Vec3.create(),
        contactNormal: Vec3.create(0, 1, 0),
        worldHubPos: Vec3.create(),
        worldMountPos: Vec3.create(),
        spinAngle: 0,
        spinVel: 0,
        steer: 0,
        load: 0,
        sinkage: 0,
        slipSpeed: 0,
        skidRatio: 0,
        justLandedVel: 0,
      };
    }

    _resetTrailerBehindTractor() {
      if (!this.trailer) return;
      const tr = this.trailer;
      const tsp = tr.spec;
      const right = this._right, up = this._up, fwd = this._fwd;
      this.getAxes(right, up, fwd);

      const hTr = tsp.tractorHitchLocal;
      const hTl = tsp.trailerHitchLocal;
      // Place trailer aligned straight behind tractor so coupler matches tow ball exactly
      const dz = hTr[2] - hTl[2]; // positive distance behind tractor along +Z (i.e., -fwd)
      const tx = this.pos[0] - fwd[0] * dz;
      const tz = this.pos[2] - fwd[2] * dz;
      const gy = getHeight(tx, tz);
      const lift = tsp.suspRest + tsp.wheelRadius + 0.15;
      Vec3.set(tr.pos, tx, Math.max(this.pos[1], gy + lift), tz);
      Quat.copy(tr.quat, this.quat);
      Vec3.set(tr.vel, 0, 0, 0);
      Vec3.set(tr.angVel, 0, 0, 0);
      for (const w of tr.wheels) {
        w.compression = 0;
        w.prevCompression = 0;
        w.suspLen = tsp.suspRest;
        w.spinVel = 0;
        w.grounded = false;
        w.sinkage = 0;
        w.justLandedVel = 0;
      }
    }

    applyVehicleSpec(spec, keepPosition = true) {
      this.spec = spec;
      this.wheels = spec.mounts.map((m) => this._makeWheelState(m, spec.suspRest));

      if (spec.trailer) {
        const tsp = spec.trailer;
        this.trailer = {
          spec: tsp,
          pos: Vec3.create(),
          vel: Vec3.create(),
          quat: Quat.create(),
          angVel: Vec3.create(),
          wheels: tsp.mounts.map((m) => this._makeWheelState(m, tsp.suspRest)),
          getAxes(outR, outU, outF) {
            Vec3.set(outR, 1, 0, 0); Vec3.transformQuat(outR, outR, this.quat);
            Vec3.set(outU, 0, 1, 0); Vec3.transformQuat(outU, outU, this.quat);
            Vec3.set(outF, 0, 0, -1); Vec3.transformQuat(outF, outF, this.quat);
          },
          getChassisMatrix(out) {
            return Mat4.fromRTS(out, this.quat, this.pos, [1, 1, 1]);
          },
          getWheelMatrix(i, out) {
            const w = this.wheels[i];
            const qSpin = Quat.create();
            const qComb = Quat.create();
            Quat.setFromAxisAngle(qSpin, 1, 0, 0, -w.spinAngle);
            Quat.multiply(qComb, this.quat, qSpin);
            return Mat4.fromRTS(out, qComb, w.worldHubPos, [1, 1, 1]);
          },
        };
      } else {
        this.trailer = null;
      }

      if (keepPosition) {
        this.reset(true);
      } else {
        this.reset(false);
      }
    }

    teleport(wx, wz) {
      const gy = getHeight(wx, wz);
      const lift = (this.spec ? this.spec.suspRest + this.spec.wheelRadius : 1.2) + 0.45;
      Vec3.set(this.pos, wx, gy + lift, wz);
      Vec3.set(this.vel, 0, 0, 0);
      Vec3.set(this.angVel, 0, 0, 0);
      this.getAxes(this._right, this._up, this._fwd);
      const yaw = Math.atan2(-this._fwd[0], -this._fwd[2]);
      Quat.setFromAxisAngle(this.quat, 0, 1, 0, yaw);
      this.jump.airborne = false;
      this.jump.airTime = 0;
      for (const w of this.wheels) {
        w.compression = 0;
        w.prevCompression = 0;
        w.suspLen = this.spec.suspRest;
        w.spinVel = 0;
        w.grounded = false;
        w.sinkage = 0;
      }
      this._resetTrailerBehindTractor();
    }

    reset(uprightOnly = false) {
      const lift = (this.spec ? this.spec.suspRest + this.spec.wheelRadius : 1.15) + 0.25;
      if (uprightOnly) {
        const groundY = getHeight(this.pos[0], this.pos[2]);
        this.pos[1] = Math.max(this.pos[1], groundY + lift + 0.25);
        this.getAxes(this._right, this._up, this._fwd);
        const yaw = Math.atan2(-this._fwd[0], -this._fwd[2]);
        Quat.setFromAxisAngle(this.quat, 0, 1, 0, yaw);
        Vec3.scale(this.vel, this.vel, 0.2);
        Vec3.set(this.angVel, 0, 0, 0);
      } else {
        const sx = 0, sz = 0;
        const sy = getHeight(sx, sz) + lift;
        Vec3.set(this.pos, sx, sy, sz);
        Vec3.set(this.vel, 0, 0, 0);
        Quat.identity(this.quat);
        Vec3.set(this.angVel, 0, 0, 0);
        this.boostEnergy = 1.0;
      }
      this.jump.airborne = false;
      for (const w of this.wheels) {
        w.compression = 0;
        w.prevCompression = 0;
        w.suspLen = this.spec ? this.spec.suspRest : 0.68;
        w.spinVel = 0;
        w.grounded = false;
        w.sinkage = 0;
      }
      this._resetTrailerBehindTractor();
    }

    getAxes(outRight, outUp, outFwd) {
      Vec3.set(outRight, 1, 0, 0); Vec3.transformQuat(outRight, outRight, this.quat);
      Vec3.set(outUp, 0, 1, 0);    Vec3.transformQuat(outUp, outUp, this.quat);
      Vec3.set(outFwd, 0, 0, -1);  Vec3.transformQuat(outFwd, outFwd, this.quat);
    }

    update(dt, input, rocks, dustSystem, terrain, vehicleId) {
      const clampedDt = Math.min(dt, 0.05);
      const subSteps = 4;
      const h = clampedDt / subSteps;
      const sp = this.spec;

      this.impactIntensity *= Math.exp(-clampedDt * 8.0);
      this.rcsActive.length = 0;
      this.rcsFiring = false;

      // Speed-sensitive steering tailored per vehicle
      const speedFactor = clamp(this.speed / sp.maxSpeed, 0, 1);
      const maxSteer = sp.maxSteer * (1.0 - speedFactor * 0.56);
      const targetSteer = input.steer * maxSteer;
      const steerRate = 5.6;
      this.steerAngle += clamp(targetSteer - this.steerAngle, -steerRate * clampedDt, steerRate * clampedDt);

      // Overdrive / Boost capacitor
      const wantBoost = input.boost && Math.abs(input.throttle) > 0.1 && this.boostEnergy > 0.04;
      this.isBoosting = wantBoost;
      if (wantBoost) {
        this.boostEnergy = clamp(this.boostEnergy - clampedDt * 0.22, 0, 1);
      } else {
        this.boostEnergy = clamp(this.boostEnergy + clampedDt * 0.15, 0, 1);
      }
      this.throttleState = input.throttle;
      this.brakeState = input.brake;
      this.handbrake = input.handbrake;

      // Track regenerative braking intensity (when opposing motion on ground)
      const isRegen = this.groundedCount > 0 && input.throttle * this.forwardSpeed < -0.8;
      this.regenLevel += ((isRegen ? clamp(this.speed / 16.0, 0.2, 1.0) : 0) - this.regenLevel) * clamp(clampedDt * 10, 0, 1);

      for (let i = 0; i < this.wheels.length; i++) this.wheels[i].justLandedVel = 0;
      if (this.trailer) {
        for (let i = 0; i < this.trailer.wheels.length; i++) this.trailer.wheels[i].justLandedVel = 0;
      }

      for (let s = 0; s < subSteps; s++) {
        this._stepSub(h, input, rocks, vehicleId);
      }

      const groundBelow = getHeight(this.pos[0], this.pos[2]);
      const clearance = sp.suspRest + sp.wheelRadius - 0.28;
      this.altitude = Math.max(0, this.pos[1] - groundBelow - clearance);
      this.speed = Vec3.len(this.vel);
      this.getAxes(this._right, this._up, this._fwd);
      this.forwardSpeed = Vec3.dot(this.vel, this._fwd);

      this._updateJumpTelemetry(clampedDt);
      this._emitDustAndTracks(clampedDt, dustSystem, terrain, vehicleId);
    }

    _stepSub(dt, input, rocks, vehicleId) {
      const sp = this.spec;
      const right = this._right;
      const up = this._up;
      const fwd = this._fwd;
      this.getAxes(right, up, fwd);

      const force = this._force;
      const torque = this._torque;
      Vec3.set(force, 0, -sp.mass * LUNAR_GRAVITY, 0);
      Vec3.set(torque, 0, 0, 0);

      let groundedCount = 0;
      const rVec = this._tmp1;
      const ptVel = this._tmp2;
      const wDir = this._tmp3;

      const rearSteerRatio = clamp(1.0 - this.speed / 15.0, 0, 1) * -0.34;
      const maxReach = sp.suspRest + sp.wheelRadius;
      const maxTravel = sp.suspRest - sp.suspMin;
      const nWheels = this.wheels.length;

      // ---- 1. Evaluate all independent suspension wheels (4 or 6 wheels!) ----
      for (let i = 0; i < nWheels; i++) {
        const w = this.wheels[i];
        const m = w.mount;

        w.worldMountPos[0] = this.pos[0] + right[0] * m.x + up[0] * m.y + fwd[0] * (-m.z);
        w.worldMountPos[1] = this.pos[1] + right[1] * m.x + up[1] * m.y + fwd[1] * (-m.z);
        w.worldMountPos[2] = this.pos[2] + right[2] * m.x + up[2] * m.y + fwd[2] * (-m.z);

        // Front steers forward, middle fixed (0), rear counter-steers smoothly at low speed
        w.steer = m.steerMode === 1 ? this.steerAngle : (m.steerMode === -1 ? this.steerAngle * rearSteerRatio : 0);

        const probeX = w.worldMountPos[0] - up[0] * sp.suspRest;
        const probeZ = w.worldMountPos[2] - up[2] * sp.suspRest;
        const groundY = getHeight(probeX, probeZ);
        getNormal(probeX, probeZ, w.contactNormal);

        const upY = Math.max(0.25, up[1]);
        const maxSink = sp.wheelRadius * 0.28;
        const distToSurface = (w.worldMountPos[1] - groundY) / upY;
        const wasGrounded = w.grounded;

        if (distToSurface < maxReach + 0.02 && up[1] > 0.15) {
          w.grounded = true;
          groundedCount++;

          // Bekker lunar regolith sinkage: wheels physically submerge 14%-28% of radius into loose top dust!
          // Sinks slightly deeper under heavy suspension load, wheelspin digging, or jump touchdown!
          const loadSink = clamp(w.load / (sp.mass * 2.2), 0, 1.2) * (sp.wheelRadius * 0.11);
          const slipDig = clamp(w.skidRatio * 0.032, 0, 0.042);
          const targetSink = clamp(sp.wheelRadius * 0.155 + loadSink + slipDig, sp.wheelRadius * 0.13, maxSink);
          w.sinkage += (targetSink - w.sinkage) * clamp(dt * 14.0, 0, 1);

          // Suspension reacts against compacted sub-regolith at (groundY - w.sinkage) so tire physically submerges!
          const distToCompacted = (w.worldMountPos[1] - (groundY - w.sinkage)) / upY;
          const comp = clamp(maxReach - distToCompacted, 0, maxTravel + 0.18);
          w.prevCompression = w.compression;
          w.compression = comp;
          w.suspLen = clamp(sp.suspRest - comp, sp.suspMin, sp.suspRest);

          const compVel = (w.compression - w.prevCompression) / dt;
          const travelFrac = clamp(comp / maxTravel, 0, 1.4);
          let fSpring = sp.suspK * comp * (1.0 + 2.5 * travelFrac * travelFrac);
          if (comp > maxTravel) {
            fSpring += (comp - maxTravel) * 22000.0;
          }
          const fDamp = sp.suspC * compVel;
          const normalLoad = Math.max(0, fSpring + fDamp);
          w.load = normalLoad;

          if (!wasGrounded && compVel > 1.8) {
            w.justLandedVel = Math.max(w.justLandedVel, compVel);
            // Hard landing plunges wheel deeper into fluffy regolith momentarily
            w.sinkage = Math.min(maxSink, w.sinkage + clamp(compVel * 0.012, 0, 0.09));
            this.impactIntensity = Math.min(1.0, Math.max(this.impactIntensity, compVel / 14.0));
          }

          Vec3.addScaled(w.worldHubPos, w.worldMountPos, up, -w.suspLen);
          // Clamp hub so bottom of tire visibly submerges by w.sinkage into rendered terrain surface
          const minHubY = groundY + sp.wheelRadius - maxSink;
          const maxHubY = groundY + sp.wheelRadius - w.sinkage * 0.85;
          if (w.worldHubPos[1] > maxHubY) w.worldHubPos[1] = maxHubY;
          if (w.worldHubPos[1] < minHubY) w.worldHubPos[1] = minHubY;
          Vec3.set(w.contactPos, w.worldHubPos[0], groundY, w.worldHubPos[2]);

          const fnX = up[0] * 0.55 + w.contactNormal[0] * 0.45;
          const fnY = up[1] * 0.55 + w.contactNormal[1] * 0.45;
          const fnZ = up[2] * 0.55 + w.contactNormal[2] * 0.45;
          const fnL = Math.hypot(fnX, fnY, fnZ) || 1;
          const fx = (fnX / fnL) * normalLoad;
          const fy = (fnY / fnL) * normalLoad;
          const fz = (fnZ / fnL) * normalLoad;

          force[0] += fx; force[1] += fy; force[2] += fz;

          rVec[0] = w.contactPos[0] - this.pos[0];
          rVec[1] = (w.contactPos[1] - this.pos[1]) * 0.62;
          rVec[2] = w.contactPos[2] - this.pos[2];
          torque[0] += rVec[1] * fz - rVec[2] * fy;
          torque[1] += rVec[2] * fx - rVec[0] * fz;
          torque[2] += rVec[0] * fy - rVec[1] * fx;

          ptVel[0] = this.vel[0] + (this.angVel[1] * rVec[2] - this.angVel[2] * rVec[1]);
          ptVel[1] = this.vel[1] + (this.angVel[2] * rVec[0] - this.angVel[0] * rVec[2]);
          ptVel[2] = this.vel[2] + (this.angVel[0] * rVec[1] - this.angVel[1] * rVec[0]);

          const cs = Math.cos(w.steer), sn = Math.sin(w.steer);
          let wFwdX = fwd[0] * cs + right[0] * sn;
          let wFwdY = fwd[1] * cs + right[1] * sn;
          let wFwdZ = fwd[2] * cs + right[2] * sn;
          const df = wFwdX * w.contactNormal[0] + wFwdY * w.contactNormal[1] + wFwdZ * w.contactNormal[2];
          wFwdX -= w.contactNormal[0] * df;
          wFwdY -= w.contactNormal[1] * df;
          wFwdZ -= w.contactNormal[2] * df;
          const wfl = Math.hypot(wFwdX, wFwdY, wFwdZ) || 1;
          wFwdX /= wfl; wFwdY /= wfl; wFwdZ /= wfl;

          let wLatX = wFwdY * w.contactNormal[2] - wFwdZ * w.contactNormal[1];
          let wLatY = wFwdZ * w.contactNormal[0] - wFwdX * w.contactNormal[2];
          let wLatZ = wFwdX * w.contactNormal[1] - wFwdY * w.contactNormal[0];
          const wll = Math.hypot(wLatX, wLatY, wLatZ) || 1;
          wLatX /= wll; wLatY /= wll; wLatZ /= wll;

          const vLong = ptVel[0] * wFwdX + ptVel[1] * wFwdY + ptVel[2] * wFwdZ;
          const vLat = ptVel[0] * wLatX + ptVel[1] * wLatY + ptVel[2] * wLatZ;

          const effectiveGripBase = normalLoad + (sp.mass * 0.92) * clamp(w.compression / 0.09, 0, 1);
          const maxSpeed = this.isBoosting ? sp.boostSpeed : sp.maxSpeed;
          const isRearAxle = m.steerMode === -1;

          let fLong = 0;
          const throttle = input.throttle;
          if (input.handbrake && isRearAxle) {
            fLong = -clamp(vLong * 260, -effectiveGripBase * 0.95, effectiveGripBase * 0.95);
            w.spinVel *= Math.exp(-dt * 18.0);
          } else if (Math.abs(throttle) > 0.02) {
            const drivePower = this.isBoosting ? sp.boostPower : sp.drivePower;
            const speedDir = throttle > 0 ? vLong : -vLong;
            const taper = clamp(1.0 - Math.max(0, speedDir - maxSpeed * 0.72) / (maxSpeed * 0.34), 0, 1);
            fLong = throttle * drivePower * taper;
            if (throttle * vLong < -0.5) {
              fLong = throttle * (sp.drivePower * 1.45);
            }
            const targetSpin = vLong / sp.wheelRadius + throttle * (this.isBoosting ? 15.0 : 8.0);
            w.spinVel += (targetSpin - w.spinVel) * clamp(dt * 14.0, 0, 1);
          } else {
            fLong = -vLong * 18.0;
            w.spinVel += (vLong / sp.wheelRadius - w.spinVel) * clamp(dt * 16.0, 0, 1);
          }

          const latGripScale = (input.handbrake && isRearAxle) ? 0.32 : 1.24;
          let fLat = -vLat * (sp.mass * 1.32) * latGripScale;

          const maxForce = effectiveGripBase * (input.handbrake && isRearAxle ? 0.65 : 1.44);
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

          const trY = rVec[1] * 0.36;
          torque[0] += trY * tFz - rVec[2] * tFy;
          torque[1] += rVec[2] * tFx - rVec[0] * tFz;
          torque[2] += rVec[0] * tFy - trY * tFx;

          w.slipSpeed = Math.hypot(w.spinVel * sp.wheelRadius - vLong, vLat);
          w.skidRatio = clamp(w.slipSpeed / 8.0, 0, 1.5);
        } else {
          w.grounded = false;
          w.load = 0;
          w.sinkage *= Math.exp(-dt * 12.0);
          w.prevCompression = w.compression;
          w.compression = 0;
          w.suspLen += (sp.suspRest - w.suspLen) * clamp(dt * 12.0, 0, 1);
          Vec3.addScaled(w.worldHubPos, w.worldMountPos, up, -w.suspLen);
          w.slipSpeed = 0;
          w.skidRatio = 0;
          if (Math.abs(input.throttle) > 0.05) {
            w.spinVel += input.throttle * 20.0 * dt;
            w.spinVel = clamp(w.spinVel, -110, 110);
          } else {
            w.spinVel *= Math.exp(-dt * 1.4);
          }
        }
        w.spinAngle += w.spinVel * dt;
      }

      this.groundedCount = groundedCount;

      // Tesla Roadster SpaceX Cold-Gas Booster Thrusters while boosting!
      if (vehicleId === 'roadster' && this.isBoosting && input.throttle > 0.2) {
        const thrust = 1800.0;
        force[0] += fwd[0] * thrust;
        force[1] += fwd[1] * thrust;
        force[2] += fwd[2] * thrust;
        if (Math.random() < 0.75) {
          this.rcsActive.push({ localPos: [-0.18, 0.42, 2.30], localDir: [0, 0, 1] });
          this.rcsActive.push({ localPos: [ 0.18, 0.42, 2.30], localDir: [0, 0, 1] });
        }
      }

      // ---- 2. Full 6-DOF Cold-Gas RCS Thruster System ----
      // Controls:
      //   W / S (airborne): Forward / Backward linear RCS thrust
      //   A / D (airborne): Yaw turning Left / Right
      //   Q / E (anytime) : Roll Left / Right
      //   I / K (anytime) : Pitch Forward (nose down) / Pitch Back (nose up)
      //   U / J (anytime) : Vertical RCS Thrust Up / Down
      const massRatio = sp.mass / 420.0;
      const pitchCmd = input.pitch || 0;
      const rollCmd  = input.roll  || 0;
      const vertCmd  = input.vert  || 0;

      // Vertical RCS Thrust (U = Up, J = Down) — works anytime so you can jet-hop, hover-land, or push down!
      if (Math.abs(vertCmd) > 0.05) {
        this.rcsFiring = true;
        // ~2.75x lunar gravity vertical acceleration (strong enough for smooth lunar hover & boost-hops!)
        const vThrust = vertCmd * sp.mass * (LUNAR_GRAVITY * 2.75);
        // Apply along vehicle local up (blended 35% world up when mostly upright for intuitive lift)
        const dirX = up[0] * 0.65;
        const dirY = up[1] * 0.65 + (up[1] > 0.2 ? 0.35 : 0);
        const dirZ = up[2] * 0.65;
        const dl = Math.hypot(dirX, dirY, dirZ) || 1;
        force[0] += (dirX / dl) * vThrust;
        force[1] += (dirY / dl) * vThrust;
        force[2] += (dirZ / dl) * vThrust;
        if (Math.random() < 0.65) {
          const jetDirY = vertCmd > 0 ? -1 : 1; // Upward thrust fires jets downward!
          const jetY = vertCmd > 0 ? 0.05 : 0.75;
          this.rcsActive.push({ localPos: [-0.68, jetY, -1.25], localDir: [0, jetDirY, 0] });
          this.rcsActive.push({ localPos: [ 0.68, jetY, -1.25], localDir: [0, jetDirY, 0] });
          this.rcsActive.push({ localPos: [-0.68, jetY,  1.25], localDir: [0, jetDirY, 0] });
          this.rcsActive.push({ localPos: [ 0.68, jetY,  1.25], localDir: [0, jetDirY, 0] });
        }
      }

      // Pitch Forward/Back (I = nose down, K = nose up) — works airborne or to wheelie/stabilize!
      if (Math.abs(pitchCmd) > 0.05) {
        this.rcsFiring = true;
        const pT = -pitchCmd * 460.0 * massRatio;
        torque[0] += right[0] * pT;
        torque[1] += right[1] * pT;
        torque[2] += right[2] * pT;
        if (Math.random() < 0.55) {
          // Pitch forward (nose down) fires upward jets on nose & downward jets on tail
          const noseDir = pitchCmd > 0 ? 1 : -1;
          this.rcsActive.push({ localPos: [-0.62, 0.38, -1.35], localDir: [0, noseDir, 0] });
          this.rcsActive.push({ localPos: [ 0.62, 0.38, -1.35], localDir: [0, noseDir, 0] });
          this.rcsActive.push({ localPos: [-0.62, 0.48,  1.35], localDir: [0, -noseDir, 0] });
          this.rcsActive.push({ localPos: [ 0.62, 0.48,  1.35], localDir: [0, -noseDir, 0] });
        }
      }

      // Roll Left/Right (Q = roll left, E = roll right) — works airborne or to self-right!
      if (Math.abs(rollCmd) > 0.05) {
        this.rcsFiring = true;
        const rT = rollCmd * 420.0 * massRatio;
        torque[0] += fwd[0] * rT;
        torque[1] += fwd[1] * rT;
        torque[2] += fwd[2] * rT;
        if (Math.random() < 0.55) {
          const rightDir = rollCmd > 0 ? 1 : -1;
          this.rcsActive.push({ localPos: [ 0.78, 0.40, 0.0], localDir: [0, rightDir, 0] });
          this.rcsActive.push({ localPos: [-0.78, 0.40, 0.0], localDir: [0, -rightDir, 0] });
        }
      }

      // Airborne W/S = Linear Forward/Back RCS Thrust & A/D = Yaw Turning RCS!
      if (groundedCount === 0) {
        if (Math.abs(input.throttle) > 0.05) {
          this.rcsFiring = true;
          const linThrust = input.throttle * sp.mass * (this.isBoosting ? 5.2 : 3.2);
          force[0] += fwd[0] * linThrust;
          force[1] += fwd[1] * linThrust;
          force[2] += fwd[2] * linThrust;
          if (Math.random() < 0.55) {
            const zPos = input.throttle > 0 ? 1.45 : -1.45;
            const zDir = input.throttle > 0 ? 1 : -1; // Forward thrust fires rear jets (+Z)!
            this.rcsActive.push({ localPos: [-0.52, 0.42, zPos], localDir: [0, 0, zDir] });
            this.rcsActive.push({ localPos: [ 0.52, 0.42, zPos], localDir: [0, 0, zDir] });
          }
        }
        if (Math.abs(input.steer) > 0.05) {
          this.rcsFiring = true;
          // A (-1) yaws left (+up), D (+1) yaws right (-up)
          const yT = -input.steer * 390.0 * massRatio;
          torque[0] += up[0] * yT;
          torque[1] += up[1] * yT;
          torque[2] += up[2] * yT;
          if (Math.random() < 0.55) {
            const sideDir = input.steer > 0 ? -1 : 1;
            this.rcsActive.push({ localPos: [sideDir * 0.65, 0.40, -1.30], localDir: [sideDir, 0, 0] });
            this.rcsActive.push({ localPos: [-sideDir * 0.65, 0.45, 1.30], localDir: [-sideDir, 0, 0] });
          }
        }
        // Gentle automatic reaction-wheel damping keeps flight smooth & controllable
        torque[0] -= this.angVel[0] * 145.0 * massRatio;
        torque[1] -= this.angVel[1] * 185.0 * massRatio;
        torque[2] -= this.angVel[2] * 145.0 * massRatio;
      } else {
        torque[0] -= this.angVel[0] * 165.0 * massRatio;
        torque[1] -= this.angVel[1] * 220.0 * massRatio;
        torque[2] -= this.angVel[2] * 165.0 * massRatio;
      }

      // ---- 3. Chassis Belly & Roof Colliders ----
      const cols = sp.bodyColliders;
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i];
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
          const fn = Math.max(0, pen * 17000.0 * massRatio - vn * 1450.0 * massRatio);
          force[0] += wDir[0] * fn - ptVel[0] * 180.0 * massRatio;
          force[1] += wDir[1] * fn - ptVel[1] * 180.0 * massRatio;
          force[2] += wDir[2] * fn - ptVel[2] * 180.0 * massRatio;
          torque[0] += (rVec[1] * wDir[2] - rVec[2] * wDir[1]) * fn;
          torque[1] += (rVec[2] * wDir[0] - rVec[0] * wDir[2]) * fn;
          torque[2] += (rVec[0] * wDir[1] - rVec[1] * wDir[0]) * fn;
          if (vn < -3.0) {
            this.impactIntensity = Math.min(1.0, Math.max(this.impactIntensity, -vn / 12.0));
          }
        }
      }

      // ---- 4. Boulder & Lander Collisions ----
      const roverColR = sp.colRadius;
      if (rocks) {
        for (let i = 0; i < rocks.length; i++) {
          const rk = rocks[i];
          if (rk.colR < 0.42) continue;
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

      {
        const dx = this.pos[0] - this.landerPos[0];
        const dz = this.pos[2] - this.landerPos[2];
        const landerR = 4.6 + roverColR;
        const d2 = dx * dx + dz * dz;
        if (d2 < landerR * landerR && this.pos[1] < this.landerPos[1] + 6.8) {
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

      // ---- 4B. Articulated 4-Wheel Cargo Trailer 6-DOF Physics & Ball-Hitch Joint ----
      if (this.trailer) {
        this._stepTrailerSub(dt, right, up, fwd, force, torque);
      }

      // ---- 5. Integrate Linear & Angular Momentum ----
      const invM = 1.0 / sp.mass;
      this.vel[0] += force[0] * invM * dt;
      this.vel[1] += force[1] * invM * dt;
      this.vel[2] += force[2] * invM * dt;

      const spd = Vec3.len(this.vel);
      if (spd > 80.0) Vec3.scale(this.vel, this.vel, 80.0 / spd);

      this.pos[0] += this.vel[0] * dt;
      this.pos[1] += this.vel[1] * dt;
      this.pos[2] += this.vel[2] * dt;

      const iInv = sp.inertiaInv;
      const tLocalX = Vec3.dot(torque, right) * iInv[0];
      const tLocalY = Vec3.dot(torque, up)    * iInv[1];
      const tLocalZ = Vec3.dot(torque, fwd)   * iInv[2];

      this.angVel[0] += (right[0] * tLocalX + up[0] * tLocalY + fwd[0] * tLocalZ) * dt;
      this.angVel[1] += (right[1] * tLocalX + up[1] * tLocalY + fwd[1] * tLocalZ) * dt;
      this.angVel[2] += (right[2] * tLocalX + up[2] * tLocalY + fwd[2] * tLocalZ) * dt;

      const wSpd = Vec3.len(this.angVel);
      if (wSpd > 6.5) Vec3.scale(this.angVel, this.angVel, 6.5 / wSpd);

      Quat.integrateWorldAngVel(this.quat, this.quat, this.angVel[0], this.angVel[1], this.angVel[2], dt);

      // Soft position-tether clamp keeps tow ball & tongue coupler visually locked together even on huge jumps!
      if (this.trailer) {
        this._enforceHitchPosition();
      }
    }

    _stepTrailerSub(dt, trRight, trUp, trFwd, trForce, trTorque) {
      const tl = this.trailer;
      const tsp = tl.spec;
      const right = Vec3.create(), up = Vec3.create(), fwd = Vec3.create();
      tl.getAxes(right, up, fwd);

      const force = Vec3.create(0, -tsp.mass * LUNAR_GRAVITY, 0);
      const torque = Vec3.create(0, 0, 0);
      const maxReach = tsp.suspRest + tsp.wheelRadius;
      const maxTravel = tsp.suspRest - tsp.suspMin;
      const maxSink = tsp.wheelRadius * 0.28;

      const rVec = Vec3.create();
      const ptVel = Vec3.create();
      const wDir = Vec3.create();
      let tlGrounded = 0;

      // 1. Evaluate all 4 tandem trailer wheels (suspension + Bekker dust sinkage + lateral grip)
      for (let i = 0; i < tl.wheels.length; i++) {
        const w = tl.wheels[i];
        const m = w.mount;

        w.worldMountPos[0] = tl.pos[0] + right[0] * m.x + up[0] * m.y + fwd[0] * (-m.z);
        w.worldMountPos[1] = tl.pos[1] + right[1] * m.x + up[1] * m.y + fwd[1] * (-m.z);
        w.worldMountPos[2] = tl.pos[2] + right[2] * m.x + up[2] * m.y + fwd[2] * (-m.z);

        const probeX = w.worldMountPos[0] - up[0] * tsp.suspRest;
        const probeZ = w.worldMountPos[2] - up[2] * tsp.suspRest;
        const groundY = getHeight(probeX, probeZ);
        getNormal(probeX, probeZ, w.contactNormal);

        const upY = Math.max(0.25, up[1]);
        const distToSurface = (w.worldMountPos[1] - groundY) / upY;
        const wasGrounded = w.grounded;

        if (distToSurface < maxReach + 0.02 && up[1] > 0.15) {
          w.grounded = true;
          tlGrounded++;

          const loadSink = clamp(w.load / (tsp.mass * 2.2), 0, 1.2) * (tsp.wheelRadius * 0.11);
          const targetSink = clamp(tsp.wheelRadius * 0.155 + loadSink, tsp.wheelRadius * 0.13, maxSink);
          w.sinkage += (targetSink - w.sinkage) * clamp(dt * 14.0, 0, 1);

          const distToCompacted = (w.worldMountPos[1] - (groundY - w.sinkage)) / upY;
          const comp = clamp(maxReach - distToCompacted, 0, maxTravel + 0.18);
          w.prevCompression = w.compression;
          w.compression = comp;
          w.suspLen = clamp(tsp.suspRest - comp, tsp.suspMin, tsp.suspRest);

          const compVel = (w.compression - w.prevCompression) / dt;
          const travelFrac = clamp(comp / maxTravel, 0, 1.4);
          let fSpring = tsp.suspK * comp * (1.0 + 2.5 * travelFrac * travelFrac);
          if (comp > maxTravel) fSpring += (comp - maxTravel) * 18000.0;
          const normalLoad = Math.max(0, fSpring + tsp.suspC * compVel);
          w.load = normalLoad;

          if (!wasGrounded && compVel > 2.0) {
            w.justLandedVel = Math.max(w.justLandedVel, compVel);
            w.sinkage = Math.min(maxSink, w.sinkage + clamp(compVel * 0.012, 0, 0.08));
          }

          Vec3.addScaled(w.worldHubPos, w.worldMountPos, up, -w.suspLen);
          const minHubY = groundY + tsp.wheelRadius - maxSink;
          const maxHubY = groundY + tsp.wheelRadius - w.sinkage * 0.85;
          if (w.worldHubPos[1] > maxHubY) w.worldHubPos[1] = maxHubY;
          if (w.worldHubPos[1] < minHubY) w.worldHubPos[1] = minHubY;
          Vec3.set(w.contactPos, w.worldHubPos[0], groundY, w.worldHubPos[2]);

          const fnX = up[0] * 0.55 + w.contactNormal[0] * 0.45;
          const fnY = up[1] * 0.55 + w.contactNormal[1] * 0.45;
          const fnZ = up[2] * 0.55 + w.contactNormal[2] * 0.45;
          const fnL = Math.hypot(fnX, fnY, fnZ) || 1;
          const fx = (fnX / fnL) * normalLoad;
          const fy = (fnY / fnL) * normalLoad;
          const fz = (fnZ / fnL) * normalLoad;
          force[0] += fx; force[1] += fy; force[2] += fz;

          rVec[0] = w.contactPos[0] - tl.pos[0];
          rVec[1] = (w.contactPos[1] - tl.pos[1]) * 0.62;
          rVec[2] = w.contactPos[2] - tl.pos[2];
          torque[0] += rVec[1] * fz - rVec[2] * fy;
          torque[1] += rVec[2] * fx - rVec[0] * fz;
          torque[2] += rVec[0] * fy - rVec[1] * fx;

          ptVel[0] = tl.vel[0] + (tl.angVel[1] * rVec[2] - tl.angVel[2] * rVec[1]);
          ptVel[1] = tl.vel[1] + (tl.angVel[2] * rVec[0] - tl.angVel[0] * rVec[2]);
          ptVel[2] = tl.vel[2] + (tl.angVel[0] * rVec[1] - tl.angVel[1] * rVec[0]);

          // Project trailer forward onto slope
          const df = Vec3.dot(fwd, w.contactNormal);
          let wFwdX = fwd[0] - w.contactNormal[0] * df;
          let wFwdY = fwd[1] - w.contactNormal[1] * df;
          let wFwdZ = fwd[2] - w.contactNormal[2] * df;
          const wfl = Math.hypot(wFwdX, wFwdY, wFwdZ) || 1;
          wFwdX /= wfl; wFwdY /= wfl; wFwdZ /= wfl;

          let wLatX = wFwdY * w.contactNormal[2] - wFwdZ * w.contactNormal[1];
          let wLatY = wFwdZ * w.contactNormal[0] - wFwdX * w.contactNormal[2];
          let wLatZ = wFwdX * w.contactNormal[1] - wFwdY * w.contactNormal[0];
          const wll = Math.hypot(wLatX, wLatY, wLatZ) || 1;
          wLatX /= wll; wLatY /= wll; wLatZ /= wll;

          const vLong = ptVel[0] * wFwdX + ptVel[1] * wFwdY + ptVel[2] * wFwdZ;
          const vLat = ptVel[0] * wLatX + ptVel[1] * wLatY + ptVel[2] * wLatZ;

          // Free-rolling trailer tires with realistic lateral tracking grip
          const effectiveGrip = normalLoad + tsp.mass * 0.85;
          const fLong = -vLong * 16.0;
          let fLat = -vLat * (tsp.mass * 1.15);
          const maxF = effectiveGrip * 1.25;
          const fTot = Math.hypot(fLong, fLat);
          const sc = (fTot > maxF && fTot > 1e-4) ? maxF / fTot : 1.0;

          const tFx = (wFwdX * fLong + wLatX * fLat) * sc;
          const tFy = (wFwdY * fLong + wLatY * fLat) * sc;
          const tFz = (wFwdZ * fLong + wLatZ * fLat) * sc;
          force[0] += tFx; force[1] += tFy; force[2] += tFz;
          const trY = rVec[1] * 0.38;
          torque[0] += trY * tFz - rVec[2] * tFy;
          torque[1] += rVec[2] * tFx - rVec[0] * tFz;
          torque[2] += rVec[0] * tFy - trY * tFx;

          w.spinVel += (vLong / tsp.wheelRadius - w.spinVel) * clamp(dt * 18.0, 0, 1);
          w.slipSpeed = Math.abs(vLat);
          w.skidRatio = clamp(w.slipSpeed / 8.0, 0, 1.5);
        } else {
          w.grounded = false;
          w.load = 0;
          w.sinkage *= Math.exp(-dt * 12.0);
          w.prevCompression = w.compression;
          w.compression = 0;
          w.suspLen += (tsp.suspRest - w.suspLen) * clamp(dt * 12.0, 0, 1);
          Vec3.addScaled(w.worldHubPos, w.worldMountPos, up, -w.suspLen);
          w.spinVel *= Math.exp(-dt * 1.0);
          w.slipSpeed = 0;
          w.skidRatio = 0;
        }
        w.spinAngle += w.spinVel * dt;
      }

      // 2. Trailer belly & roof ground colliders
      const cols = tsp.bodyColliders;
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i];
        const wx = tl.pos[0] + right[0] * c[0] + up[0] * c[1] + fwd[0] * (-c[2]);
        const wy = tl.pos[1] + right[1] * c[0] + up[1] * c[1] + fwd[1] * (-c[2]);
        const wz = tl.pos[2] + right[2] * c[0] + up[2] * c[1] + fwd[2] * (-c[2]);
        const gy = getHeight(wx, wz);
        if (wy < gy + 0.06) {
          const pen = gy + 0.06 - wy;
          getNormal(wx, wz, wDir);
          rVec[0] = wx - tl.pos[0]; rVec[1] = wy - tl.pos[1]; rVec[2] = wz - tl.pos[2];
          ptVel[0] = tl.vel[0] + (tl.angVel[1] * rVec[2] - tl.angVel[2] * rVec[1]);
          ptVel[1] = tl.vel[1] + (tl.angVel[2] * rVec[0] - tl.angVel[0] * rVec[2]);
          ptVel[2] = tl.vel[2] + (tl.angVel[0] * rVec[1] - tl.angVel[1] * rVec[0]);
          const vn = Vec3.dot(ptVel, wDir);
          const fn = Math.max(0, pen * 18000.0 - vn * 1500.0);
          force[0] += wDir[0] * fn - ptVel[0] * 160.0;
          force[1] += wDir[1] * fn - ptVel[1] * 160.0;
          force[2] += wDir[2] * fn - ptVel[2] * 160.0;
          torque[0] += (rVec[1] * wDir[2] - rVec[2] * wDir[1]) * fn;
          torque[1] += (rVec[2] * wDir[0] - rVec[0] * wDir[2]) * fn;
          torque[2] += (rVec[0] * wDir[1] - rVec[1] * wDir[0]) * fn;
        }
      }

      // 3. Articulated Ball-Hitch Joint Coupling Force (tractor rear ball <-> trailer front tongue)
      const hTr = tsp.tractorHitchLocal;
      const hTl = tsp.trailerHitchLocal;
      const rTrX = trRight[0] * hTr[0] + trUp[0] * hTr[1] + trFwd[0] * (-hTr[2]);
      const rTrY = trRight[1] * hTr[0] + trUp[1] * hTr[1] + trFwd[1] * (-hTr[2]);
      const rTrZ = trRight[2] * hTr[0] + trUp[2] * hTr[1] + trFwd[2] * (-hTr[2]);

      const rTlX = right[0] * hTl[0] + up[0] * hTl[1] + fwd[0] * (-hTl[2]);
      const rTlY = right[1] * hTl[0] + up[1] * hTl[1] + fwd[1] * (-hTl[2]);
      const rTlZ = right[2] * hTl[0] + up[2] * hTl[1] + fwd[2] * (-hTl[2]);

      const errX = (this.pos[0] + rTrX) - (tl.pos[0] + rTlX);
      const errY = (this.pos[1] + rTrY) - (tl.pos[1] + rTlY);
      const errZ = (this.pos[2] + rTrZ) - (tl.pos[2] + rTlZ);

      const vTrX = this.vel[0] + (this.angVel[1] * rTrZ - this.angVel[2] * rTrY);
      const vTrY = this.vel[1] + (this.angVel[2] * rTrX - this.angVel[0] * rTrZ);
      const vTrZ = this.vel[2] + (this.angVel[0] * rTrY - this.angVel[1] * rTrX);

      const vTlX = tl.vel[0] + (tl.angVel[1] * rTlZ - tl.angVel[2] * rTlY);
      const vTlY = tl.vel[1] + (tl.angVel[2] * rTlX - tl.angVel[0] * rTlZ);
      const vTlZ = tl.vel[2] + (tl.angVel[0] * rTlY - tl.angVel[1] * rTlX);

      let fhX = errX * 32000.0 + (vTrX - vTlX) * 2600.0;
      let fhY = errY * 32000.0 + (vTrY - vTlY) * 2600.0;
      let fhZ = errZ * 32000.0 + (vTrZ - vTlZ) * 2600.0;
      const fhMag = Math.hypot(fhX, fhY, fhZ);
      if (fhMag > 44000.0) {
        const s = 44000.0 / fhMag;
        fhX *= s; fhY *= s; fhZ *= s;
      }

      // Apply exact Newton's 3rd Law equal-and-opposite hitch forces (+Fh on trailer, -Fh on tractor!)
      // Guarantees zero phantom momentum gain from internal hitch-vs-collision forces!
      force[0] += fhX; force[1] += fhY; force[2] += fhZ;
      torque[0] += rTlY * fhZ - rTlZ * fhY;
      torque[1] += rTlZ * fhX - rTlX * fhZ;
      torque[2] += rTlX * fhY - rTlY * fhX;

      trForce[0] -= fhX; trForce[1] -= fhY; trForce[2] -= fhZ;
      trTorque[0] -= (rTrY * fhZ - rTrZ * fhY) * 0.65;
      trTorque[1] -= (rTrZ * fhX - rTrX * fhZ) * 0.65;
      trTorque[2] -= (rTrX * fhY - rTrY * fhX) * 0.65;

      // Hard Hitch Articulation Stop (equal-and-opposite yaw torques; prevents jackknife past ~58°!)
      const alignDot = Vec3.dot(trFwd, fwd);
      if (alignDot < 0.62) {
        const crossY = (fwd[2] * trFwd[0] - fwd[0] * trFwd[2]);
        const excess = 0.62 - alignDot;
        const restore = (excess * 12000.0 + excess * excess * 28000.0) * Math.sign(crossY || 1);
        const relYaw = tl.angVel[1] - this.angVel[1];
        const yawTorque = restore - relYaw * 1600.0;
        torque[1] += yawTorque;
        trTorque[1] -= yawTorque;
      }

      // Gentle roll/pitch/yaw angular damping (keeps airborne jumps smooth & majestic!)
      const dScale = tlGrounded === 0 ? 240.0 : 300.0;
      torque[0] -= tl.angVel[0] * dScale;
      torque[1] -= tl.angVel[1] * dScale * 1.15;
      torque[2] -= tl.angVel[2] * dScale;

      // 4. Integrate trailer linear & angular momentum
      const invM = 1.0 / tsp.mass;
      tl.vel[0] += force[0] * invM * dt;
      tl.vel[1] += force[1] * invM * dt;
      tl.vel[2] += force[2] * invM * dt;
      const spd = Vec3.len(tl.vel);
      if (spd > 80.0) Vec3.scale(tl.vel, tl.vel, 80.0 / spd);

      tl.pos[0] += tl.vel[0] * dt;
      tl.pos[1] += tl.vel[1] * dt;
      tl.pos[2] += tl.vel[2] * dt;

      const iInv = tsp.inertiaInv;
      const tLX = Vec3.dot(torque, right) * iInv[0];
      const tLY = Vec3.dot(torque, up)    * iInv[1];
      const tLZ = Vec3.dot(torque, fwd)   * iInv[2];
      tl.angVel[0] += (right[0] * tLX + up[0] * tLY + fwd[0] * tLZ) * dt;
      tl.angVel[1] += (right[1] * tLX + up[1] * tLY + fwd[1] * tLZ) * dt;
      tl.angVel[2] += (right[2] * tLX + up[2] * tLY + fwd[2] * tLZ) * dt;
      const wSpd = Vec3.len(tl.angVel);
      if (wSpd > 5.5) Vec3.scale(tl.angVel, tl.angVel, 5.5 / wSpd);

      Quat.integrateWorldAngVel(tl.quat, tl.quat, tl.angVel[0], tl.angVel[1], tl.angVel[2], dt);
    }

    _enforceHitchPosition() {
      const tl = this.trailer;
      const tsp = tl.spec;
      const trR = Vec3.create(), trU = Vec3.create(), trF = Vec3.create();
      const tlR = Vec3.create(), tlU = Vec3.create(), tlF = Vec3.create();
      this.getAxes(trR, trU, trF);
      tl.getAxes(tlR, tlU, tlF);

      // 1. Multi-Sphere Energy-Conserving (Inelastic) Tractor <-> Trailer Anti-Clipping Resolver!
      // Carefully sized so spheres have clean clearance at straight-ahead/normal turns and ONLY engage on actual contact,
      // using zero-restitution plastic impulses so collisions NEVER add momentum to the Titan!
      const trSpheres = [
        [ 0.00, 0.95, 1.45, 1.38], // Rear habitat cab
        [ 0.00, 0.95, 0.00, 1.45], // Mid habitat cab
        [-1.36, 0.80, 2.22, 0.76], // Rear-left monster wheel/fender
        [ 1.36, 0.80, 2.22, 0.76], // Rear-right monster wheel/fender
        [ 0.00, 0.55, 2.32, 0.74], // Rear airlock bumper
      ];
      const tlSpheres = [
        [ 0.00, 0.88, -1.08, 1.20], // Front cryo tanks
        [-1.12, 0.72, -1.42, 0.72], // Front-left trailer deck/fender
        [ 1.12, 0.72, -1.42, 0.72], // Front-right trailer deck/fender
        [ 0.00, 1.02,  0.75, 1.38], // Rear cargo vault
      ];

      const invTrM = 1.0 / this.spec.mass;
      const invTlM = 1.0 / tsp.mass;
      const invSumM = invTrM + invTlM;
      const wTr = invTrM / invSumM;
      const wTl = invTlM / invSumM;
      let hadContact = false;

      for (let a = 0; a < trSpheres.length; a++) {
        const sA = trSpheres[a];
        const ax = this.pos[0] + trR[0] * sA[0] + trU[0] * sA[1] + trF[0] * (-sA[2]);
        const ay = this.pos[1] + trR[1] * sA[0] + trU[1] * sA[1] + trF[1] * (-sA[2]);
        const az = this.pos[2] + trR[2] * sA[0] + trU[2] * sA[1] + trF[2] * (-sA[2]);
        for (let b = 0; b < tlSpheres.length; b++) {
          const sB = tlSpheres[b];
          const bx = tl.pos[0] + tlR[0] * sB[0] + tlU[0] * sB[1] + tlF[0] * (-sB[2]);
          const by = tl.pos[1] + tlR[1] * sB[0] + tlU[1] * sB[1] + tlF[1] * (-sB[2]);
          const bz = tl.pos[2] + tlR[2] * sB[0] + tlU[2] * sB[1] + tlF[2] * (-sB[2]);

          const dx = bx - ax, dy = by - ay, dz = bz - az;
          const minDist = sA[3] + sB[3];
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < minDist * minDist && d2 > 1e-6) {
            hadContact = true;
            const d = Math.sqrt(d2);
            const nx = dx / d, ny = dy / d, nz = dz / d;
            const pen = (minDist - d) * 0.8;

            // Mass-weighted positional separation (conserves system center of mass!)
            this.pos[0] -= nx * pen * wTr;
            this.pos[1] -= ny * pen * wTr;
            this.pos[2] -= nz * pen * wTr;
            tl.pos[0]   += nx * pen * wTl;
            tl.pos[1]   += ny * pen * wTl;
            tl.pos[2]   += nz * pen * wTl;

            // Purely inelastic (e = 0) momentum-conserving impulse: cancels closing velocity without bouncing or boosting!
            const rvx = tl.vel[0] - this.vel[0];
            const rvy = tl.vel[1] - this.vel[1];
            const rvz = tl.vel[2] - this.vel[2];
            const vn = rvx * nx + rvy * ny + rvz * nz;
            if (vn < 0) {
              const jImp = -0.95 * vn / invSumM;
              this.vel[0] -= nx * jImp * invTrM;
              this.vel[1] -= ny * jImp * invTrM;
              this.vel[2] -= nz * jImp * invTrM;
              tl.vel[0]   += nx * jImp * invTlM;
              tl.vel[1]   += ny * jImp * invTlM;
              tl.vel[2]   += nz * jImp * invTlM;
            }
          }
        }
      }

      // Apply subtle energy dissipation on metal-on-metal contact so collision never excites oscillation
      if (hadContact) {
        const cmVx = this.vel[0] * wTl + tl.vel[0] * wTr;
        const cmVy = this.vel[1] * wTl + tl.vel[1] * wTr;
        const cmVz = this.vel[2] * wTl + tl.vel[2] * wTr;
        // Damp relative velocity toward shared center-of-mass velocity (strictly conserves total momentum!)
        this.vel[0] = cmVx + (this.vel[0] - cmVx) * 0.86;
        this.vel[1] = cmVy + (this.vel[1] - cmVy) * 0.86;
        this.vel[2] = cmVz + (this.vel[2] - cmVz) * 0.86;
        tl.vel[0]   = cmVx + (tl.vel[0]   - cmVx) * 0.86;
        tl.vel[1]   = cmVy + (tl.vel[1]   - cmVy) * 0.86;
        tl.vel[2]   = cmVz + (tl.vel[2]   - cmVz) * 0.86;
      }

      // 2. Hard Yaw Jackknife Clamp (guarantees trailer orientation never folds past ~64° into Titan!)
      const fwdDot = Vec3.dot(trF, tlF);
      if (fwdDot < 0.44) {
        const corr = clamp((0.44 - fwdDot) * 0.45, 0, 0.35);
        Quat.slerp(tl.quat, tl.quat, this.quat, corr);
        tl.angVel[1] *= 0.45;
      }

      // 3. Mass-Weighted Ball-Hitch Coupler Position Lock (conserves system CoM without pushing tractor!)
      const hTr = tsp.tractorHitchLocal;
      const hTl = tsp.trailerHitchLocal;
      const pTrX = this.pos[0] + trR[0] * hTr[0] + trU[0] * hTr[1] + trF[0] * (-hTr[2]);
      const pTrY = this.pos[1] + trR[1] * hTr[0] + trU[1] * hTr[1] + trF[1] * (-hTr[2]);
      const pTrZ = this.pos[2] + trR[2] * hTr[0] + trU[2] * hTr[1] + trF[2] * (-hTr[2]);

      const pTlX = tl.pos[0] + tlR[0] * hTl[0] + tlU[0] * hTl[1] + tlF[0] * (-hTl[2]);
      const pTlY = tl.pos[1] + tlR[1] * hTl[0] + tlU[1] * hTl[1] + tlF[1] * (-hTl[2]);
      const pTlZ = tl.pos[2] + tlR[2] * hTl[0] + tlU[2] * hTl[1] + tlF[2] * (-hTl[2]);

      const dx = pTrX - pTlX, dy = pTrY - pTlY, dz = pTrZ - pTlZ;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > 0.08) {
        const excess = (dist - 0.08) / dist * 0.80;
        this.pos[0] -= dx * excess * wTr;
        this.pos[1] -= dy * excess * wTr;
        this.pos[2] -= dz * excess * wTr;
        tl.pos[0]   += dx * excess * wTl;
        tl.pos[1]   += dy * excess * wTl;
        tl.pos[2]   += dz * excess * wTl;
      }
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
        j.airborne = false;
        const dist = Math.hypot(this.pos[0] - j.startPos[0], this.pos[2] - j.startPos[2]);
        if (j.airTime > 0.65 && dist > 6.0) {
          j.lastDistance = dist;
          j.lastAirTime = j.airTime;
          j.lastPeakAlt = j.peakAlt;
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
      const sp = this.spec;
      const right = this._right, up = this._up, fwd = this._fwd;
      this.getAxes(right, up, fwd);

      for (let i = 0; i < this.wheels.length; i++) {
        const w = this.wheels[i];
        if (!w.grounded) continue;

        const wheelSurfaceSpeed = Math.abs(w.spinVel * sp.wheelRadius);
        const motionEnergy = Math.max(wheelSurfaceSpeed, this.speed);

        if (terrain && (motionEnergy > 0.20 || w.sinkage > 0.04)) {
          const cs = Math.cos(w.steer), sn = Math.sin(w.steer);
          const dirX = fwd[0] * cs + right[0] * sn;
          const dirZ = fwd[2] * cs + right[2] * sn;
          const loadNorm = clamp(w.load / 620.0 + w.sinkage * 4.5, 0.35, 1.55);
          terrain.stampTireTrack(w.contactPos[0], w.contactPos[2], dirX, dirZ, loadNorm, sp.wheelWidth, w.sinkage);
        }

        if (w.justLandedVel > 2.2) {
          dustSystem.emitLandingBurst(w.contactPos, w.contactNormal, w.justLandedVel, this.vel);
        }

        if (motionEnergy > 1.0) {
          const cs = Math.cos(w.steer), sn = Math.sin(w.steer);
          const wFwd = [fwd[0] * cs + right[0] * sn, fwd[1] * cs + right[1] * sn, fwd[2] * cs + right[2] * sn];
          dustSystem.emitWheelRoosterTail(
            w.contactPos,
            w.contactNormal,
            wFwd,
            this.vel,
            w.spinVel * sp.wheelRadius,
            w.slipSpeed,
            w.load,
            dt,
            sp.wheelWidth
          );
        }
      }

      // Also emit tracks, dust plumes & landing bursts for all 4 articulated trailer wheels!
      if (this.trailer) {
        const tl = this.trailer;
        const tsp = tl.spec;
        const tlR = Vec3.create(), tlU = Vec3.create(), tlF = Vec3.create();
        tl.getAxes(tlR, tlU, tlF);
        const tlSpd = Vec3.len(tl.vel);
        for (let i = 0; i < tl.wheels.length; i++) {
          const w = tl.wheels[i];
          if (!w.grounded) continue;
          const surfSpd = Math.abs(w.spinVel * tsp.wheelRadius);
          const energy = Math.max(surfSpd, tlSpd);
          if (terrain && (energy > 0.20 || w.sinkage > 0.04)) {
            const loadNorm = clamp(w.load / 620.0 + w.sinkage * 4.5, 0.35, 1.55);
            terrain.stampTireTrack(w.contactPos[0], w.contactPos[2], tlF[0], tlF[2], loadNorm, tsp.wheelWidth, w.sinkage);
          }
          if (w.justLandedVel > 2.2) {
            dustSystem.emitLandingBurst(w.contactPos, w.contactNormal, w.justLandedVel, tl.vel);
          }
          if (energy > 1.0) {
            dustSystem.emitWheelRoosterTail(
              w.contactPos, w.contactNormal, tlF, tl.vel,
              w.spinVel * tsp.wheelRadius, w.slipSpeed, w.load, dt, tsp.wheelWidth
            );
          }
        }
      }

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

    getChassisMatrix(out) {
      return Mat4.fromRTS(out, this.quat, this.pos, [1, 1, 1]);
    }

    getWheelMatrix(i, out) {
      const w = this.wheels[i];
      const qSteer = Quat.create();
      const qSpin = Quat.create();
      const qComb = Quat.create();
      Quat.setFromAxisAngle(qSteer, 0, 1, 0, -w.steer);
      Quat.setFromAxisAngle(qSpin, 1, 0, 0, -w.spinAngle);
      Quat.multiply(qComb, qSteer, qSpin);
      Quat.multiply(qComb, this.quat, qComb);
      return Mat4.fromRTS(out, qComb, w.worldHubPos, [1, 1, 1]);
    }
  }

  NS.Physics = {
    LUNAR_GRAVITY,
    LunarRoverPhysics,
  };
})(window.LunarSim);
