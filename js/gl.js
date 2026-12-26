// Pure WebGL2 Utilities, Geometry Builders & Framebuffer Helpers
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  const { Vec3 } = NS.Math;

  function compileShader(gl, type, source) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      console.error('Shader compile error:', log, '\n', source);
      gl.deleteShader(sh);
      throw new Error('Shader compile failed: ' + log);
    }
    return sh;
  }

  function createProgram(gl, vsSrc, fsSrc) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      console.error('Program link error:', log);
      gl.deleteProgram(prog);
      throw new Error('Program link failed: ' + log);
    }
    // Cache uniform locations
    const uniforms = {};
    const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(prog, i);
      if (!info) continue;
      const name = info.name.replace(/\[0\]$/, '');
      uniforms[name] = gl.getUniformLocation(prog, info.name);
    }
    return { program: prog, u: uniforms };
  }

  // Create a VAO from { positions, normals, uvs, colors?, indices }
  function createMesh(gl, geom) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buffers = [];

    const bindAttr = (loc, data, size) => {
      if (!data) return;
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data instanceof Float32Array ? data : new Float32Array(data), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      buffers.push(buf);
    };

    bindAttr(0, geom.positions, 3);
    bindAttr(1, geom.normals, 3);
    bindAttr(2, geom.uvs, 2);
    if (geom.colors) bindAttr(3, geom.colors, 4);

    let indexCount = 0;
    let indexType = gl.UNSIGNED_SHORT;
    if (geom.indices) {
      const ibuf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibuf);
      const use32 = geom.positions.length / 3 > 65535 || geom.indices instanceof Uint32Array;
      const arr = use32
        ? (geom.indices instanceof Uint32Array ? geom.indices : new Uint32Array(geom.indices))
        : (geom.indices instanceof Uint16Array ? geom.indices : new Uint16Array(geom.indices));
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, arr, gl.STATIC_DRAW);
      indexCount = arr.length;
      indexType = use32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
      buffers.push(ibuf);
    }

    gl.bindVertexArray(null);
    return {
      vao,
      buffers,
      indexCount,
      indexType,
      vertexCount: geom.positions.length / 3,
      draw(mode = gl.TRIANGLES) {
        gl.bindVertexArray(vao);
        if (indexCount > 0) {
          gl.drawElements(mode, indexCount, indexType, 0);
        } else {
          gl.drawArrays(mode, 0, this.vertexCount);
        }
      },
      destroy() {
        gl.deleteVertexArray(vao);
        for (const b of buffers) gl.deleteBuffer(b);
      },
    };
  }

  // ---- Geometry Builder (merges multiple transformed sub-primitives into one draw call) ----
  class GeometryBuilder {
    constructor() {
      this.pos = [];
      this.norm = [];
      this.uv = [];
      this.col = []; // RGBA: RGB = tint/albedo, A = material ID / metallic encoding
      this.idx = [];
    }

    addGeom(g, mat4 = null, color = [1, 1, 1, 0]) {
      const baseV = this.pos.length / 3;
      const p = g.positions;
      const n = g.normals;
      const u = g.uvs;
      const vCount = p.length / 3;

      for (let i = 0; i < vCount; i++) {
        let px = p[i * 3], py = p[i * 3 + 1], pz = p[i * 3 + 2];
        let nx = n[i * 3], ny = n[i * 3 + 1], nz = n[i * 3 + 2];
        if (mat4) {
          const tx = mat4[0] * px + mat4[4] * py + mat4[8] * pz + mat4[12];
          const ty = mat4[1] * px + mat4[5] * py + mat4[9] * pz + mat4[13];
          const tz = mat4[2] * px + mat4[6] * py + mat4[10] * pz + mat4[14];
          px = tx; py = ty; pz = tz;
          // Transform normal (handles uniform/non-uniform scale via upper 3x3 inverse-transpose approx for orthogonal + scale)
          const sx2 = mat4[0] * mat4[0] + mat4[1] * mat4[1] + mat4[2] * mat4[2];
          const sy2 = mat4[4] * mat4[4] + mat4[5] * mat4[5] + mat4[6] * mat4[6];
          const sz2 = mat4[8] * mat4[8] + mat4[9] * mat4[9] + mat4[10] * mat4[10];
          const rnx = (mat4[0] / sx2) * nx + (mat4[4] / sy2) * ny + (mat4[8] / sz2) * nz;
          const rny = (mat4[1] / sx2) * nx + (mat4[5] / sy2) * ny + (mat4[9] / sz2) * nz;
          const rnz = (mat4[2] / sx2) * nx + (mat4[6] / sy2) * ny + (mat4[10] / sz2) * nz;
          const nl = Math.hypot(rnx, rny, rnz) || 1;
          nx = rnx / nl; ny = rny / nl; nz = rnz / nl;
        }
        this.pos.push(px, py, pz);
        this.norm.push(nx, ny, nz);
        this.uv.push(u ? u[i * 2] : 0, u ? u[i * 2 + 1] : 0);
        this.col.push(color[0], color[1], color[2], color[3]);
      }

      for (let i = 0; i < g.indices.length; i++) {
        this.idx.push(g.indices[i] + baseV);
      }
      return this;
    }

    build() {
      return {
        positions: new Float32Array(this.pos),
        normals: new Float32Array(this.norm),
        uvs: new Float32Array(this.uv),
        colors: new Float32Array(this.col),
        indices: this.pos.length / 3 > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx),
      };
    }
  }

  // ---- Primitive Generators ----
  function makeBox(w = 1, h = 1, d = 1) {
    const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
    const faces = [
      { n: [0, 0, 1], c: [[-hw, -hh, hd], [hw, -hh, hd], [hw, hh, hd], [-hw, hh, hd]] },
      { n: [0, 0, -1], c: [[hw, -hh, -hd], [-hw, -hh, -hd], [-hw, hh, -hd], [hw, hh, -hd]] },
      { n: [0, 1, 0], c: [[-hw, hh, hd], [hw, hh, hd], [hw, hh, -hd], [-hw, hh, -hd]] },
      { n: [0, -1, 0], c: [[-hw, -hh, -hd], [hw, -hh, -hd], [hw, -hh, hd], [-hw, -hh, hd]] },
      { n: [1, 0, 0], c: [[hw, -hh, hd], [hw, -hh, -hd], [hw, hh, -hd], [hw, hh, hd]] },
      { n: [-1, 0, 0], c: [[-hw, -hh, -hd], [-hw, -hh, hd], [-hw, hh, hd], [-hw, hh, -hd]] },
    ];
    const positions = [], normals = [], uvs = [], indices = [];
    for (let f = 0; f < 6; f++) {
      const base = f * 4;
      const face = faces[f];
      for (let i = 0; i < 4; i++) {
        positions.push(face.c[i][0], face.c[i][1], face.c[i][2]);
        normals.push(face.n[0], face.n[1], face.n[2]);
      }
      uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return { positions, normals, uvs, indices };
  }

  function makeCylinder(rTop = 0.5, rBot = 0.5, h = 1, segs = 20, capped = true) {
    const positions = [], normals = [], uvs = [], indices = [];
    const hh = h * 0.5;
    const slope = (rBot - rTop) / h;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const a = u * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const nl = Math.hypot(ca, slope, sa) || 1;
      const nx = ca / nl, ny = slope / nl, nz = sa / nl;

      positions.push(ca * rBot, -hh, sa * rBot);
      normals.push(nx, ny, nz);
      uvs.push(u, 0);

      positions.push(ca * rTop, hh, sa * rTop);
      normals.push(nx, ny, nz);
      uvs.push(u, 1);
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
    if (capped) {
      // Top cap
      if (rTop > 1e-4) {
        const centerIdx = positions.length / 3;
        positions.push(0, hh, 0); normals.push(0, 1, 0); uvs.push(0.5, 0.5);
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          positions.push(Math.cos(a) * rTop, hh, Math.sin(a) * rTop);
          normals.push(0, 1, 0);
          uvs.push(0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a));
        }
        for (let i = 0; i < segs; i++) {
          indices.push(centerIdx, centerIdx + 1 + i + 1, centerIdx + 1 + i);
        }
      }
      // Bottom cap
      if (rBot > 1e-4) {
        const centerIdx = positions.length / 3;
        positions.push(0, -hh, 0); normals.push(0, -1, 0); uvs.push(0.5, 0.5);
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          positions.push(Math.cos(a) * rBot, -hh, Math.sin(a) * rBot);
          normals.push(0, -1, 0);
          uvs.push(0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a));
        }
        for (let i = 0; i < segs; i++) {
          indices.push(centerIdx, centerIdx + 1 + i, centerIdx + 1 + i + 1);
        }
      }
    }
    return { positions, normals, uvs, indices };
  }

  function makeSphere(radius = 1, latSegs = 20, lonSegs = 32) {
    const positions = [], normals = [], uvs = [], indices = [];
    for (let y = 0; y <= latSegs; y++) {
      const v = y / latSegs;
      const theta = v * Math.PI;
      const st = Math.sin(theta), ct = Math.cos(theta);
      for (let x = 0; x <= lonSegs; x++) {
        const u = x / lonSegs;
        const phi = u * Math.PI * 2;
        const nx = st * Math.cos(phi);
        const ny = ct;
        const nz = st * Math.sin(phi);
        positions.push(nx * radius, ny * radius, nz * radius);
        normals.push(nx, ny, nz);
        uvs.push(u, v);
      }
    }
    for (let y = 0; y < latSegs; y++) {
      for (let x = 0; x < lonSegs; x++) {
        const a = y * (lonSegs + 1) + x;
        const b = a + lonSegs + 1;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    return { positions, normals, uvs, indices };
  }

  // Parabolic high-gain dish (double-sided thin shell)
  function makeDish(radius = 0.55, depth = 0.16, rings = 6, segs = 24) {
    const positions = [], normals = [], uvs = [], indices = [];
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? 1 : -1;
      const base = positions.length / 3;
      for (let r = 0; r <= rings; r++) {
        const t = r / rings;
        const rad = t * radius;
        const y = t * t * depth + (side === 1 ? -0.036 : 0);
        const dydr = (2 * t * depth) / radius;
        for (let s = 0; s <= segs; s++) {
          const u = s / segs;
          const a = u * Math.PI * 2;
          const ca = Math.cos(a), sa = Math.sin(a);
          positions.push(ca * rad, y, sa * rad);
          let nx = -ca * dydr * sign, ny = 1 * sign, nz = -sa * dydr * sign;
          const l = Math.hypot(nx, ny, nz) || 1;
          normals.push(nx / l, ny / l, nz / l);
          uvs.push(u, t);
        }
      }
      for (let r = 0; r < rings; r++) {
        for (let s = 0; s < segs; s++) {
          const a = base + r * (segs + 1) + s;
          const b = a + segs + 1;
          // Outward CCW winding matching sign (+1 = concave top face +Y, -1 = convex bottom face -Y)
          if (side === 0) indices.push(a, a + 1, b, a + 1, b + 1, b);
          else indices.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
    }
    return { positions, normals, uvs, indices };
  }

  // Fractured angular lunar basalt rock (flat/sharp-faceted feel with displaced vertices)
  function makeRock(seed = 1) {
    const rng = NS.Math.mulberry32(seed);
    const latSegs = 9, lonSegs = 12;
    const base = makeSphere(1.0, latSegs, lonSegs);
    // Generate 5 random cleavage planes to give crisp angular lunar rock fractures
    const planes = [];
    for (let p = 0; p < 6; p++) {
      const a = rng() * Math.PI * 2;
      const b = (rng() - 0.5) * Math.PI;
      const nx = Math.cos(a) * Math.cos(b);
      const ny = Math.sin(b);
      const nz = Math.sin(a) * Math.cos(b);
      planes.push({ nx, ny, nz, d: 0.62 + rng() * 0.35 });
    }
    const sx = 0.85 + rng() * 0.45;
    const sy = 0.55 + rng() * 0.42;
    const sz = 0.85 + rng() * 0.45;

    const verts = [];
    for (let i = 0; i < base.positions.length; i += 3) {
      let x = base.positions[i], y = base.positions[i + 1], z = base.positions[i + 2];
      // Multi-frequency rocky displacement
      const n = NS.Math.fbm2D(x * 2.1 + seed * 3.7, z * 2.1 + y * 1.9, 3);
      let r = 0.92 + n * 0.32;
      x *= r * sx; y *= r * sy; z *= r * sz;
      // Flatten bottom slightly so rock sits embedded in regolith
      if (y < -0.25 * sy) y = -0.25 * sy + (y + 0.25 * sy) * 0.35;
      // Clip gently against fracture planes for sharp angular facets
      for (const pl of planes) {
        const dot = x * pl.nx + y * pl.ny + z * pl.nz;
        if (dot > pl.d) {
          const excess = (dot - pl.d) * 0.68;
          x -= pl.nx * excess;
          y -= pl.ny * excess;
          z -= pl.nz * excess;
        }
      }
      verts.push(x, y, z);
    }

    // Recompute smooth-angular normals
    const normals = new Float32Array(verts.length);
    const idx = base.indices;
    const e1 = Vec3.create(), e2 = Vec3.create(), fn = Vec3.create();
    for (let i = 0; i < idx.length; i += 3) {
      const i0 = idx[i] * 3, i1 = idx[i + 1] * 3, i2 = idx[i + 2] * 3;
      Vec3.set(e1, verts[i1] - verts[i0], verts[i1 + 1] - verts[i0 + 1], verts[i1 + 2] - verts[i0 + 2]);
      Vec3.set(e2, verts[i2] - verts[i0], verts[i2 + 1] - verts[i0 + 1], verts[i2 + 2] - verts[i0 + 2]);
      Vec3.cross(fn, e1, e2);
      for (const k of [i0, i1, i2]) {
        normals[k] += fn[0]; normals[k + 1] += fn[1]; normals[k + 2] += fn[2];
      }
    }
    for (let i = 0; i < normals.length; i += 3) {
      const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
      normals[i] /= l; normals[i + 1] /= l; normals[i + 2] /= l;
    }

    return {
      positions: new Float32Array(verts),
      normals,
      uvs: new Float32Array(base.uvs),
      indices: new Uint16Array(idx),
    };
  }

  // Sculpted lofted body from ordered Z cross-sections: [{ z, pts: [[x,y], ...] }]
  // Generates crisp watertight faceted/smooth vehicle hulls (great for Roadster & Hab Rover!)
  function makeLoftedBody(sections, smoothNormals = true) {
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];
    const nSec = sections.length;
    const nRing = sections[0].pts.length;

    // Emit side rings
    for (let s = 0; s < nSec; s++) {
      const sec = sections[s];
      const vCoord = s / (nSec - 1);
      for (let i = 0; i <= nRing; i++) {
        const pt = sec.pts[i % nRing];
        positions.push(pt[0], pt[1], sec.z);
        normals.push(0, 1, 0);
        uvs.push(i / nRing, vCoord);
      }
    }
    const stride = nRing + 1;
    for (let s = 0; s < nSec - 1; s++) {
      for (let i = 0; i < nRing; i++) {
        const a = s * stride + i;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        // Outward CCW winding as ring winds CCW from bottom-center -> right -> top -> left and z increases
        indices.push(a, b, c, b, d, c);
      }
    }

    // Compute smooth outward side normals from adjacent triangles
    const e1 = Vec3.create(), e2 = Vec3.create(), fn = Vec3.create();
    const accN = new Float32Array(positions.length);
    for (let i = 0; i < indices.length; i += 3) {
      const i0 = indices[i] * 3, i1 = indices[i + 1] * 3, i2 = indices[i + 2] * 3;
      Vec3.set(e1, positions[i1] - positions[i0], positions[i1 + 1] - positions[i0 + 1], positions[i1 + 2] - positions[i0 + 2]);
      Vec3.set(e2, positions[i2] - positions[i0], positions[i2 + 1] - positions[i0 + 1], positions[i2 + 2] - positions[i0 + 2]);
      Vec3.cross(fn, e1, e2);
      for (const k of [i0, i1, i2]) {
        accN[k] += fn[0]; accN[k + 1] += fn[1]; accN[k + 2] += fn[2];
      }
    }
    // Weld seam normals where i=0 meets i=nRing along bottom centerline
    for (let s = 0; s < nSec; s++) {
      const k0 = (s * stride) * 3;
      const k1 = (s * stride + nRing) * 3;
      const nx = accN[k0] + accN[k1];
      const ny = accN[k0 + 1] + accN[k1 + 1];
      const nz = accN[k0 + 2] + accN[k1 + 2];
      accN[k0] = accN[k1] = nx;
      accN[k0 + 1] = accN[k1 + 1] = ny;
      accN[k0 + 2] = accN[k1 + 2] = nz;
    }
    for (let i = 0; i < accN.length; i += 3) {
      const l = Math.hypot(accN[i], accN[i + 1], accN[i + 2]) || 1;
      normals[i] = accN[i] / l;
      normals[i + 1] = accN[i + 1] / l;
      normals[i + 2] = accN[i + 2] / l;
    }

    // Cap front (section 0) & back (section nSec-1)
    const addCap = (sec, flip) => {
      let cx = 0, cy = 0;
      for (const pt of sec.pts) { cx += pt[0]; cy += pt[1]; }
      cx /= nRing; cy /= nRing;
      const centerIdx = positions.length / 3;
      const nz = flip ? 1 : -1;
      positions.push(cx, cy, sec.z);
      normals.push(0, 0, nz);
      uvs.push(0.5, 0.5);
      for (let i = 0; i < nRing; i++) {
        const pt = sec.pts[i];
        positions.push(pt[0], pt[1], sec.z);
        normals.push(0, 0, nz);
        uvs.push(0.5 + pt[0] * 0.25, 0.5 + pt[1] * 0.25);
      }
      for (let i = 0; i < nRing; i++) {
        const a = centerIdx + 1 + i;
        const b = centerIdx + 1 + ((i + 1) % nRing);
        if (flip) indices.push(centerIdx, a, b);
        else indices.push(centerIdx, b, a);
      }
    };
    addCap(sections[0], false);
    addCap(sections[nSec - 1], true);

    return { positions, normals, uvs, indices };
  }

  // Surface of revolution around the X-axis (wheel axle!) from ordered profile [[x, r], ...]
  // Going from -X -> +X over the outer profile produces 100% outward CCW winding & smooth/creased normals!
  // Duplicate an adjacent [x, r] point in the profile to create a crisp machined bevel/crease.
  function makeLatheX(profile, segs = 36) {
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];
    const nP = profile.length;
    const stride = segs + 1;

    // Precompute arc-length V coordinates and profile segment normals (nx, nr)
    const arcV = new Float32Array(nP);
    let totalArc = 0;
    for (let p = 1; p < nP; p++) {
      totalArc += Math.hypot(profile[p][0] - profile[p - 1][0], profile[p][1] - profile[p - 1][1]);
      arcV[p] = totalArc;
    }
    const invArc = totalArc > 1e-6 ? 1.0 / totalArc : 1.0;

    // Segment normals: for dp = (dx, dr), outward normal in (x, r) plane is (-dr, dx)
    const segNx = new Float32Array(nP - 1);
    const segNr = new Float32Array(nP - 1);
    const segValid = new Uint8Array(nP - 1);
    for (let p = 0; p < nP - 1; p++) {
      const dx = profile[p + 1][0] - profile[p][0];
      const dr = profile[p + 1][1] - profile[p][1];
      const len = Math.hypot(dx, dr);
      if (len > 1e-5) {
        segNx[p] = -dr / len;
        segNr[p] = dx / len;
        segValid[p] = 1;
      }
    }

    // Vertex profile normals (averaged across adjacent valid segments; crease breaks automatically on duplicate points!)
    const vertNx = new Float32Array(nP);
    const vertNr = new Float32Array(nP);
    for (let p = 0; p < nP; p++) {
      let nx = 0, nr = 0;
      if (p > 0 && segValid[p - 1]) { nx += segNx[p - 1]; nr += segNr[p - 1]; }
      if (p < nP - 1 && segValid[p]) { nx += segNx[p]; nr += segNr[p]; }
      const l = Math.hypot(nx, nr) || 1;
      vertNx[p] = nx / l;
      vertNr[p] = nr / l;
    }

    for (let p = 0; p < nP; p++) {
      const x = profile[p][0];
      const r = profile[p][1];
      const v = arcV[p] * invArc;
      const pnx = vertNx[p];
      const pnr = vertNr[p];
      for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const a = u * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        positions.push(x, ca * r, sa * r);
        normals.push(pnx, ca * pnr, sa * pnr);
        uvs.push(u, v);
      }
    }

    for (let p = 0; p < nP - 1; p++) {
      if (!segValid[p]) continue; // Skip zero-area crease bridges
      for (let s = 0; s < segs; s++) {
        const i0 = p * stride + s;
        const i1 = i0 + 1;
        const i2 = i0 + stride;
        const i3 = i2 + 1;
        indices.push(i0, i1, i2, i1, i3, i2);
      }
    }

    return { positions, normals, uvs, indices };
  }

  // ---- Framebuffer Helpers ----
  function createShadowFBO(gl, size = 2048) {
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const depthTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, depthTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depthTex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, depthTex, size };
  }

  function createColorFBO(gl, width, height, withDepth = true, wantFloat = true) {
    const canFloat = wantFloat && !!gl.getExtension('EXT_color_buffer_float');
    const internalFormat = canFloat ? gl.RGBA16F : gl.RGBA8;
    const type = canFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;

    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);

    const colorTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, colorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTex, 0);

    let depthRB = null;
    if (withDepth) {
      depthRB = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, depthRB);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRB);
    }

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE && canFloat) {
      // Fallback to RGBA8 cleanly
      gl.bindTexture(gl.TEXTURE_2D, colorTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return {
      fbo, colorTex, depthRB, width, height, isFloat: canFloat,
      destroy() {
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(colorTex);
        if (depthRB) gl.deleteRenderbuffer(depthRB);
      },
    };
  }

  NS.GL = {
    createProgram,
    createMesh,
    GeometryBuilder,
    makeBox,
    makeCylinder,
    makeSphere,
    makeDish,
    makeRock,
    makeLoftedBody,
    makeLatheX,
    createShadowFBO,
    createColorFBO,
  };
})(window.LunarSim);
