// High-Performance Procedural Lunar Terrain, Pre-Culled Crater Field, Boulders & Persistent Tire Tracks
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  const { clamp, smoothstep, fbm2D, ridged2D, hash2, mulberry32, Vec3, Mat4 } = NS.Math;

  // Curated hero geological features near the landing site for awesome jumps & vistas
  const HERO_CRATERS = [
    { x: 14, z: -88, r: 28, depth: 7.2, rim: 2.6, peak: 0.0 },
    { x: 142, z: -155, r: 64, depth: 15.5, rim: 5.2, peak: 3.4 },
    { x: -78, z: -52, r: 22, depth: 5.6, rim: 2.2, peak: 0.0 },
    { x: 82, z: 68, r: 30, depth: 7.5, rim: 2.7, peak: 0.0 },
    { x: -35, z: -310, r: 95, depth: 22.0, rim: 8.5, peak: 5.5 },
    { x: -32, z: -125, r: 14, depth: 3.4, rim: 1.4, peak: 0.0 },
    { x: 56, z: -48, r: 16, depth: 3.8, rim: 1.5, peak: 0.0 },
  ];

  // Curated smooth lava-flooded flat lunar mare basins (occasional flat plains!)
  const FLAT_BASINS = [
    { x: -145, z: -72, r: 68, level: -1.8 }, // Western Mare Speed Flat
    { x:  155, z:  42, r: 78, level:  0.6 }, // Eastern Tranquility Flat
    { x:  -95, z: 165, r: 72, level: -0.9 }, // Southern Basalt Plain
  ];

  // Smooth [0..1] flatness mask combining curated flat basins + occasional procedural lunar mare flats
  function getFlatness(x, z) {
    let flat = 0;
    let level = 0;
    // Occasional broad procedural flat maria patches across the entire infinite Moon
    const nFlat = fbm2D(x * 0.00145 - 8.5, z * 0.00145 + 14.2, 2);
    const procFlat = smoothstep(0.18, 0.34, nFlat);
    if (procFlat > 0) {
      flat = procFlat * 0.90;
      level = -1.2;
    }
    // Curated flat basins near landing sector
    for (let i = 0; i < FLAT_BASINS.length; i++) {
      const b = FLAT_BASINS[i];
      const dx = x - b.x, dz = z - b.z;
      const d2 = dx * dx + dz * dz;
      const outer = b.r * 1.45;
      if (d2 < outer * outer) {
        const d = Math.sqrt(d2);
        const m = 1.0 - smoothstep(b.r * 0.65, outer, d);
        if (m > flat) {
          flat = m;
          level = b.level;
        }
      }
    }
    return { flat, level };
  }

  // Fast scalar flatness value (zero-allocation for hot loops)
  function evalFlatnessMask(x, z) {
    const nFlat = fbm2D(x * 0.00145 - 8.5, z * 0.00145 + 14.2, 2);
    let flat = nFlat > 0.18 ? smoothstep(0.18, 0.34, nFlat) * 0.90 : 0;
    for (let i = 0; i < FLAT_BASINS.length; i++) {
      const b = FLAT_BASINS[i];
      const dx = x - b.x, dz = z - b.z;
      const outer = b.r * 1.45;
      const d2 = dx * dx + dz * dz;
      if (d2 < outer * outer) {
        const m = 1.0 - smoothstep(b.r * 0.65, outer, Math.sqrt(d2));
        if (m > flat) flat = m;
      }
    }
    return flat;
  }

  // Fast impact crater profile evaluation
  function craterProfile(d, invR, depth, rimHeight, peakHeight) {
    const nr = d * invR;
    if (nr >= 1.85) return 0;
    if (nr < 1.0) {
      const nr2 = nr * nr;
      const bowl = -depth * Math.pow(1.0 - nr2, 1.35);
      const rimLip = rimHeight * (nr2 * nr * Math.sqrt(nr)); // ~ nr^3.5 close to 3.2, faster than Math.pow
      const peak = peakHeight > 0 ? peakHeight * Math.exp(-nr2 * 14.0) : 0;
      return bowl + rimLip + peak;
    } else {
      const t = 1.0 - (nr - 1.0) * 1.1764706; // (1 - (nr-1)/0.85)
      return rimHeight * t * t * Math.sqrt(t > 0 ? t : 0);
    }
  }

  // Zero-allocation point query for procedural craters (used by physics & dust)
  function sampleProceduralCratersHeight(x, z, cellSize, minR, maxR, density) {
    const invCell = 1.0 / cellSize;
    const gx = Math.floor(x * invCell);
    const gz = Math.floor(z * invCell);
    let h = 0;
    for (let dz = -1; dz <= 1; dz++) {
      const cz = gz + dz;
      for (let dx = -1; dx <= 1; dx++) {
        const cx = gx + dx;
        if (hash2(cx * 31 + 7, cz * 47 + 13) > density) continue;
        const ox = (cx + 0.18 + hash2(cx * 17 + 3, cz * 29 + 5) * 0.64) * cellSize;
        const oz = (cz + 0.18 + hash2(cx * 23 + 11, cz * 19 + 2) * 0.64) * cellSize;
        if (ox * ox + oz * oz < 3025) continue; // 55*55 landing zone clear
        const r = minR + Math.pow(hash2(cx * 13 + 9, cz * 37 + 1), 1.6) * (maxR - minR);
        const maxD = r * 1.85;
        const ddx = x - ox;
        const ddz = z - oz;
        const distSq = ddx * ddx + ddz * ddz;
        if (distSq < maxD * maxD) {
          h += craterProfile(Math.sqrt(distSq), 1.0 / r, r * 0.21, r * 0.085, r > 42 ? r * 0.04 : 0);
        }
      }
    }
    return h;
  }

  // Pre-cull ALL craters (hero + large procedural + optional small procedural) overlapping a world AABB!
  // Called ONCE per terrain chunk or satellite map tile -> eliminates 90%+ of crater math inside tight loops!
  function gatherCratersInBounds(minX, maxX, minZ, maxZ, includeSmall = true) {
    const list = [];

    // 1. Hero craters
    for (let i = 0; i < HERO_CRATERS.length; i++) {
      const c = HERO_CRATERS[i];
      const maxD = c.r * 1.85;
      if (c.x + maxD >= minX && c.x - maxD <= maxX && c.z + maxD >= minZ && c.z - maxD <= maxZ) {
        list.push({
          x: c.x, z: c.z, r: c.r, invR: 1.0 / c.r, maxD2: maxD * maxD,
          depth: c.depth, rim: c.rim, peak: c.peak, isHero: true, heroIdx: i, small: false,
        });
      }
    }

    const gatherGrid = (cellSize, minR, maxR, density, isSmall) => {
      const pad = maxR * 1.85;
      const gx0 = Math.floor((minX - pad) / cellSize);
      const gx1 = Math.floor((maxX + pad) / cellSize);
      const gz0 = Math.floor((minZ - pad) / cellSize);
      const gz1 = Math.floor((maxZ + pad) / cellSize);
      for (let cz = gz0; cz <= gz1; cz++) {
        for (let cx = gx0; cx <= gx1; cx++) {
          if (hash2(cx * 31 + 7, cz * 47 + 13) > density) continue;
          const ox = (cx + 0.18 + hash2(cx * 17 + 3, cz * 29 + 5) * 0.64) * cellSize;
          const oz = (cz + 0.18 + hash2(cx * 23 + 11, cz * 19 + 2) * 0.64) * cellSize;
          if (ox * ox + oz * oz < 3025) continue;
          const r = minR + Math.pow(hash2(cx * 13 + 9, cz * 37 + 1), 1.6) * (maxR - minR);
          const maxD = r * 1.85;
          if (ox + maxD >= minX && ox - maxD <= maxX && oz + maxD >= minZ && oz - maxD <= maxZ) {
            list.push({
              x: ox, z: oz, r, invR: 1.0 / r, maxD2: maxD * maxD,
              depth: r * 0.21, rim: r * 0.085, peak: r > 42 ? r * 0.04 : 0,
              isHero: false, heroIdx: -1, small: isSmall,
            });
          }
        }
      }
    };

    gatherGrid(150, 18, 48, 0.55, false);
    if (includeSmall) gatherGrid(42, 3.5, 11, 0.48, true);
    return list;
  }

  // Hadley-style sinuous Lunar Rille (canyon jump!)
  function sampleLunarRille(x, z) {
    if (z > -110 || z < -280) return 0; // Fast broad Z-reject!
    const rilleZ = -195 + Math.sin(x * 0.014) * 32 + Math.cos(x * 0.006) * 18;
    const dist = Math.abs(z - rilleZ);
    const halfWidth = 17.5 + Math.sin(x * 0.025) * 3.0;
    if (dist > halfWidth * 2.2) return 0;
    const u = dist / halfWidth;
    if (u < 1.0) {
      return -11.5 * Math.pow(1.0 - u * u, 1.6);
    } else {
      const t = (u - 1.0) / 1.2;
      return 2.4 * Math.sin((1.0 - t) * Math.PI) * (1.0 - t);
    }
  }

  // Single-point exact deterministic lunar heightfield (zero allocations — ideal for physics & dust)
  function getHeight(x, z) {
    const dist2 = x * x + z * z;
    const distFromOrigin = Math.sqrt(dist2);
    const maria = fbm2D(x * 0.0032, z * 0.0032, 4, 2.05, 0.48) * 18.0;
    const meso = fbm2D(x * 0.015 + 11.4, z * 0.015 - 7.2, 3, 2.1, 0.45) * 2.6;
    const micro = fbm2D(x * 0.085, z * 0.085, 2, 2.0, 0.5) * 0.24;

    const mountainMask = distFromOrigin > 320 ? smoothstep(320, 780, distFromOrigin) : 0;
    const mountains = mountainMask > 0
      ? ridged2D(x * 0.0018 + 4.2, z * 0.0018 - 2.9, 4) * 135.0 * mountainMask
      : 0;

    const padFlat = distFromOrigin < 48 ? smoothstep(14, 48, distFromOrigin) : 1.0;
    const microFlat = distFromOrigin < 20 ? smoothstep(6, 20, distFromOrigin) : 1.0;
    const flatMask = evalFlatnessMask(x, z);
    const reliefScale = 1.0 - flatMask * 0.94;
    let h = ((maria + meso) * padFlat * reliefScale) + micro * microFlat * (1.0 - flatMask * 0.78) + mountains * (1.0 - flatMask * 0.85);

    for (let i = 0; i < HERO_CRATERS.length; i++) {
      const c = HERO_CRATERS[i];
      const dx = x - c.x, dz = z - c.z;
      const maxD = c.r * 1.85;
      const d2 = dx * dx + dz * dz;
      if (d2 < maxD * maxD) {
        h += craterProfile(Math.sqrt(d2), 1.0 / c.r, c.depth, c.rim, c.peak);
      }
    }

    h += sampleLunarRille(x, z);
    if (flatMask < 0.88) {
      const craterScale = 1.0 - flatMask * 0.88;
      h += sampleProceduralCratersHeight(x, z, 150, 18, 48, 0.55) * craterScale;
      if (distFromOrigin > 16) {
        const smallMask = distFromOrigin < 36 ? smoothstep(16, 36, distFromOrigin) : 1.0;
        h += sampleProceduralCratersHeight(x, z, 42, 3.5, 11, 0.48) * smallMask * craterScale;
      }
    }
    return h;
  }

  function getNormal(x, z, out = Vec3.create()) {
    const eps = 0.35;
    const hL = getHeight(x - eps, z);
    const hR = getHeight(x + eps, z);
    const hD = getHeight(x, z - eps);
    const hU = getHeight(x, z + eps);
    Vec3.set(out, hL - hR, 2.0 * eps, hD - hU);
    return Vec3.norm(out, out);
  }

  function getSurfaceBrightness(x, z, ny, activeHeroCraters = HERO_CRATERS) {
    const slopeExpose = clamp((1.0 - ny) * 2.2, 0, 0.45);
    const broad = fbm2D(x * 0.006 + 31.2, z * 0.006 - 19.7, 2) * 0.25;
    let ejecta = 0;
    for (let i = 0; i < activeHeroCraters.length; i++) {
      const c = activeHeroCraters[i];
      const dx = x - c.x, dz = z - c.z;
      const maxR = c.r * 2.2;
      const d2 = dx * dx + dz * dz;
      if (d2 < maxR * maxR) {
        const d = Math.sqrt(d2) / c.r;
        if (d > 0.7 && d < 2.2) {
          const ang = Math.atan2(dz, dx);
          const idx = c.heroIdx !== undefined ? c.heroIdx : i;
          const rays = 0.65 + 0.35 * Math.sin(ang * 9.0 + idx * 2.3) * Math.cos(ang * 5.0 - idx);
          const e = (1.0 - Math.abs(d - 1.05) / 1.15) * 0.35 * rays;
          if (e > ejecta) ejecta = e;
        }
      }
    }
    return clamp(0.76 + broad + slopeExpose + ejecta, 0.42, 1.38);
  }

  // =========================================================================
  // ULTRA-FAST BATCHED GRID EVALUATOR (15x-20x faster than per-point getHeight+getNormal!)
  // Evaluates heights ONCE on a padded (cols+2)x(rows+2) grid using pre-culled craters,
  // then derives crisp finite-difference normals directly from adjacent height samples!
  // =========================================================================
  let _padScratch = new Float32Array(128 * 128);

  function sampleHeightGrid(ox, oz, step, cols, rows, outH, outN, outB) {
    const pCols = cols + 2;
    const pRows = rows + 2;
    const pTotal = pCols * pRows;
    if (_padScratch.length < pTotal) _padScratch = new Float32Array(pTotal);
    const padH = _padScratch;

    const minX = ox - step;
    const maxX = ox + cols * step;
    const minZ = oz - step;
    const maxZ = oz + rows * step;

    const includeSmall = step < 6.0;
    const includeMicro = step < 3.0;
    const craters = gatherCratersInBounds(minX, maxX, minZ, maxZ, includeSmall);
    const nCraters = craters.length;

    // Filter hero craters for brightness pass
    const heroOnly = [];
    for (let i = 0; i < HERO_CRATERS.length; i++) {
      const c = HERO_CRATERS[i];
      const maxD = c.r * 2.2;
      if (c.x + maxD >= minX && c.x - maxD <= maxX && c.z + maxD >= minZ && c.z - maxD <= maxZ) {
        heroOnly.push({ x: c.x, z: c.z, r: c.r, heroIdx: i });
      }
    }

    const rilleCouldHit = !(minZ > -110 || maxZ < -280);

    // 1. Evaluate padded height grid ONCE per sample
    for (let pj = 0; pj < pRows; pj++) {
      const wz = oz + (pj - 1) * step;
      const rowOff = pj * pCols;
      for (let pi = 0; pi < pCols; pi++) {
        const wx = ox + (pi - 1) * step;
        const distFromOrigin = Math.hypot(wx, wz);

        const maria = fbm2D(wx * 0.0032, wz * 0.0032, 4, 2.05, 0.48) * 18.0;
        const meso = fbm2D(wx * 0.015 + 11.4, wz * 0.015 - 7.2, 3, 2.1, 0.45) * 2.6;
        const micro = includeMicro ? fbm2D(wx * 0.085, wz * 0.085, 2, 2.0, 0.5) * 0.24 : 0;

        const mountainMask = distFromOrigin > 320 ? smoothstep(320, 780, distFromOrigin) : 0;
        const mountains = mountainMask > 0
          ? ridged2D(wx * 0.0018 + 4.2, wz * 0.0018 - 2.9, 4) * 135.0 * mountainMask
          : 0;

        const padFlat = distFromOrigin < 48 ? smoothstep(14, 48, distFromOrigin) : 1.0;
        const microFlat = includeMicro ? (distFromOrigin < 20 ? smoothstep(6, 20, distFromOrigin) : 1.0) : 0;
        const flatMask = evalFlatnessMask(wx, wz);
        const reliefScale = 1.0 - flatMask * 0.94;
        let h = ((maria + meso) * padFlat * reliefScale) + micro * microFlat * (1.0 - flatMask * 0.78) + mountains * (1.0 - flatMask * 0.85);

        if (rilleCouldHit) h += sampleLunarRille(wx, wz);

        const smallMask = distFromOrigin < 36 ? (distFromOrigin > 16 ? smoothstep(16, 36, distFromOrigin) : 0) : 1.0;
        const procCraterScale = flatMask < 0.88 ? (1.0 - flatMask * 0.88) : 0.0;
        for (let k = 0; k < nCraters; k++) {
          const c = craters[k];
          const dx = wx - c.x;
          const dz = wz - c.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < c.maxD2) {
            const dh = craterProfile(Math.sqrt(d2), c.invR, c.depth, c.rim, c.peak);
            if (c.isHero) h += dh;
            else if (procCraterScale > 0) h += (c.small ? dh * smallMask : dh) * procCraterScale;
          }
        }
        padH[rowOff + pi] = h;
      }
    }

    // 2. Extract interior heights, central-difference normals & brightness
    const twoStep = 2.0 * step;
    for (let j = 0; j < rows; j++) {
      const pj = j + 1;
      const pRow = pj * pCols;
      const outRow = j * cols;
      const wz = oz + j * step;
      for (let i = 0; i < cols; i++) {
        const pi = i + 1;
        const idx = outRow + i;
        const hC = padH[pRow + pi];
        if (outH) outH[idx] = hC;

        const hL = padH[pRow + pi - 1];
        const hR = padH[pRow + pi + 1];
        const hD = padH[(pj - 1) * pCols + pi];
        const hU = padH[(pj + 1) * pCols + pi];

        let nx = hL - hR;
        let ny = twoStep;
        let nz = hD - hU;
        const invL = 1.0 / Math.hypot(nx, ny, nz);
        nx *= invL; ny *= invL; nz *= invL;

        if (outN) {
          outN[idx * 3] = nx;
          outN[idx * 3 + 1] = ny;
          outN[idx * 3 + 2] = nz;
        }
        if (outB) {
          outB[idx] = getSurfaceBrightness(ox + i * step, wz, ny, heroOnly);
        }
      }
    }
  }

  // ---- Chunked LOD Terrain Manager (Budgeted Incremental Streaming + Crack-Free Skirts) ----
  const CHUNK_SIZE = 96;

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
      this.activeRocks = [];
      this.initialized = false;

      // Reusable scratch arrays for fast zero-GC chunk & horizon building
      this._hBuf = new Float32Array(128 * 128);
      this._nBuf = new Float32Array(128 * 128 * 3);
      this._bBuf = new Float32Array(128 * 128);

      // Persistent dynamic tire tracks canvas (toroidal world-space mapping)
      this.trackTexSize = 512;
      this.trackWorldSpan = 128;
      this.trackCanvas = document.createElement('canvas');
      this.trackCanvas.width = this.trackTexSize;
      this.trackCanvas.height = this.trackTexSize;
      this.trackCtx = this.trackCanvas.getContext('2d');
      this.trackCtx.fillStyle = 'rgb(0, 0, 128)'; // R=rut depth, G=displaced outer berm height
      this.trackCtx.fillRect(0, 0, this.trackTexSize, this.trackTexSize);
      this.trackTex = NS.Textures.createTexture2D(gl, this.trackTexSize, this.trackTexSize, this.trackCanvas, {
        mipmap: false,
        wrap: gl.REPEAT,
      });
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
      const skirtVerts = cols * 4;
      const totalVerts = mainVerts + skirtVerts;

      if (this._hBuf.length < mainVerts) {
        this._hBuf = new Float32Array(mainVerts);
        this._nBuf = new Float32Array(mainVerts * 3);
        this._bBuf = new Float32Array(mainVerts);
      }

      // Single batched pass with pre-culled craters & neighbor-difference normals (~15x faster!)
      sampleHeightGrid(originX, originZ, step, cols, cols, this._hBuf, this._nBuf, this._bBuf);

      const positions = new Float32Array(totalVerts * 3);
      const normals = new Float32Array(totalVerts * 3);
      const uvs = new Float32Array(totalVerts * 2);
      const colors = new Float32Array(totalVerts * 4);

      for (let j = 0; j < cols; j++) {
        const wz = originZ + j * step;
        for (let i = 0; i < cols; i++) {
          const wx = originX + i * step;
          const idx = j * cols + i;
          const bright = this._bBuf[idx];

          positions[idx * 3] = wx;
          positions[idx * 3 + 1] = this._hBuf[idx];
          positions[idx * 3 + 2] = wz;
          normals[idx * 3] = this._nBuf[idx * 3];
          normals[idx * 3 + 1] = this._nBuf[idx * 3 + 1];
          normals[idx * 3 + 2] = this._nBuf[idx * 3 + 2];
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

    buildChunkRocks(cx, cz) {
      const rng = mulberry32(((cx * 73856093) ^ (cz * 19349663) ^ 0x51a7) >>> 0);
      const rocks = [];
      const count = 9 + ((rng() * 8) | 0);
      for (let i = 0; i < count; i++) {
        const wx = (cx + rng()) * CHUNK_SIZE;
        const wz = (cz + rng()) * CHUNK_SIZE;
        if (wx * wx + wz * wz < 24 * 24) continue;
        if (Math.abs(wx - 4) < 12 && wz < 5 && wz > -72) continue;
        if (evalFlatnessMask(wx, wz) > 0.55) continue; // Keep smooth flat basalt plains clear of big boulders!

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

    rebuildHorizon(centerX, centerZ) {
      if (this.horizonMesh) this.horizonMesh.destroy();
      // World-grid-locked exact step = 24.0m (96m chunk shift = exactly 4 steps -> ZERO vertex popping or mountain wiggle!)
      const res = 120;
      const step = 24.0;
      const span = res * step; // 2880m x 2880m
      const cols = res + 1;
      const total = cols * cols;
      const ox = centerX - span * 0.5;
      const oz = centerZ - span * 0.5;

      if (this._hBuf.length < total) {
        this._hBuf = new Float32Array(total);
        this._nBuf = new Float32Array(total * 3);
        this._bBuf = new Float32Array(total);
      }

      sampleHeightGrid(ox, oz, step, cols, cols, this._hBuf, this._nBuf, this._bBuf);

      const positions = new Float32Array(total * 3);
      const normals = new Float32Array(total * 3);
      const uvs = new Float32Array(total * 2);
      const colors = new Float32Array(total * 4);

      for (let j = 0; j < cols; j++) {
        const wz = oz + j * step;
        for (let i = 0; i < cols; i++) {
          const wx = ox + i * step;
          const idx = j * cols + i;
          const maxD = Math.max(Math.abs(wx - centerX), Math.abs(wz - centerZ));
          // Smooth gradual recess hidden cleanly underneath the 7x7 detailed chunks (out to 336m) -> ZERO abrupt cliff seams!
          const innerSink = -5.5 * (1.0 - smoothstep(276.0, 330.0, maxD)) - 0.18;
          const d2 = (wx - centerX) * (wx - centerX) + (wz - centerZ) * (wz - centerZ);
          const curveDrop = -d2 / 65000.0;
          const bright = this._bBuf[idx];

          positions[idx * 3] = wx;
          positions[idx * 3 + 1] = this._hBuf[idx] + innerSink + curveDrop;
          positions[idx * 3 + 2] = wz;
          normals[idx * 3] = this._nBuf[idx * 3];
          normals[idx * 3 + 1] = this._nBuf[idx * 3 + 1];
          normals[idx * 3 + 2] = this._nBuf[idx * 3 + 2];
          uvs[idx * 2] = wx * 0.08;
          uvs[idx * 2 + 1] = wz * 0.08;
          colors[idx * 4] = bright;
          colors[idx * 4 + 1] = bright;
          colors[idx * 4 + 2] = bright;
          colors[idx * 4 + 3] = 0.0;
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
      const missing = [];

      // Seamless 7x7 chunk grid:
      //  - Inner 5x5 (all chunks within ±240m): uniform high-res (res=40 -> 2.4m spacing) => ZERO mid-range LOD popping!
      //  - Outer 7x7 ring (240m..336m): smooth res=24 (4.0m spacing) => sub-pixel transition at 240m!
      //  - Keyed by (gx, gz) so upgrades replace cleanly in place with zero 1-frame holes or Z-fighting!
      for (let dz = -3; dz <= 3; dz++) {
        for (let dx = -3; dx <= 3; dx++) {
          const gx = cx + dx;
          const gz = cz + dz;
          const maxRing = Math.max(Math.abs(dx), Math.abs(dz));
          const targetRes = maxRing <= 2 ? 40 : 24;
          const nearRocks = maxRing <= 1;
          const key = `${gx},${gz}`;
          needed.add(key);

          const existing = this.chunks.get(key);
          if (!existing) {
            missing.push({ gx, gz, res: targetRes, key, dist2: dx * dx + dz * dz, nearRocks, castShadow: nearRocks });
          } else {
            existing.castShadow = nearRocks;
            if (nearRocks && existing.rocks.length === 0 && !existing.rocksBuilt) {
              existing.rocks = this.buildChunkRocks(gx, gz);
              existing.rocksBuilt = true;
            }
            if (existing.res !== targetRes) {
              // Queue smooth in-place resolution refinement (existing mesh stays visible until replaced!)
              missing.push({ gx, gz, res: targetRes, key, dist2: dx * dx + dz * dz + 0.5, nearRocks, castShadow: nearRocks, upgrade: true });
            }
          }
        }
      }

      if (missing.length > 0) {
        missing.sort((a, b) => a.dist2 - b.dist2);
        const budget = this.initialized ? 2 : missing.length;
        for (let i = 0; i < Math.min(budget, missing.length); i++) {
          const m = missing[i];
          const prev = this.chunks.get(m.key);
          const mesh = this.buildChunkGeometry(m.gx, m.gz, m.res);
          const rocks = prev ? prev.rocks : (m.nearRocks ? this.buildChunkRocks(m.gx, m.gz) : []);
          const rocksBuilt = prev ? prev.rocksBuilt : m.nearRocks;
          if (prev) prev.mesh.destroy();
          this.chunks.set(m.key, {
            gx: m.gx, gz: m.gz, res: m.res,
            mesh,
            rocks,
            rocksBuilt,
            castShadow: m.castShadow,
          });
        }
        this.initialized = true;
      }

      this.activeRocks.length = 0;
      for (const [key, ch] of this.chunks.entries()) {
        if (!needed.has(key)) {
          ch.mesh.destroy();
          this.chunks.delete(key);
        } else if (ch.rocks.length > 0 && ch.castShadow) {
          for (let i = 0; i < ch.rocks.length; i++) this.activeRocks.push(ch.rocks[i]);
        }
      }

      // Snap distant horizon on exact 96m multiples (4 * 24m step) -> ZERO distant ridge popping or vertex swimming!
      const snapX = Math.floor(roverX / 96) * 96;
      const snapZ = Math.floor(roverZ / 96) * 96;
      if (snapX !== this.horizonCenter[0] || snapZ !== this.horizonCenter[1]) {
        this.rebuildHorizon(snapX, snapZ);
      }

      this.updateTrackWindow(roverX, roverZ);
    }

    updateTrackWindow(roverX, roverZ) {
      const texelsPerMeter = this.trackTexSize / this.trackWorldSpan;
      const cellX = Math.floor(roverX * texelsPerMeter);
      const cellZ = Math.floor(roverZ * texelsPerMeter);
      const half = this.trackTexSize >> 1;

      if (Math.abs(cellX - this.lastClearedCellX) > 4 || Math.abs(cellZ - this.lastClearedCellZ) > 4) {
        const ctx = this.trackCtx;
        ctx.fillStyle = 'rgb(0, 0, 128)';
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

    stampTireTrack(wx, wz, dirX, dirZ, loadIntensity, wheelWidth = 0.34, sinkage = 0.08) {
      const texelsPerMeter = this.trackTexSize / this.trackWorldSpan;
      const tx = (((wx * texelsPerMeter) % this.trackTexSize) + this.trackTexSize) % this.trackTexSize;
      const tz = (((wz * texelsPerMeter) % this.trackTexSize) + this.trackTexSize) % this.trackTexSize;
      const ctx = this.trackCtx;
      const depthAlpha = clamp(loadIntensity * 0.58 + sinkage * 2.2, 0.14, 0.85);
      const bermAlpha = clamp(depthAlpha * 0.65, 0.08, 0.62);
      const ang = Math.atan2(dirZ, dirX);
      const halfW = clamp(wheelWidth * texelsPerMeter * 0.55, 0.9, 2.4);

      const drawAt = (px, py) => {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(ang);
        // Raised displaced dust berms pushed up along both flanks of the submerged tire (G channel)
        ctx.fillStyle = `rgba(0, 235, 128, ${bermAlpha})`;
        ctx.fillRect(-1.5, -halfW - 1.15, 3.0, 1.1);
        ctx.fillRect(-1.5,  halfW + 0.05, 3.0, 1.1);
        // Deep pressed dark tire rut center (R channel)
        ctx.fillStyle = `rgba(245, 0, 128, ${depthAlpha})`;
        ctx.fillRect(-1.5, -halfW, 3.0, halfW * 2.0);
        // Chevron cleat impression across the rut floor
        ctx.fillStyle = `rgba(115, 0, 128, ${depthAlpha * 0.48})`;
        ctx.fillRect(-0.55, -halfW * 0.9, 1.1, halfW * 1.8);
        ctx.restore();
      };

      drawAt(tx, tz);
      if (tx < 6) drawAt(tx + this.trackTexSize, tz);
      else if (tx > this.trackTexSize - 6) drawAt(tx - this.trackTexSize, tz);
      if (tz < 6) drawAt(tx, tz + this.trackTexSize);
      else if (tz > this.trackTexSize - 6) drawAt(tx, tz - this.trackTexSize);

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
    sampleHeightGrid,
    gatherCratersInBounds,
    LunarTerrain,
    HERO_CRATERS,
  };
})(window.LunarSim);
