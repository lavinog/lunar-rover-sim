// Pure JS Math & Noise Library for SELENE-IV Lunar Rover Simulator
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  // ---- Scalar Helpers ----
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const saturate = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  // ---- Seeded PRNG ----
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---- Fast 2D / 3D Hash & Gradient Noise ----
  const PERM = new Uint8Array(512);
  (function initPerm() {
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    const rng = mulberry32(19690720); // Apollo 11 seed
    for (let i = 255; i > 0; i--) {
      const j = (rng() * (i + 1)) | 0;
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
  })();

  const GRAD2 = [
    [1, 1], [-1, 1], [1, -1], [-1, -1],
    [1, 0], [-1, 0], [0, 1], [0, -1],
  ];

  function fade(t) {
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  function noise2D(x, y) {
    const X = Math.floor(x);
    const Y = Math.floor(y);
    const xf = x - X;
    const yf = y - Y;
    const xi = X & 255;
    const yi = Y & 255;
    const u = fade(xf);
    const v = fade(yf);

    const aa = PERM[PERM[xi] + yi] & 7;
    const ab = PERM[PERM[xi] + yi + 1] & 7;
    const ba = PERM[PERM[xi + 1] + yi] & 7;
    const bb = PERM[PERM[xi + 1] + yi + 1] & 7;

    const gaa = GRAD2[aa][0] * xf + GRAD2[aa][1] * yf;
    const gba = GRAD2[ba][0] * (xf - 1) + GRAD2[ba][1] * yf;
    const gab = GRAD2[ab][0] * xf + GRAD2[ab][1] * (yf - 1);
    const gbb = GRAD2[bb][0] * (xf - 1) + GRAD2[bb][1] * (yf - 1);

    const x1 = gaa + u * (gba - gaa);
    const x2 = gab + u * (gbb - gab);
    return x1 + v * (x2 - x1);
  }

  function tileableNoise2D(x, y, period) {
    const X = Math.floor(x);
    const Y = Math.floor(y);
    const xf = x - X;
    const yf = y - Y;
    const x0 = ((X % period) + period) % period;
    const y0 = ((Y % period) + period) % period;
    const x1 = (x0 + 1) % period;
    const y1 = (y0 + 1) % period;
    const u = fade(xf);
    const v = fade(yf);

    const aa = PERM[PERM[x0 & 255] + (y0 & 255)] & 7;
    const ab = PERM[PERM[x0 & 255] + (y1 & 255)] & 7;
    const ba = PERM[PERM[x1 & 255] + (y0 & 255)] & 7;
    const bb = PERM[PERM[x1 & 255] + (y1 & 255)] & 7;

    const gaa = GRAD2[aa][0] * xf + GRAD2[aa][1] * yf;
    const gba = GRAD2[ba][0] * (xf - 1) + GRAD2[ba][1] * yf;
    const gab = GRAD2[ab][0] * xf + GRAD2[ab][1] * (yf - 1);
    const gbb = GRAD2[bb][0] * (xf - 1) + GRAD2[bb][1] * (yf - 1);

    const lx1 = gaa + u * (gba - gaa);
    const lx2 = gab + u * (gbb - gab);
    return lx1 + v * (lx2 - lx1);
  }

  function tileableFbm2D(x, y, period, octaves = 5, lacunarity = 2, gain = 0.5) {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let p = period;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * tileableNoise2D(x * freq, y * freq, p);
      norm += amp;
      freq *= lacunarity;
      p *= lacunarity;
      amp *= gain;
    }
    return sum / norm;
  }

  function fbm2D(x, y, octaves = 4, lacunarity = 2.02, gain = 0.5) {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * noise2D(x * freq, y * freq);
      norm += amp;
      freq *= lacunarity;
      amp *= gain;
    }
    return sum / norm;
  }

  function ridged2D(x, y, octaves = 4) {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let weight = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      let n = 1.0 - Math.abs(noise2D(x * freq, y * freq));
      n = n * n * weight;
      weight = clamp(n * 1.8, 0, 1);
      sum += n * amp;
      norm += amp;
      freq *= 2.07;
      amp *= 0.5;
    }
    return sum / norm;
  }

  // Deterministic 2D hash -> [0, 1)
  function hash2(ix, iy) {
    let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  // ---- Vec3 (Float32Array[3] or plain [x,y,z]) ----
  const Vec3 = {
    create(x = 0, y = 0, z = 0) {
      const v = new Float32Array(3);
      v[0] = x; v[1] = y; v[2] = z;
      return v;
    },
    set(out, x, y, z) {
      out[0] = x; out[1] = y; out[2] = z;
      return out;
    },
    copy(out, a) {
      out[0] = a[0]; out[1] = a[1]; out[2] = a[2];
      return out;
    },
    add(out, a, b) {
      out[0] = a[0] + b[0]; out[1] = a[1] + b[1]; out[2] = a[2] + b[2];
      return out;
    },
    sub(out, a, b) {
      out[0] = a[0] - b[0]; out[1] = a[1] - b[1]; out[2] = a[2] - b[2];
      return out;
    },
    scale(out, a, s) {
      out[0] = a[0] * s; out[1] = a[1] * s; out[2] = a[2] * s;
      return out;
    },
    addScaled(out, a, b, s) {
      out[0] = a[0] + b[0] * s;
      out[1] = a[1] + b[1] * s;
      out[2] = a[2] + b[2] * s;
      return out;
    },
    dot(a, b) {
      return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    },
    cross(out, a, b) {
      const ax = a[0], ay = a[1], az = a[2];
      const bx = b[0], by = b[1], bz = b[2];
      out[0] = ay * bz - az * by;
      out[1] = az * bx - ax * bz;
      out[2] = ax * by - ay * bx;
      return out;
    },
    lenSq(a) {
      return a[0] * a[0] + a[1] * a[1] + a[2] * a[2];
    },
    len(a) {
      return Math.hypot(a[0], a[1], a[2]);
    },
    dist(a, b) {
      return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    },
    norm(out, a) {
      const l = Math.hypot(a[0], a[1], a[2]);
      if (l > 1e-8) {
        const inv = 1 / l;
        out[0] = a[0] * inv; out[1] = a[1] * inv; out[2] = a[2] * inv;
      } else {
        out[0] = 0; out[1] = 1; out[2] = 0;
      }
      return out;
    },
    lerp(out, a, b, t) {
      out[0] = a[0] + (b[0] - a[0]) * t;
      out[1] = a[1] + (b[1] - a[1]) * t;
      out[2] = a[2] + (b[2] - a[2]) * t;
      return out;
    },
    transformQuat(out, v, q) {
      const vx = v[0], vy = v[1], vz = v[2];
      const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
      const tx = 2 * (qy * vz - qz * vy);
      const ty = 2 * (qz * vx - qx * vz);
      const tz = 2 * (qx * vy - qy * vx);
      out[0] = vx + qw * tx + (qy * tz - qz * ty);
      out[1] = vy + qw * ty + (qz * tx - qx * tz);
      out[2] = vz + qw * tz + (qx * ty - qy * tx);
      return out;
    },
    transformQuatInv(out, v, q) {
      const vx = v[0], vy = v[1], vz = v[2];
      const qx = -q[0], qy = -q[1], qz = -q[2], qw = q[3];
      const tx = 2 * (qy * vz - qz * vy);
      const ty = 2 * (qz * vx - qx * vz);
      const tz = 2 * (qx * vy - qy * vx);
      out[0] = vx + qw * tx + (qy * tz - qz * ty);
      out[1] = vy + qw * ty + (qz * tx - qx * tz);
      out[2] = vz + qw * tz + (qx * ty - qy * tx);
      return out;
    },
  };

  // ---- Quaternion [x, y, z, w] ----
  const Quat = {
    create() {
      const q = new Float32Array(4);
      q[3] = 1;
      return q;
    },
    identity(out) {
      out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 1;
      return out;
    },
    copy(out, a) {
      out[0] = a[0]; out[1] = a[1]; out[2] = a[2]; out[3] = a[3];
      return out;
    },
    norm(out, a) {
      const l = Math.hypot(a[0], a[1], a[2], a[3]);
      if (l > 1e-8) {
        const inv = 1 / l;
        out[0] = a[0] * inv; out[1] = a[1] * inv; out[2] = a[2] * inv; out[3] = a[3] * inv;
      } else {
        out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 1;
      }
      return out;
    },
    multiply(out, a, b) {
      const ax = a[0], ay = a[1], az = a[2], aw = a[3];
      const bx = b[0], by = b[1], bz = b[2], bw = b[3];
      out[0] = aw * bx + ax * bw + ay * bz - az * by;
      out[1] = aw * by - ax * bz + ay * bw + az * bx;
      out[2] = aw * bz + ax * by - ay * bx + az * bw;
      out[3] = aw * bw - ax * bx - ay * by - az * bz;
      return out;
    },
    setFromAxisAngle(out, ax, ay, az, rad) {
      const half = rad * 0.5;
      const s = Math.sin(half);
      out[0] = ax * s;
      out[1] = ay * s;
      out[2] = az * s;
      out[3] = Math.cos(half);
      return out;
    },
    integrateWorldAngVel(out, q, wx, wy, wz, dt) {
      // dq/dt = 0.5 * [w, 0] * q
      const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
      const h = 0.5 * dt;
      out[0] = qx + h * (wx * qw + wy * qz - wz * qy);
      out[1] = qy + h * (wy * qw + wz * qx - wx * qz);
      out[2] = qz + h * (wz * qw + wx * qy - wy * qx);
      out[3] = qw + h * (-wx * qx - wy * qy - wz * qz);
      return Quat.norm(out, out);
    },
    slerp(out, a, b, t) {
      let bx = b[0], by = b[1], bz = b[2], bw = b[3];
      let cosom = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
      if (cosom < 0) {
        cosom = -cosom;
        bx = -bx; by = -by; bz = -bz; bw = -bw;
      }
      let s0, s1;
      if (1.0 - cosom > 1e-5) {
        const omega = Math.acos(clamp(cosom, -1, 1));
        const sinom = Math.sin(omega);
        s0 = Math.sin((1 - t) * omega) / sinom;
        s1 = Math.sin(t * omega) / sinom;
      } else {
        s0 = 1 - t;
        s1 = t;
      }
      out[0] = s0 * a[0] + s1 * bx;
      out[1] = s0 * a[1] + s1 * by;
      out[2] = s0 * a[2] + s1 * bz;
      out[3] = s0 * a[3] + s1 * bw;
      return Quat.norm(out, out);
    },
  };

  // ---- Mat4 (Column-Major Float32Array[16]) ----
  const Mat4 = {
    create() {
      const m = new Float32Array(16);
      m[0] = m[5] = m[10] = m[15] = 1;
      return m;
    },
    identity(out) {
      out.fill(0);
      out[0] = out[5] = out[10] = out[15] = 1;
      return out;
    },
    copy(out, a) {
      out.set(a);
      return out;
    },
    multiply(out, a, b) {
      const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
      const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
      const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
      const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

      let b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3];
      out[0] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
      out[1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
      out[2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
      out[3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

      b0 = b[4]; b1 = b[5]; b2 = b[6]; b3 = b[7];
      out[4] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
      out[5] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
      out[6] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
      out[7] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

      b0 = b[8]; b1 = b[9]; b2 = b[10]; b3 = b[11];
      out[8] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
      out[9] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
      out[10] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
      out[11] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

      b0 = b[12]; b1 = b[13]; b2 = b[14]; b3 = b[15];
      out[12] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
      out[13] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
      out[14] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
      out[15] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
      return out;
    },
    perspective(out, fovy, aspect, near, far) {
      const f = 1.0 / Math.tan(fovy * 0.5);
      out.fill(0);
      out[0] = f / aspect;
      out[5] = f;
      out[11] = -1;
      const nf = 1 / (near - far);
      out[10] = (far + near) * nf;
      out[14] = 2 * far * near * nf;
      return out;
    },
    ortho(out, left, right, bottom, top, near, far) {
      const lr = 1 / (left - right);
      const bt = 1 / (bottom - top);
      const nf = 1 / (near - far);
      out.fill(0);
      out[0] = -2 * lr;
      out[5] = -2 * bt;
      out[10] = 2 * nf;
      out[12] = (left + right) * lr;
      out[13] = (top + bottom) * bt;
      out[14] = (far + near) * nf;
      out[15] = 1;
      return out;
    },
    lookAt(out, eye, center, up) {
      let zx = eye[0] - center[0];
      let zy = eye[1] - center[1];
      let zz = eye[2] - center[2];
      let len = Math.hypot(zx, zy, zz);
      if (len < 1e-8) { zz = 1; } else { zx /= len; zy /= len; zz /= len; }

      let xx = up[1] * zz - up[2] * zy;
      let xy = up[2] * zx - up[0] * zz;
      let xz = up[0] * zy - up[1] * zx;
      len = Math.hypot(xx, xy, xz);
      if (len < 1e-8) { xx = 1; xy = 0; xz = 0; } else { xx /= len; xy /= len; xz /= len; }

      const yx = zy * xz - zz * xy;
      const yy = zz * xx - zx * xz;
      const yz = zx * xy - zy * xx;

      out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
      out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
      out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
      out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
      out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
      out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
      out[15] = 1;
      return out;
    },
    fromRTS(out, q, t, s) {
      const x = q[0], y = q[1], z = q[2], w = q[3];
      const x2 = x + x, y2 = y + y, z2 = z + z;
      const xx = x * x2, xy = x * y2, xz = x * z2;
      const yy = y * y2, yz = y * z2, zz = z * z2;
      const wx = w * x2, wy = w * y2, wz = w * z2;
      const sx = s[0], sy = s[1], sz = s[2];

      out[0] = (1 - (yy + zz)) * sx;
      out[1] = (xy + wz) * sx;
      out[2] = (xz - wy) * sx;
      out[3] = 0;

      out[4] = (xy - wz) * sy;
      out[5] = (1 - (xx + zz)) * sy;
      out[6] = (yz + wx) * sy;
      out[7] = 0;

      out[8] = (xz + wy) * sz;
      out[9] = (yz - wx) * sz;
      out[10] = (1 - (xx + yy)) * sz;
      out[11] = 0;

      out[12] = t[0];
      out[13] = t[1];
      out[14] = t[2];
      out[15] = 1;
      return out;
    },
    fromTranslation(out, x, y, z) {
      Mat4.identity(out);
      out[12] = x; out[13] = y; out[14] = z;
      return out;
    },
    translate(out, a, x, y, z) {
      if (out !== a) out.set(a);
      out[12] = a[0] * x + a[4] * y + a[8] * z + a[12];
      out[13] = a[1] * x + a[5] * y + a[9] * z + a[13];
      out[14] = a[2] * x + a[6] * y + a[10] * z + a[14];
      out[15] = a[3] * x + a[7] * y + a[11] * z + a[15];
      return out;
    },
    rotateY(out, a, rad) {
      const s = Math.sin(rad), c = Math.cos(rad);
      const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
      const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
      if (out !== a) out.set(a);
      out[0] = a00 * c - a20 * s;
      out[1] = a01 * c - a21 * s;
      out[2] = a02 * c - a22 * s;
      out[3] = a03 * c - a23 * s;
      out[8] = a00 * s + a20 * c;
      out[9] = a01 * s + a21 * c;
      out[10] = a02 * s + a22 * c;
      out[11] = a03 * s + a23 * c;
      return out;
    },
    rotateX(out, a, rad) {
      const s = Math.sin(rad), c = Math.cos(rad);
      const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
      const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
      if (out !== a) out.set(a);
      out[4] = a10 * c + a20 * s;
      out[5] = a11 * c + a21 * s;
      out[6] = a12 * c + a22 * s;
      out[7] = a13 * c + a23 * s;
      out[8] = a20 * c - a10 * s;
      out[9] = a21 * c - a11 * s;
      out[10] = a22 * c - a12 * s;
      out[11] = a23 * c - a13 * s;
      return out;
    },
    rotateZ(out, a, rad) {
      const s = Math.sin(rad), c = Math.cos(rad);
      const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
      const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
      if (out !== a) out.set(a);
      out[0] = a00 * c + a10 * s;
      out[1] = a01 * c + a11 * s;
      out[2] = a02 * c + a12 * s;
      out[3] = a03 * c + a13 * s;
      out[4] = a10 * c - a00 * s;
      out[5] = a11 * c - a01 * s;
      out[6] = a12 * c - a02 * s;
      out[7] = a13 * c - a03 * s;
      return out;
    },
    scale(out, a, sx, sy, sz) {
      out[0] = a[0] * sx; out[1] = a[1] * sx; out[2] = a[2] * sx; out[3] = a[3] * sx;
      out[4] = a[4] * sy; out[5] = a[5] * sy; out[6] = a[6] * sy; out[7] = a[7] * sy;
      out[8] = a[8] * sz; out[9] = a[9] * sz; out[10] = a[10] * sz; out[11] = a[11] * sz;
      out[12] = a[12]; out[13] = a[13]; out[14] = a[14]; out[15] = a[15];
      return out;
    },
    invert(out, a) {
      const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
      const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
      const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
      const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

      const b00 = a00 * a11 - a01 * a10;
      const b01 = a00 * a12 - a02 * a10;
      const b02 = a00 * a13 - a03 * a10;
      const b03 = a01 * a12 - a02 * a11;
      const b04 = a01 * a13 - a03 * a11;
      const b05 = a02 * a13 - a03 * a12;
      const b06 = a20 * a31 - a21 * a30;
      const b07 = a20 * a32 - a22 * a30;
      const b08 = a20 * a33 - a23 * a30;
      const b09 = a21 * a32 - a22 * a31;
      const b10 = a21 * a33 - a23 * a31;
      const b11 = a22 * a33 - a23 * a32;

      let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
      if (!det) return null;
      det = 1.0 / det;

      out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
      out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
      out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
      out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
      out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
      out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
      out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
      out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
      out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
      out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
      out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
      out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
      out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
      out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
      out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
      out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
      return out;
    },
  };

  NS.Math = {
    clamp, lerp, smoothstep, saturate,
    mulberry32, hash2,
    noise2D, fbm2D, ridged2D,
    tileableNoise2D, tileableFbm2D,
    Vec3, Quat, Mat4,
  };
})(window.LunarSim);
