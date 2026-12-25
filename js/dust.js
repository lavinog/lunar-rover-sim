// Photorealistic Ballistic Vacuum Lunar Dust Simulation (GPU-Instanced Billboards)
// Real Moon dust has ZERO air drag: wheels throw crisp parabolic "rooster tails" under 1.625 m/s^2 gravity!
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  const { clamp } = NS.Math;
  const { getHeight } = NS.Terrain;

  const MAX_PARTICLES = 10000;
  const LUNAR_G = 1.625;

  class LunarDustSystem {
    constructor(gl) {
      this.gl = gl;
      this.count = 0;

      // Structure-of-Arrays for ultra-fast cache-friendly simulation (zero GC)
      this.px = new Float32Array(MAX_PARTICLES);
      this.py = new Float32Array(MAX_PARTICLES);
      this.pz = new Float32Array(MAX_PARTICLES);
      this.vx = new Float32Array(MAX_PARTICLES);
      this.vy = new Float32Array(MAX_PARTICLES);
      this.vz = new Float32Array(MAX_PARTICLES);
      this.age = new Float32Array(MAX_PARTICLES);
      this.life = new Float32Array(MAX_PARTICLES);
      this.size0 = new Float32Array(MAX_PARTICLES);
      this.size1 = new Float32Array(MAX_PARTICLES);
      this.alpha0 = new Float32Array(MAX_PARTICLES);
      this.shade = new Float32Array(MAX_PARTICLES);
      this.kind = new Float32Array(MAX_PARTICLES); // 0=fine veil, 1=coarse grain/clump, 2=RCS gas
      this.rot = new Float32Array(MAX_PARTICLES);
      this.rotVel = new Float32Array(MAX_PARTICLES);
      this.bounced = new Uint8Array(MAX_PARTICLES);

      // Interleaved GPU instance buffers
      this.posSizeBufData = new Float32Array(MAX_PARTICLES * 4);
      this.colorAgeBufData = new Float32Array(MAX_PARTICLES * 4);

      this.emitAccum = 0;
      this._initVAO();
    }

    _initVAO() {
      const gl = this.gl;
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);

      // Base unit quad (2 triangles = 6 verts)
      const quadVerts = new Float32Array([
        -1, -1,  1, -1,  1,  1,
        -1, -1,  1,  1, -1,  1,
      ]);
      const quadBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      // Instance buffer 1: iPosSize (vec4)
      this.posSizeVBO = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.posSizeVBO);
      gl.bufferData(gl.ARRAY_BUFFER, this.posSizeBufData.byteLength, gl.STREAM_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(1, 1);

      // Instance buffer 2: iColorAge (vec4)
      this.colorAgeVBO = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.colorAgeVBO);
      gl.bufferData(gl.ARRAY_BUFFER, this.colorAgeBufData.byteLength, gl.STREAM_DRAW);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(2, 1);

      gl.bindVertexArray(null);
    }

    spawn(x, y, z, vx, vy, vz, life, size0, size1, alpha, shade, kind) {
      let idx = this.count;
      if (idx >= MAX_PARTICLES) {
        // Ring-overwrite random older slot gracefully
        idx = (Math.random() * MAX_PARTICLES) | 0;
      } else {
        this.count++;
      }
      this.px[idx] = x; this.py[idx] = y; this.pz[idx] = z;
      this.vx[idx] = vx; this.vy[idx] = vy; this.vz[idx] = vz;
      this.age[idx] = 0;
      this.life[idx] = life;
      this.size0[idx] = size0;
      this.size1[idx] = size1;
      this.alpha0[idx] = alpha;
      this.shade[idx] = shade;
      this.kind[idx] = kind;
      this.rot[idx] = Math.random() * Math.PI * 2;
      this.rotVel[idx] = (Math.random() - 0.5) * (kind === 1 ? 7.0 : 1.6);
      this.bounced[idx] = 0;
    }

    // Authentic Apollo LRV Wheel "Rooster Tail" Ballistic Ejection
    emitWheelRoosterTail(contactPos, normal, wheelFwd, roverVel, wheelSurfSpeed, slipSpeed, load, dt) {
      const speed = Math.abs(wheelSurfSpeed);
      const intensity = clamp((speed - 1.0) / 14.0, 0, 2.2) + clamp(slipSpeed / 7.5, 0, 1.4);
      const loadFactor = clamp(load / 450.0, 0.3, 1.5);
      const rate = (55 + intensity * 195) * loadFactor;
      const toSpawn = Math.min(26, Math.floor(rate * dt + Math.random()));
      if (toSpawn <= 0) return;

      const spinSign = wheelSurfSpeed >= 0 ? 1 : -1;
      // Back-tangent direction opposite wheel travel
      const bx = -wheelFwd[0] * spinSign;
      const by = -wheelFwd[1] * spinSign;
      const bz = -wheelFwd[2] * spinSign;
      // Sideways vector for tire width spread
      const sx = -bz;
      const sz = bx;

      for (let i = 0; i < toSpawn; i++) {
        const isGrain = Math.random() < 0.62;
        const sideOff = (Math.random() - 0.5) * 0.30;
        const px = contactPos[0] + sx * sideOff + bx * (0.14 + Math.random() * 0.22);
        const py = contactPos[1] + 0.06 + Math.random() * 0.14;
        const pz = contactPos[2] + sz * sideOff + bz * (0.14 + Math.random() * 0.22);

        // Apollo rooster-tail physics: particles detach at wheel rim angle (25°–52° upward)
        // with velocity proportional to wheel speed + slip, traveling in clean parabolic arcs!
        const ejectSpeed = (0.38 + Math.random() * 0.42) * Math.max(speed, 2.5) + slipSpeed * 0.35;
        const elev = 0.42 + Math.random() * 0.48; // upward launch component
        const lateralSpray = (Math.random() - 0.5) * (0.28 + slipSpeed * 0.08) * ejectSpeed;

        // Inherit partial rover velocity + backward/upward wheel throw
        const vx = roverVel[0] * 0.35 + bx * ejectSpeed * 0.55 + normal[0] * ejectSpeed * elev + sx * lateralSpray;
        const vy = Math.max(0.5, roverVel[1] * 0.35 + by * ejectSpeed * 0.35 + normal[1] * ejectSpeed * elev);
        const vz = roverVel[2] * 0.35 + bz * ejectSpeed * 0.55 + normal[2] * ejectSpeed * elev + sz * lateralSpray;

        if (isGrain) {
          // Crisp dark-to-lit mineral regolith grains & clumps
          const life = clamp(1.2 + (vy / LUNAR_G) * 1.45, 0.9, 5.2);
          const s = 0.045 + Math.random() * 0.085;
          const shade = 0.52 + Math.random() * 0.58;
          this.spawn(px, py, pz, vx, vy, vz, life, s, s * 1.15, 0.85, shade, 1.0);
        } else {
          // Fine backlit lunar dust curtain (tighter crisp dispersion in vacuum)
          const life = clamp(1.2 + (vy / LUNAR_G) * 1.25, 0.9, 4.0);
          const s0 = 0.13 + Math.random() * 0.13;
          const s1 = s0 * (1.85 + Math.random() * 1.35);
          const shade = 0.78 + Math.random() * 0.34;
          const alpha = clamp(0.24 + intensity * 0.16, 0.16, 0.52);
          this.spawn(px, py, pz, vx, vy * 0.92, vz, life, s0, s1, alpha, shade, 0.0);
        }
      }
    }

    // Dramatic Radial Ballistic Ejecta Curtain when landing from a lunar jump!
    emitLandingBurst(contactPos, normal, impactVel, roverVel) {
      const strength = clamp(impactVel / 9.0, 0.35, 2.2);
      const count = Math.floor(42 * strength);
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 0.15 + Math.random() * 0.35;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const px = contactPos[0] + ca * rad;
        const py = contactPos[1] + 0.08;
        const pz = contactPos[2] + sa * rad;

        const outSpd = (1.6 + Math.random() * 4.8) * strength;
        const upSpd = (1.2 + Math.random() * 3.6) * strength;
        const vx = roverVel[0] * 0.25 + ca * outSpd;
        const vy = upSpd * Math.max(0.5, normal[1]);
        const vz = roverVel[2] * 0.25 + sa * outSpd;

        const isGrain = Math.random() < 0.55;
        const life = clamp(1.4 + (vy / LUNAR_G) * 1.5, 1.1, 5.5);
        if (isGrain) {
          const s = 0.05 + Math.random() * 0.11;
          this.spawn(px, py, pz, vx, vy, vz, life, s, s * 1.2, 0.9, 0.55 + Math.random() * 0.5, 1.0);
        } else {
          const s0 = 0.20 + Math.random() * 0.18;
          this.spawn(px, py, pz, vx * 0.85, vy * 0.78, vz * 0.85, life * 0.85, s0, s0 * 2.8, 0.48, 0.92, 0.0);
        }
      }
    }

    // Cold-gas attitude thruster jet puff in vacuum (expands rapidly & vanishes cleanly)
    emitRcsPuff(worldPos, worldDir, roverVel) {
      for (let i = 0; i < 3; i++) {
        const spd = 8.0 + Math.random() * 5.0;
        const spread = 1.6;
        const vx = roverVel[0] + worldDir[0] * spd + (Math.random() - 0.5) * spread;
        const vy = roverVel[1] + worldDir[1] * spd + (Math.random() - 0.5) * spread;
        const vz = roverVel[2] + worldDir[2] * spd + (Math.random() - 0.5) * spread;
        this.spawn(worldPos[0], worldPos[1], worldPos[2], vx, vy, vz, 0.24 + Math.random() * 0.12, 0.07, 0.42, 0.85, 1.0, 2.0);
      }
    }

    // Pure Vacuum Ballistic Integration (ZERO air drag on dust!)
    update(dt) {
      const h = Math.min(dt, 0.05);
      let i = 0;
      while (i < this.count) {
        this.age[i] += h;
        if (this.age[i] >= this.life[i]) {
          // Swap-remove dead particle in O(1)
          const last = this.count - 1;
          if (i !== last) {
            this.px[i] = this.px[last]; this.py[i] = this.py[last]; this.pz[i] = this.pz[last];
            this.vx[i] = this.vx[last]; this.vy[i] = this.vy[last]; this.vz[i] = this.vz[last];
            this.age[i] = this.age[last]; this.life[i] = this.life[last];
            this.size0[i] = this.size0[last]; this.size1[i] = this.size1[last];
            this.alpha0[i] = this.alpha0[last]; this.shade[i] = this.shade[last];
            this.kind[i] = this.kind[last];
            this.rot[i] = this.rot[last]; this.rotVel[i] = this.rotVel[last];
            this.bounced[i] = this.bounced[last];
          }
          this.count--;
          continue;
        }

        const kind = this.kind[i];
        // Pure vacuum gravity on regolith (no air drag!); RCS gas expands freely in vacuum
        if (kind < 1.5) {
          this.vy[i] -= LUNAR_G * h;
        }

        this.px[i] += this.vx[i] * h;
        this.py[i] += this.vy[i] * h;
        this.pz[i] += this.vz[i] * h;
        this.rot[i] += this.rotVel[i] * h;

        // Check ballistic touchdown back onto lunar surface (only when falling)
        if (kind < 1.5 && this.vy[i] < 0 && this.age[i] > 0.18) {
          const gy = getHeight(this.px[i], this.pz[i]);
          if (this.py[i] <= gy + 0.04) {
            this.py[i] = gy + 0.04;
            if (kind > 0.5 && this.bounced[i] === 0 && Math.abs(this.vy[i]) > 1.0) {
              // Single tiny damped mineral pebble bounce on regolith!
              this.vy[i] = -this.vy[i] * 0.24;
              this.vx[i] *= 0.45;
              this.vz[i] *= 0.45;
              this.bounced[i] = 1;
            } else {
              // Settle cleanly & fade out rapidly (no lingering Earth-like smoke!)
              this.vx[i] *= 0.2;
              this.vy[i] = 0;
              this.vz[i] *= 0.2;
              this.age[i] = Math.max(this.age[i], this.life[i] - 0.28);
            }
          }
        }
        i++;
      }
    }

    render(shader, viewProj, lightVP, camPos, camRight, camUp, sunDir, dustSpriteTex, shadowTex) {
      if (this.count === 0) return;
      const gl = this.gl;

      // Pack active particles into GPU instance buffers
      const posData = this.posSizeBufData;
      const colData = this.colorAgeBufData;
      for (let i = 0; i < this.count; i++) {
        const t = this.age[i] / this.life[i];
        const size = this.size0[i] + (this.size1[i] - this.size0[i]) * Math.pow(t, 0.72);
        // Fast crisp fade-in, smooth fade-out near end of parabolic arc
        const fadeIn = Math.min(1.0, t * 14.0);
        const fadeOut = 1.0 - t * t;
        const alpha = this.alpha0[i] * fadeIn * fadeOut;

        const b = i * 4;
        posData[b] = this.px[i];
        posData[b + 1] = this.py[i];
        posData[b + 2] = this.pz[i];
        posData[b + 3] = size;

        colData[b] = alpha;
        colData[b + 1] = this.shade[i];
        colData[b + 2] = this.kind[i];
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
