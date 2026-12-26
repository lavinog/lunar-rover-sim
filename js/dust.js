// Photorealistic Persistent Ballistic Vacuum Lunar Dust Simulation (GPU-Instanced Billboards)
// Dust particles follow drag-free parabolic arcs under 1.625 m/s^2 gravity and persist until hitting the ground
// (evicting oldest particles only if the particle cap is reached).
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  const { clamp } = NS.Math;
  const { getHeight } = NS.Terrain;

  const MAX_PARTICLES = 18000;
  const LUNAR_G = 1.625;

  class LunarDustSystem {
    constructor(gl) {
      this.gl = gl;
      this.count = 0;
      this.ringCursor = 0;

      // Structure-of-Arrays for high-throughput simulation (zero GC)
      this.px = new Float32Array(MAX_PARTICLES);
      this.py = new Float32Array(MAX_PARTICLES);
      this.pz = new Float32Array(MAX_PARTICLES);
      this.vx = new Float32Array(MAX_PARTICLES);
      this.vy = new Float32Array(MAX_PARTICLES);
      this.vz = new Float32Array(MAX_PARTICLES);
      this.age = new Float32Array(MAX_PARTICLES);
      this.maxLife = new Float32Array(MAX_PARTICLES);
      this.settleAge = new Float32Array(MAX_PARTICLES); // >= 0 once dust impacts lunar surface
      this.size0 = new Float32Array(MAX_PARTICLES);
      this.size1 = new Float32Array(MAX_PARTICLES);
      this.alpha0 = new Float32Array(MAX_PARTICLES);
      this.shade = new Float32Array(MAX_PARTICLES);
      this.kind = new Float32Array(MAX_PARTICLES); // 0=dark fine plume, 1=coarse regolith grain, 2=RCS gas
      this.rot = new Float32Array(MAX_PARTICLES);
      this.rotVel = new Float32Array(MAX_PARTICLES);
      this.bounced = new Uint8Array(MAX_PARTICLES);

      // Interleaved GPU instance buffers
      this.posSizeBufData = new Float32Array(MAX_PARTICLES * 4);
      this.colorAgeBufData = new Float32Array(MAX_PARTICLES * 4);

      this._initVAO();
    }

    _initVAO() {
      const gl = this.gl;
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);

      const quadVerts = new Float32Array([
        -1, -1,  1, -1,  1,  1,
        -1, -1,  1,  1, -1,  1,
      ]);
      const quadBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      this.posSizeVBO = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.posSizeVBO);
      gl.bufferData(gl.ARRAY_BUFFER, this.posSizeBufData.byteLength, gl.STREAM_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(1, 1);

      this.colorAgeVBO = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.colorAgeVBO);
      gl.bufferData(gl.ARRAY_BUFFER, this.colorAgeBufData.byteLength, gl.STREAM_DRAW);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(2, 1);

      gl.bindVertexArray(null);
    }

    spawn(x, y, z, vx, vy, vz, maxLife, size0, size1, alpha, shade, kind) {
      let idx;
      if (this.count < MAX_PARTICLES) {
        idx = this.count++;
      } else {
        // Only evict oldest particle slot in ring order when MAX_PARTICLES cap is hit
        idx = this.ringCursor;
        this.ringCursor = (this.ringCursor + 1) % MAX_PARTICLES;
      }
      this.px[idx] = x; this.py[idx] = y; this.pz[idx] = z;
      this.vx[idx] = vx; this.vy[idx] = vy; this.vz[idx] = vz;
      this.age[idx] = 0;
      this.maxLife[idx] = maxLife;
      this.settleAge[idx] = -1; // -1 = still airborne!
      this.size0[idx] = size0;
      this.size1[idx] = size1;
      this.alpha0[idx] = alpha;
      this.shade[idx] = shade;
      this.kind[idx] = kind;
      this.rot[idx] = Math.random() * Math.PI * 2;
      this.rotVel[idx] = (Math.random() - 0.5) * (kind === 1 ? 6.5 : 1.5);
      this.bounced[idx] = 0;
    }

    // Authentic Apollo LRV Wheel "Rooster Tail" Ballistic Ejection (persists all the way to ground impact!)
    emitWheelRoosterTail(contactPos, normal, wheelFwd, roverVel, wheelSurfSpeed, slipSpeed, load, dt, wheelWidth = 0.34) {
      const speed = Math.abs(wheelSurfSpeed);
      const intensity = clamp((speed - 0.9) / 14.0, 0, 2.4) + clamp(slipSpeed / 7.0, 0, 1.5);
      const loadFactor = clamp(load / 450.0, 0.35, 1.6);
      const rate = (50 + intensity * 180) * loadFactor;
      const toSpawn = Math.min(24, Math.floor(rate * dt + Math.random()));
      if (toSpawn <= 0) return;

      const spinSign = wheelSurfSpeed >= 0 ? 1 : -1;
      const bx = -wheelFwd[0] * spinSign;
      const by = -wheelFwd[1] * spinSign;
      const bz = -wheelFwd[2] * spinSign;
      const sx = -bz;
      const sz = bx;

      for (let i = 0; i < toSpawn; i++) {
        const isGrain = Math.random() < 0.58;
        const sideOff = (Math.random() - 0.5) * wheelWidth;
        const px = contactPos[0] + sx * sideOff + bx * (0.14 + Math.random() * 0.24);
        const py = contactPos[1] + 0.08 + Math.random() * 0.14;
        const pz = contactPos[2] + sz * sideOff + bz * (0.14 + Math.random() * 0.24);

        const ejectSpeed = (0.36 + Math.random() * 0.42) * Math.max(speed, 2.5) + slipSpeed * 0.35;
        const elev = 0.40 + Math.random() * 0.48;
        const lateralSpray = (Math.random() - 0.5) * (0.28 + slipSpeed * 0.08) * ejectSpeed;

        const vx = roverVel[0] * 0.36 + bx * ejectSpeed * 0.56 + normal[0] * ejectSpeed * elev + sx * lateralSpray;
        const vy = Math.max(0.65, roverVel[1] * 0.36 + by * ejectSpeed * 0.35 + normal[1] * ejectSpeed * elev);
        const vz = roverVel[2] * 0.36 + bz * ejectSpeed * 0.56 + normal[2] * ejectSpeed * elev + sz * lateralSpray;

        // Generous 28s safety ceiling so particles persist for their ENTIRE ballistic arc until ground impact!
        if (isGrain) {
          const s = 0.05 + Math.random() * 0.095;
          const shade = 0.38 + Math.random() * 0.48; // dark charcoal basalt grains
          this.spawn(px, py, pz, vx, vy, vz, 28.0, s, s * 1.15, 0.92, shade, 1.0);
        } else {
          const s0 = 0.15 + Math.random() * 0.14;
          const s1 = s0 * (2.0 + Math.random() * 1.4);
          const shade = 0.52 + Math.random() * 0.36; // dark dusty plume veil
          const alpha = clamp(0.42 + intensity * 0.20, 0.32, 0.78);
          this.spawn(px, py, pz, vx, vy * 0.92, vz, 28.0, s0, s1, alpha, shade, 0.0);
        }
      }

      // Subtle low-lying submerged tire sidewall dust bow-wave (blends tire submersion right into the regolith!)
      if (speed > 1.0 && Math.random() < clamp(dt * 42.0, 0.15, 0.85)) {
        for (const flank of [-1, 1]) {
          const fx = contactPos[0] + sx * flank * (wheelWidth * 0.54) - bx * (Math.random() * 0.18);
          const fy = contactPos[1] + 0.03 + Math.random() * 0.06;
          const fz = contactPos[2] + sz * flank * (wheelWidth * 0.54) - bz * (Math.random() * 0.18);
          const push = (0.45 + Math.random() * 0.85) * clamp(speed / 12.0, 0.4, 1.5);
          this.spawn(
            fx, fy, fz,
            roverVel[0] * 0.25 + sx * flank * push,
            0.35 + Math.random() * 0.55,
            roverVel[2] * 0.25 + sz * flank * push,
            10.0, 0.12 + Math.random() * 0.08, 0.32 + Math.random() * 0.16,
            0.52, 0.44 + Math.random() * 0.28, 0.0
          );
        }
      }
    }

    // Dramatic Radial Ballistic Ejecta Curtain when landing from a lunar jump!
    emitLandingBurst(contactPos, normal, impactVel, roverVel) {
      const strength = clamp(impactVel / 8.5, 0.4, 2.3);
      const count = Math.floor(46 * strength);
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 0.15 + Math.random() * 0.40;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const px = contactPos[0] + ca * rad;
        const py = contactPos[1] + 0.10;
        const pz = contactPos[2] + sa * rad;

        const outSpd = (1.6 + Math.random() * 4.8) * strength;
        const upSpd = (1.3 + Math.random() * 3.8) * strength;
        const vx = roverVel[0] * 0.25 + ca * outSpd;
        const vy = upSpd * Math.max(0.5, normal[1]);
        const vz = roverVel[2] * 0.25 + sa * outSpd;

        const isGrain = Math.random() < 0.52;
        if (isGrain) {
          const s = 0.055 + Math.random() * 0.11;
          this.spawn(px, py, pz, vx, vy, vz, 28.0, s, s * 1.18, 0.94, 0.38 + Math.random() * 0.45, 1.0);
        } else {
          const s0 = 0.22 + Math.random() * 0.18;
          this.spawn(px, py, pz, vx * 0.86, vy * 0.82, vz * 0.86, 28.0, s0, s0 * 2.8, 0.68, 0.58 + Math.random() * 0.28, 0.0);
        }
      }
    }

    // Cold-gas RCS attitude thruster jet puff (short-lived vacuum gas expansion)
    emitRcsPuff(worldPos, worldDir, roverVel) {
      for (let i = 0; i < 3; i++) {
        const spd = 8.5 + Math.random() * 5.0;
        const spread = 1.6;
        const vx = roverVel[0] + worldDir[0] * spd + (Math.random() - 0.5) * spread;
        const vy = roverVel[1] + worldDir[1] * spd + (Math.random() - 0.5) * spread;
        const vz = roverVel[2] + worldDir[2] * spd + (Math.random() - 0.5) * spread;
        this.spawn(worldPos[0], worldPos[1], worldPos[2], vx, vy, vz, 0.26 + Math.random() * 0.12, 0.07, 0.42, 0.82, 1.0, 2.0);
      }
    }

    // Pure Vacuum Ballistic Integration: airborne dust stays persistent until ground impact!
    update(dt) {
      const h = Math.min(dt, 0.05);
      const settleDuration = 0.55;
      let i = 0;
      while (i < this.count) {
        this.age[i] += h;
        const kind = this.kind[i];

        let dead = this.age[i] >= this.maxLife[i];
        if (this.settleAge[i] >= 0) {
          this.settleAge[i] += h;
          if (this.settleAge[i] >= settleDuration) dead = true;
        }

        if (dead) {
          const last = this.count - 1;
          if (i !== last) {
            this.px[i] = this.px[last]; this.py[i] = this.py[last]; this.pz[i] = this.pz[last];
            this.vx[i] = this.vx[last]; this.vy[i] = this.vy[last]; this.vz[i] = this.vz[last];
            this.age[i] = this.age[last]; this.maxLife[i] = this.maxLife[last];
            this.settleAge[i] = this.settleAge[last];
            this.size0[i] = this.size0[last]; this.size1[i] = this.size1[last];
            this.alpha0[i] = this.alpha0[last]; this.shade[i] = this.shade[last];
            this.kind[i] = this.kind[last];
            this.rot[i] = this.rot[last]; this.rotVel[i] = this.rotVel[last];
            this.bounced[i] = this.bounced[last];
          }
          this.count--;
          if (this.ringCursor >= this.count) this.ringCursor = 0;
          continue;
        }

        if (this.settleAge[i] < 0) {
          // Airborne: pure vacuum ballistic motion (zero air drag!)
          if (kind < 1.5) {
            this.vy[i] -= LUNAR_G * h;
          }
          this.px[i] += this.vx[i] * h;
          this.py[i] += this.vy[i] * h;
          this.pz[i] += this.vz[i] * h;
          this.rot[i] += this.rotVel[i] * h;

          // Check terrain impact once particle is descending
          if (kind < 1.5 && this.vy[i] < 0 && this.age[i] > 0.14) {
            const gy = getHeight(this.px[i], this.pz[i]);
            if (this.py[i] <= gy + 0.04) {
              this.py[i] = gy + 0.04;
              if (kind > 0.5 && this.bounced[i] === 0 && Math.abs(this.vy[i]) > 1.1) {
                // Coarse grain does one crisp damped bounce before settling
                this.vy[i] = -this.vy[i] * 0.25;
                this.vx[i] *= 0.42;
                this.vz[i] *= 0.42;
                this.bounced[i] = 1;
              } else {
                // Touched down on lunar surface -> begin clean settle fade!
                this.vx[i] *= 0.15;
                this.vy[i] = 0;
                this.vz[i] *= 0.15;
                this.settleAge[i] = 0.0;
              }
            }
          }
        } else {
          // Gently coast along ground while settling
          this.px[i] += this.vx[i] * h;
          this.pz[i] += this.vz[i] * h;
        }
        i++;
      }
    }

    render(shader, viewProj, lightVP, camPos, camRight, camUp, sunDir, dustSpriteTex, shadowTex) {
      if (this.count === 0) return;
      const gl = this.gl;
      const settleDuration = 0.55;

      const posData = this.posSizeBufData;
      const colData = this.colorAgeBufData;
      for (let i = 0; i < this.count; i++) {
        const kind = this.kind[i];
        let size, alpha;
        if (kind > 1.5) {
          // RCS jet expands & fades fast
          const t = this.age[i] / this.maxLife[i];
          size = this.size0[i] + (this.size1[i] - this.size0[i]) * t;
          alpha = this.alpha0[i] * (1.0 - t * t);
        } else {
          // Dust plume expands smoothly over first 2.5s of dispersion, then stays persistent until ground impact!
          const spreadT = Math.min(1.0, this.age[i] / 2.6);
          size = this.size0[i] + (this.size1[i] - this.size0[i]) * Math.pow(spreadT, 0.72);
          const fadeIn = Math.min(1.0, this.age[i] * 16.0);
          let fadeOut = 1.0;
          if (this.settleAge[i] >= 0) {
            fadeOut = 1.0 - clamp(this.settleAge[i] / settleDuration, 0, 1);
          } else if (this.age[i] > this.maxLife[i] - 1.5) {
            fadeOut = clamp((this.maxLife[i] - this.age[i]) / 1.5, 0, 1);
          }
          alpha = this.alpha0[i] * fadeIn * fadeOut;
        }

        const b = i * 4;
        posData[b] = this.px[i];
        posData[b + 1] = this.py[i];
        posData[b + 2] = this.pz[i];
        posData[b + 3] = size;

        colData[b] = alpha;
        colData[b + 1] = this.shade[i];
        colData[b + 2] = kind;
        colData[b + 3] = this.rot[i];
      }

      gl.bindBuffer(gl.ARRAY_BUFFER, this.posSizeVBO);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, posData.subarray(0, this.count * 4));
      gl.bindBuffer(gl.ARRAY_BUFFER, this.colorAgeVBO);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, colData.subarray(0, this.count * 4));

      gl.useProgram(shader.program);
      gl.uniformMatrix4fv(shader.u.uViewProj, false, viewProj);
      gl.uniformMatrix4fv(shader.u.uLightVP, false, lightVP);
      gl.uniform3fv(shader.u.uCamPos, camPos);
      gl.uniform3fv(shader.u.uCamRight, camRight);
      gl.uniform3fv(shader.u.uCamUp, camUp);
      gl.uniform3fv(shader.u.uSunDir, sunDir);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, dustSpriteTex);
      gl.uniform1i(shader.u.uDustSprite, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, shadowTex);
      gl.uniform1i(shader.u.uShadowMap, 1);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);

      gl.bindVertexArray(this.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.count);
      gl.bindVertexArray(null);

      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
  }

  NS.Dust = { LunarDustSystem };
})(window.LunarSim);
