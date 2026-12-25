// Procedural Lunar Terrain, Crater Field, Boulders & Persistent Tire Tracks
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  const { clamp, smoothstep, fbm2D, ridged2D, hash2, mulberry32, Vec3, Mat4 } = NS.Math;

  // Curated hero geological features near the landing site for awesome jumps & vistas
  const HERO_CRATERS = [
    // Dramatic launch crater directly ahead of spawn!
    { x: 14, z: -88, r: 28, depth: 7.2, rim: 2.6, peak: 0.0 },
    // Huge Tycho-like terraced crater with central peak to the right-ahead
    { x: 142, z: -155, r: 64, depth: 15.5, rim: 5.2, peak: 3.4 },
    // Crisp high-rim crater to the left
    { x: -78, z: -52, r: 22, depth: 5.6, rim: 2.2, peak: 0.0 },
    // Jump bowl behind-right
    { x: 82, z: 68, r: 30, depth: 7.5, rim: 2.7, peak: 0.0 },
    // Massive scenic crater on the far north horizon
    { x: -35, z: -310, r: 95, depth: 22.0, rim: 8.5, peak: 5.5 },
    // Small sharp craters around the mare
    { x: -32, z: -125, r: 14, depth: 3.4, rim: 1.4, peak: 0.0 },
    { x: 56, z: -48, r: 16, depth: 3.8, rim: 1.5, peak: 0.0 },
  ];

  // Evaluate single realistic impact crater profile at distance d from center
  function craterProfile(d, r, depth, rimHeight, peakHeight = 0) {
    const nr = d / r;
    if (nr >= 1.85) return 0;
    if (nr < 1.0) {
      // Smooth parabolic impact bowl with optional central rebound peak
      const bowl = -depth * Math.pow(1.0 - nr * nr, 1.35);
      // Blend smoothly up to rim crest at nr = 1.0
      const rimLip = rimHeight * Math.pow(nr, 3.2);
      const peak = peakHeight > 0 ? peakHeight * Math.exp(-nr * nr * 14.0) : 0;
      return bowl + rimLip + peak;
    } else {
      // Raised ejecta rim decaying smoothly outward (ideal natural jump ramp!)
      const t = (nr - 1.0) / 0.85;
      const decay = Math.pow(1.0 - t, 2.2);
      return rimHeight * decay;
    }
  }

  // Multi-scale procedural craters distributed on deterministic grid cells
  function sampleProceduralCraters(x, z, cellSize, minR, maxR, density) {
    const gx = Math.floor(x / cellSize);
    const gz = Math.floor(z / cellSize);
    let h = 0;
    let ejecta = 0;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = gx + dx;
        const cz = gz + dz;
        const p = hash2(cx * 31 + 7, cz * 47 + 13);
        if (p > density) continue;
        const ox = (cx + 0.18 + hash2(cx * 17 + 3, cz * 29 + 5) * 0.64) * cellSize;
        const oz = (cz + 0.18 + hash2(cx * 23 + 11, cz * 19 + 2) * 0.64) * cellSize;
        // Keep the landing zone around (0, 0) clear of big procedural craters
        if (ox * ox + oz * oz < 55 * 55) continue;
        const r = minR + Math.pow(hash2(cx * 13 + 9, cz * 37 + 1), 1.6) * (maxR - minR);
        const distSq = (x - ox) * (x - ox) + (z - oz) * (z - oz);
        const maxD = r * 1.85;
        if (distSq < maxD * maxD) {
          const d = Math.sqrt(distSq);
          const depth = r * 0.21;
          const rim = r * 0.085;
          h += craterProfile(d, r, depth, rim, r > 42 ? r * 0.04 : 0);
          const nr = d / r;
          if (nr > 0.75 && nr < 1.85) {
            ejecta = Math.max(ejecta, (1.0 - Math.abs(nr - 1.15) / 0.7) * 0.6);
          }
        }
      }
    }
    return { h, ejecta };
  }

  // Hadley-style sinuous Lunar Rille (canyon jump!) winding across z ~ -185.. -230
  function sampleLunarRille(x, z) {
    const rilleZ = -195 + Math.sin(x * 0.014) * 32 + Math.cos(x * 0.006) * 18;
    const dist = Math.abs(z - rilleZ);
    const halfWidth = 17.5 + Math.sin(x * 0.025) * 3.0;
    if (dist > halfWidth * 2.2) return 0;
    const u = dist / halfWidth;
    if (u < 1.0) {
      // Deep canyon trough
      return -11.5 * Math.pow(1.0 - u * u, 1.6);
    } else {
      // Subtle raised volcanic levee bank on each side -> awesome jump lips across the canyon!
      const t = (u - 1.0) / 1.2;
      return 2.4 * Math.sin((1.0 - t) * Math.PI) * (1.0 - t);
    }
  }

  // Main continuous deterministic lunar heightfield (meters)
  function getHeight(x, z) {
    // 1. Broad rolling lunar maria + distant highland mountain ridges
    const distFromOrigin = Math.hypot(x, z);
    const maria = fbm2D(x * 0.0032, z * 0.0032, 4, 2.05, 0.48) * 18.0;
    const meso = fbm2D(x * 0.015 + 11.4, z * 0.015 - 7.2, 3, 2.1, 0.45) * 2.6;
    const micro = fbm2D(x * 0.085, z * 0.085, 2, 2.0, 0.5) * 0.24;

    // Dramatic lunar Apennine-like mountain ring far away (> 380m) for jaw-dropping horizons
    const mountainMask = smoothstep(320, 780, distFromOrigin);
    const mountains = ridged2D(x * 0.0018 + 4.2, z * 0.0018 - 2.9, 4) * 135.0 * mountainMask;

    // Flatten the immediate lander touchdown pad around (0, 0) smoothly
    const padFlat = smoothstep(14, 48, distFromOrigin);
    let h = (maria + meso) * padFlat + micro * smoothstep(6, 20, distFromOrigin) + mountains;

    // 2. Hero craters
    for (let i = 0; i < HERO_CRATERS.length; i++) {
      const c = HERO_CRATERS[i];
      const dx = x - c.x, dz = z - c.z;
      const maxD = c.r * 1.85;
      if (dx * dx + dz * dz < maxD * maxD) {
        h += craterProfile(Math.hypot(dx, dz), c.r, c.depth, c.rim, c.peak);
      }
    }

    // 3. Lunar Rille canyon
    h += sampleLunarRille(x, z);

    // 4. Two procedural crater octaves (large & medium-small)
    const cLarge = sampleProceduralCraters(x, z, 150, 18, 48, 0.55);
    const cSmall = sampleProceduralCraters(x, z, 42, 3.5, 11, 0.48);
    h += cLarge.h + cSmall.h * smoothstep(16, 36, distFromOrigin);

    return h;
  }

  // Exact surface normal + geological albedo variation (bright ejecta vs dark basalt)
  function getNormal(x, z, out = Vec3.create()) {
    const eps = 0.35;
    const hL = getHeight(x - eps, z);
    const hR = getHeight(x + eps, z);
    const hD = getHeight(x, z - eps);
    const hU = getHeight(x, z + eps);
    Vec3.set(out, hL - hR, 2.0 * eps, hD - hU);
    return Vec3.norm(out, out);
  }

  function getSurfaceBrightness(x, z, ny) {
    // Steeper crater walls expose fresher brighter anorthosite; flat maria are darker basalt
    const slopeExpose = clamp((1.0 - ny) * 2.2, 0, 0.45);
    const broad = fbm2D(x * 0.006 + 31.2, z * 0.006 - 19.7, 3) * 0.25;
    let ejecta = 0;
    for (let i = 0; i < HERO_CRATERS.length; i++) {
      const c = HERO_CRATERS[i];
      const d = Math.hypot(x - c.x, z - c.z) / c.r;
      if (d > 0.7 && d < 2.2) {
        // Radial ray streaks around hero craters
        const ang = Math.atan2(z - c.z, x - c.x);
        const rays = 0.65 + 0.35 * Math.sin(ang * 9.0 + i * 2.3) * Math.cos(ang * 5.0 - i);
        ejecta = Math.max(ejecta, (1.0 - Math.abs(d - 1.05) / 1.15) * 0.35 * rays);
      }
    }
    return clamp(0.76 + broad + slopeExpose + ejecta, 0.42, 1.38);
  }

  // ---- Chunked LOD Terrain Manager (Crack-free with Vertical Skirts) ----
  const CHUNK_SIZE = 96; // meters

  class LunarTerrain {
    constructor(gl) {
      this.gl = gl;
      this.chunks = new Map();
      this.rockMeshes = [
        NS.GL.createMesh(gl, NS.GL.makeRock(101)),
        NS.GL.createMesh(gl, NS.GL.makeRock(207)),
        NS.GL.createMesh(gl, NS.GL.makeRock(319)),
      ];
      this.horizonMesh = null;
      this.horizonCenter = [1e9, 1e9];
      this.activeRocks = []; // { x, y, z, r, mat, meshIdx } for collision & rendering

      // Persistent dynamic tire tracks canvas (toroidal world-space mapping!)
      this.trackTexSize = 512;
      this.trackWorldSpan = 128; // 128m x 128m = 4 texels/meter resolution!
      this.trackCanvas = document.createElement('canvas');
      this.trackCanvas.width = this.trackTexSize;
      this.trackCanvas.height = this.trackTexSize;
      this.trackCtx = this.trackCanvas.getContext('2d');
      this.trackCtx.fillStyle = 'rgb(0, 128, 128)'; // R=depth, G=nx, B=nz
      this.trackCtx.fillRect(0, 0, this.trackTexSize, this.trackTexSize);
      this.trackTex = NS.Textures.createTexture2D(gl, this.trackTexSize, this.trackTexSize, this.trackCanvas, {
        mipmap: false,
        wrap: gl.REPEAT,
      });
      this.trackOriginX = 0;
      this.trackOriginZ = 0;
      this.trackDirty = false;
      this.lastClearedCellX = 0;
      this.lastClearedCellZ = 0;
    }

    buildChunkGeometry(cx, cz, res) {
      const originX = cx * CHUNK_SIZE;
      const originZ = cz * CHUNK_SIZE;
      const step = CHUNK_SIZE / res;
      const cols = res + 1;
      const mainVerts = cols * cols;
      // Add 4-edge skirts so LOD seams never show a gap
      const skirtVerts = cols * 4;
      const totalVerts = mainVerts + skirtVerts;

      const positions = new Float32Array(totalVerts * 3);
      const normals = new Float32Array(totalVerts * 3);
      const uvs = new Float32Array(totalVerts * 2);
      const colors = new Float32Array(totalVerts * 4);
      const nTmp = Vec3.create();

      for (let j = 0; j < cols; j++) {
        const wz = originZ + j * step;
        for (let i = 0; i < cols; i++) {
          const wx = originX + i * step;
          const idx = j * cols + i;
          const wy = getHeight(wx, wz);
          getNormal(wx, wz, nTmp);
          const bright = getSurfaceBrightness(wx, wz, nTmp[1]);

          positions[idx * 3] = wx;
          positions[idx * 3 + 1] = wy;
          positions[idx * 3 + 2] = wz;
          normals[idx * 3] = nTmp[0];
          normals[idx * 3 + 1] = nTmp[1];
          normals[idx * 3 + 2] = nTmp[2];
          uvs[idx * 2] = wx * 0.14;
          uvs[idx * 2 + 1] = wz * 0.14;
          colors[idx * 4] = bright;
          colors[idx * 4 + 1] = bright;
          colors[idx * 4 + 2] = bright;
          colors[idx * 4 + 3] = 1.0;
        }
      }

      const indices = [];
      for (let j = 0; j < res; j++) {
        for (let i = 0; i < res; i++) {
          const a = j * cols + i;
          const b = a + 1;
          const c = a + cols;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }

      // Build downward vertical skirts along the 4 boundaries
      const skirtDrop = 6.0;
      let sv = mainVerts;
      const addSkirtEdge = (edgeIndices, flip) => {
        const startSv = sv;
        for (let k = 0; k < edgeIndices.length; k++) {
          const src = edgeIndices[k];
          positions[sv * 3] = positions[src * 3];
          positions[sv * 3 + 1] = positions[src * 3 + 1] - skirtDrop;
          positions[sv * 3 + 2] = positions[src * 3 + 2];
          normals[sv * 3] = normals[src * 3];
          normals[sv * 3 + 1] = normals[src * 3 + 1];
          normals[sv * 3 + 2] = normals[src * 3 + 2];
          uvs[sv * 2] = uvs[src * 2];
          uvs[sv * 2 + 1] = uvs[src * 2 + 1];
          colors[sv * 4] = colors[src * 4];
          colors[sv * 4 + 1] = colors[src * 4 + 1];
          colors[sv * 4 + 2] = colors[src * 4 + 2];
          colors[sv * 4 + 3] = 1.0;
          sv++;
        }
        for (let k = 0; k < edgeIndices.length - 1; k++) {
          const a = edgeIndices[k], b = edgeIndices[k + 1];
          const c = startSv + k, d = startSv + k + 1;
          if (flip) indices.push(a, c, b, b, c, d);
          else indices.push(a, b, c, b, d, c);
        }
      };

      const topE = [], botE = [], leftE = [], rightE = [];
      for (let i = 0; i < cols; i++) {
        topE.push(i);
        botE.push(res * cols + i);
        leftE.push(i * cols);
        rightE.push(i * cols + res);
      }
      addSkirtEdge(topE, false);
      addSkirtEdge(botE, true);
      addSkirtEdge(leftE, true);
      addSkirtEdge(rightE, false);

      return NS.GL.createMesh(this.gl, {
        positions, normals, uvs, colors,
        indices: totalVerts > 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
      });
    }

    // Generate deterministic boulders for a chunk
    buildChunkRocks(cx, cz) {
      const rng = mulberry32(((cx * 73856093) ^ (cz * 19349663) ^ 0x51a7) >>> 0);
      const rocks = [];
      const count = 9 + ((rng() * 8) | 0);
      for (let i = 0; i < count; i++) {
        const wx = (cx + rng()) * CHUNK_SIZE;
        const wz = (cz + rng()) * CHUNK_SIZE;
        // Keep spawn area & primary forward launch lane uncluttered
        if (wx * wx + wz * wz < 24 * 24) continue;
        if (Math.abs(wx - 4) < 12 && wz < 5 && wz > -72) continue;

        const wy = getHeight(wx, wz);
        const r = 0.28 + Math.pow(rng(), 2.3) * 2.2;
        const sx = r * (0.85 + rng() * 0.45);
        const sy = r * (0.65 + rng() * 0.45);
        const sz = r * (0.85 + rng() * 0.45);
        const mat = Mat4.create();
        Mat4.fromTranslation(mat, wx, wy + sy * 0.22, wz);
        Mat4.rotateY(mat, mat, rng() * Math.PI * 2);
        Mat4.rotateX(mat, mat, (rng() - 0.5) * 0.45);
        Mat4.scale(mat, mat, sx, sy, sz);
        rocks.push({
          x: wx, y: wy + sy * 0.22, z: wz,
          r: Math.max(sx, sz) * 0.78,
          colR: Math.max(sx, sz) * 0.75,
          mat,
          meshIdx: (rng() * this.rockMeshes.length) | 0,
        });
      }
      return rocks;
    }

    // Distant horizon skirt covering ±1600m around the player so Moon looks vast & infinite
    rebuildHorizon(centerX, centerZ) {
      if (this.horizonMesh) this.horizonMesh.destroy();
      const span = 2800;
      const res = 76;
      const step = span / res;
      const cols = res + 1;
      const ox = centerX - span * 0.5;
      const oz = centerZ - span * 0.5;

      const positions = new Float32Array(cols * cols * 3);
      const normals = new Float32Array(cols * cols * 3);
      const uvs = new Float32Array(cols * cols * 2);
      const colors = new Float32Array(cols * cols * 4);
      const nTmp = Vec3.create();

      for (let j = 0; j < cols; j++) {
        const wz = oz + j * step;
        for (let i = 0; i < cols; i++) {
          const wx = ox + i * step;
          const idx = j * cols + i;
          // Push down slightly under detailed chunks so detailed chunks always win depth test cleanly
          const dx = Math.abs(wx - centerX);
          const dz = Math.abs(wz - centerZ);
          const innerSink = (dx < 210 && dz < 210) ? -14.0 : -0.6;
          // Subtle lunar curvature drop-off at extreme distance (Moon radius = 1737km, exaggerated slightly for visual horizon!)
          const d2 = (wx - centerX) * (wx - centerX) + (wz - centerZ) * (wz - centerZ);
          const curveDrop = -d2 / 65000.0;
          const wy = getHeight(wx, wz) + innerSink + curveDrop;
          getNormal(wx, wz, nTmp);
          const bright = getSurfaceBrightness(wx, wz, nTmp[1]);

          positions[idx * 3] = wx;
          positions[idx * 3 + 1] = wy;
          positions[idx * 3 + 2] = wz;
          normals[idx * 3] = nTmp[0];
          normals[idx * 3 + 1] = nTmp[1];
          normals[idx * 3 + 2] = nTmp[2];
          uvs[idx * 2] = wx * 0.08;
          uvs[idx * 2 + 1] = wz * 0.08;
          colors[idx * 4] = bright;
          colors[idx * 4 + 1] = bright;
          colors[idx * 4 + 2] = bright;
          colors[idx * 4 + 3] = 0.0; // 0 = disable track texture lookup on far horizon
        }
      }

      const indices = [];
      for (let j = 0; j < res; j++) {
        for (let i = 0; i < res; i++) {
          const a = j * cols + i;
          indices.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
        }
      }
      this.horizonMesh = NS.GL.createMesh(this.gl, {
        positions, normals, uvs, colors, indices: new Uint16Array(indices),
      });
      this.horizonCenter = [centerX, centerZ];
    }

    update(roverX, roverZ) {
      const cx = Math.floor(roverX / CHUNK_SIZE);
      const cz = Math.floor(roverZ / CHUNK_SIZE);
      const needed = new Set();

      // 5x5 chunk grid around rover: inner 3x3 at high res (48 -> 2m), outer ring at 24 -> 4m
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          const gx = cx + dx;
          const gz = cz + dz;
          const res = (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) ? 48 : 24;
          const key = `${gx},${gz},${res}`;
          needed.add(key);
          if (!this.chunks.has(key)) {
            this.chunks.set(key, {
              gx, gz, res,
              mesh: this.buildChunkGeometry(gx, gz, res),
              rocks: Math.abs(dx) <= 1 && Math.abs(dz) <= 1 ? this.buildChunkRocks(gx, gz) : [],
            });
          }
        }
      }

      // Prune stale chunks & gather active rocks
      this.activeRocks.length = 0;
      for (const [key, ch] of this.chunks.entries()) {
        if (!needed.has(key)) {
          ch.mesh.destroy();
          this.chunks.delete(key);
        } else if (ch.rocks.length > 0) {
          for (let i = 0; i < ch.rocks.length; i++) this.activeRocks.push(ch.rocks[i]);
        }
      }

      // Snap distant horizon every 192m
      const hx = Math.round(roverX / 192) * 192;
      const hz = Math.round(roverZ / 192) * 192;
      if (hx !== this.horizonCenter[0] || hz !== this.horizonCenter[1]) {
        this.rebuildHorizon(hx, hz);
      }

      // Clear toroidal strips of the tire-track texture as the rover drives far
      this.updateTrackWindow(roverX, roverZ);
    }

    updateTrackWindow(roverX, roverZ) {
      const texelsPerMeter = this.trackTexSize / this.trackWorldSpan;
      const cellX = Math.floor(roverX * texelsPerMeter);
      const cellZ = Math.floor(roverZ * texelsPerMeter);
      const half = this.trackTexSize >> 1;

      if (Math.abs(cellX - this.lastClearedCellX) > 4 || Math.abs(cellZ - this.lastClearedCellZ) > 4) {
        const ctx = this.trackCtx;
        ctx.fillStyle = 'rgb(0, 128, 128)';
        const dx = clamp(cellX - this.lastClearedCellX, -64, 64);
        const dz = clamp(cellZ - this.lastClearedCellZ, -64, 64);
        if (dx !== 0) {
          const steps = Math.abs(dx);
          const dir = Math.sign(dx);
          for (let i = 0; i < steps; i++) {
            const col = ((this.lastClearedCellX + dir * (half + i)) % this.trackTexSize + this.trackTexSize) % this.trackTexSize;
            ctx.fillRect(col, 0, 2, this.trackTexSize);
          }
          this.lastClearedCellX = cellX;
          this.trackDirty = true;
        }
        if (dz !== 0) {
          const steps = Math.abs(dz);
          const dir = Math.sign(dz);
          for (let i = 0; i < steps; i++) {
            const row = ((this.lastClearedCellZ + dir * (half + i)) % this.trackTexSize + this.trackTexSize) % this.trackTexSize;
            ctx.fillRect(0, row, this.trackTexSize, 2);
          }
          this.lastClearedCellZ = cellZ;
          this.trackDirty = true;
        }
      }
    }

    // Stamp a wheel's chevron tread imprint into the rolling world-space track map
    stampTireTrack(wx, wz, dirX, dirZ, loadIntensity) {
      const texelsPerMeter = this.trackTexSize / this.trackWorldSpan;
      const tx = (((wx * texelsPerMeter) % this.trackTexSize) + this.trackTexSize) % this.trackTexSize;
      const tz = (((wz * texelsPerMeter) % this.trackTexSize) + this.trackTexSize) % this.trackTexSize;
      const ctx = this.trackCtx;
      const alpha = clamp(loadIntensity * 0.55, 0.08, 0.72);
      const ang = Math.atan2(dirZ, dirX);

      // Draw rotated tread bar (handles toroidal wrap if near edge)
      const drawAt = (px, py) => {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(ang);
        // Darkened pressed center + subtle raised outer edges encoded in R channel
        ctx.fillStyle = `rgba(235, 128, 128, ${alpha})`;
        ctx.fillRect(-1.4, -1.6, 2.8, 3.2);
        // Subtle chevron groove rib
        ctx.fillStyle = `rgba(110, 128, 128, ${alpha * 0.45})`;
        ctx.fillRect(-0.5, -1.5, 1.0, 3.0);
        ctx.restore();
      };

      drawAt(tx, tz);
      if (tx < 5) drawAt(tx + this.trackTexSize, tz);
      else if (tx > this.trackTexSize - 5) drawAt(tx - this.trackTexSize, tz);
      if (tz < 5) drawAt(tx, tz + this.trackTexSize);
      else if (tz > this.trackTexSize - 5) drawAt(tx, tz - this.trackTexSize);

      this.trackDirty = true;
    }

    uploadTracksIfDirty() {
      if (!this.trackDirty) return;
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.trackTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.trackCanvas);
      gl.bindTexture(gl.TEXTURE_2D, null);
      this.trackDirty = false;
    }
  }

  NS.Terrain = {
    getHeight,
    getNormal,
    getSurfaceBrightness,
    LunarTerrain,
    HERO_CRATERS,
  };
})(window.LunarSim);
