// Procedural Photorealistic PBR Texture Synthesizer (Zero External Assets)
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  const { clamp, smoothstep, mulberry32, tileableFbm2D } = NS.Math;

  function createTexture2D(gl, width, height, data, options = {}) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const internalFormat = options.internalFormat || gl.RGBA8;
    const format = options.format || gl.RGBA;
    const type = options.type || gl.UNSIGNED_BYTE;
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, data);
    const wrap = options.wrap || gl.REPEAT;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    if (options.mipmap !== false) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      const ext = gl.getExtension('EXT_texture_filter_anisotropic');
      if (ext) {
        const maxAniso = gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
        gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, maxAniso));
      }
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  // Convert a tileable heightfield Float32Array into a tangent-space normal map RGBA8
  function heightToNormalRGBA(heights, size, strength) {
    const out = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) & (size - 1);
      const yp = (y + 1) & (size - 1);
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) & (size - 1);
        const xp = (x + 1) & (size - 1);
        const hL = heights[y * size + xm];
        const hR = heights[y * size + xp];
        const hD = heights[ym * size + x];
        const hU = heights[yp * size + x];
        let nx = (hL - hR) * strength;
        let ny = (hD - hU) * strength;
        let nz = 1.0;
        const inv = 1.0 / Math.hypot(nx, ny, nz);
        nx *= inv; ny *= inv; nz *= inv;
        const idx = (y * size + x) * 4;
        out[idx] = Math.round((nx * 0.5 + 0.5) * 255);
        out[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        out[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        out[idx + 3] = Math.round(clamp(heights[y * size + x], 0, 1) * 255);
      }
    }
    return out;
  }

  // 1. Lunar Regolith Micro-Detail Pack: Albedo/Roughness + Normal/Height
  function generateRegolithTextures(gl) {
    const size = 512;
    const heights = new Float32Array(size * size);
    const albedo = new Uint8Array(size * size * 4);
    const rng = mulberry32(42011);

    // Base multi-octave regolith grain & clumping
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const n1 = tileableFbm2D(u * 8, v * 8, 8, 5, 2, 0.54);
        const n2 = tileableFbm2D(u * 32 + 13.7, v * 32 + 5.1, 32, 3, 2, 0.5);
        const micro = (rng() - 0.5) * 0.12;
        heights[y * size + x] = clamp(0.5 + n1 * 0.45 + n2 * 0.22 + micro, 0, 1);
      }
    }

    // Stamp 140 tiny micro-craters & pebble depressions (tileable)
    for (let c = 0; c < 140; c++) {
      const cx = rng() * size;
      const cy = rng() * size;
      const r = 3 + Math.pow(rng(), 2.2) * 22;
      const depth = 0.08 + rng() * 0.24;
      const rOuter = r * 1.45;
      const minX = Math.floor(cx - rOuter);
      const maxX = Math.ceil(cx + rOuter);
      const minY = Math.floor(cy - rOuter);
      const maxY = Math.ceil(cy + rOuter);
      for (let iy = minY; iy <= maxY; iy++) {
        const dy = iy - cy;
        const wy = ((iy % size) + size) % size;
        for (let ix = minX; ix <= maxX; ix++) {
          const dx = ix - cx;
          const d = Math.hypot(dx, dy) / r;
          if (d < 1.45) {
            const wx = ((ix % size) + size) % size;
            let delta = 0;
            if (d < 1.0) {
              // Bowl
              delta = -depth * (1.0 - d * d);
            } else {
              // Raised ejecta lip
              const t = (d - 1.0) / 0.45;
              delta = depth * 0.22 * Math.sin((1.0 - t) * Math.PI * 0.5) * (1.0 - t);
            }
            heights[wy * size + wx] = clamp(heights[wy * size + wx] + delta, 0, 1);
          }
        }
      }
    }

    // Stamp tiny bright & dark mineral pebbles (anorthosite/ilmenite flecks)
    for (let p = 0; p < 220; p++) {
      const px = rng() * size;
      const py = rng() * size;
      const r = 1.2 + rng() * 3.5;
      const h = 0.08 + rng() * 0.14;
      const minX = Math.floor(px - r);
      const maxX = Math.ceil(px + r);
      const minY = Math.floor(py - r);
      const maxY = Math.ceil(py + r);
      for (let iy = minY; iy <= maxY; iy++) {
        const dy = iy - py;
        const wy = ((iy % size) + size) % size;
        for (let ix = minX; ix <= maxX; ix++) {
          const dx = ix - px;
          const d = Math.hypot(dx, dy) / r;
          if (d < 1.0) {
            const wx = ((ix % size) + size) % size;
            heights[wy * size + wx] = clamp(heights[wy * size + wx] + h * (1 - d * d), 0, 1);
          }
        }
      }
    }

    // Build Albedo + Roughness (in alpha)
    for (let i = 0; i < size * size; i++) {
      const h = heights[i];
      const speckle = (rng() - 0.5) * 0.07;
      // Realistic lunar dust is dark charcoal-gray (albedo ~0.12 - 0.22, scaled for filmic exposure)
      const base = clamp(0.42 + (h - 0.5) * 0.28 + speckle, 0.18, 0.78);
      // Slight warm-cool mineral tint variation
      const tint = (rng() - 0.5) * 0.02;
      albedo[i * 4] = Math.round(clamp(base + tint, 0, 1) * 255);
      albedo[i * 4 + 1] = Math.round(clamp(base, 0, 1) * 255);
      albedo[i * 4 + 2] = Math.round(clamp(base - tint * 0.7, 0, 1) * 255);
      // High roughness (0.85 - 0.98) for powdery regolith
      albedo[i * 4 + 3] = Math.round(clamp(0.92 - (h - 0.5) * 0.12 + speckle * 0.3, 0.78, 0.99) * 255);
    }

    const normalData = heightToNormalRGBA(heights, size, 4.8);
    return {
      albedo: createTexture2D(gl, size, size, albedo),
      normal: createTexture2D(gl, size, size, normalData),
    };
  }

  // 2. Crinkled Gold Kapton MLI Foil Normal Map (for Rover & Lander)
  function generateKaptonFoilNormal(gl) {
    const size = 256;
    const heights = new Float32Array(size * size);
    const rng = mulberry32(9911);

    // Crinkled faceted origami-like folds via sharp Voronoi/cellular ridges
    const pts = [];
    const numPts = 42;
    for (let i = 0; i < numPts; i++) {
      pts.push([rng() * size, rng() * size]);
    }
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let d1 = 1e9, d2 = 1e9;
        for (let i = 0; i < numPts; i++) {
          let dx = Math.abs(x - pts[i][0]);
          let dy = Math.abs(y - pts[i][1]);
          if (dx > size * 0.5) dx = size - dx;
          if (dy > size * 0.5) dy = size - dy;
          const d = Math.hypot(dx, dy);
          if (d < d1) { d2 = d1; d1 = d; }
          else if (d < d2) { d2 = d; }
        }
        const crease = clamp((d2 - d1) / 28.0, 0, 1);
        const fine = tileableFbm2D((x / size) * 16, (y / size) * 16, 16, 3, 2, 0.5);
        heights[y * size + x] = clamp(0.5 + crease * 0.42 + fine * 0.16, 0, 1);
      }
    }
    const normalData = heightToNormalRGBA(heights, size, 7.5);
    return createTexture2D(gl, size, size, normalData);
  }

  // 3. Lunar Tire Chevron Wire-Mesh Texture
  function generateTireTextures(gl) {
    const size = 256;
    const heights = new Float32Array(size * size);
    const albedo = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        // Woven titanium mesh diagonal grid
        const meshA = Math.abs(Math.sin((u * 24 + v * 24) * Math.PI));
        const meshB = Math.abs(Math.sin((u * 24 - v * 24) * Math.PI));
        const mesh = Math.max(smoothstep(0.75, 0.96, meshA), smoothstep(0.75, 0.96, meshB));

        // Bold herringbone chevron cleats (Apollo LRV style) concentrated on tread crown, ribbed sidewalls on edges
        const vSym = Math.abs(v - 0.5) * 2.0; // 0 at center, 1 at rim bead
        const onTread = 1.0 - smoothstep(0.58, 0.74, vSym);
        const chevPhase = (u * 14.0 + vSym * 0.9) % 1.0;
        const cleat = smoothstep(0.16, 0.24, chevPhase) * (1.0 - smoothstep(0.46, 0.54, chevPhase)) * onTread;
        const sidewallRib = smoothstep(0.68, 0.80, vSym) * (0.5 + 0.5 * Math.sin(u * 36.0 * Math.PI * 2));

        const h = clamp(0.14 + mesh * 0.28 * onTread + cleat * 0.56 + sidewallRib * 0.18, 0, 1);
        heights[y * size + x] = h;

        // Titanium mesh & rubber with subtle powdery lunar dust caught inside tread valleys
        const dust = (1.0 - cleat) * onTread * 0.52 + (1.0 - onTread) * 0.25;
        const col = clamp(0.24 + mesh * 0.20 * onTread + cleat * 0.34 - dust * 0.08 + sidewallRib * 0.06, 0.10, 0.82);
        const idx = (y * size + x) * 4;
        albedo[idx] = Math.round(col * 255);
        albedo[idx + 1] = Math.round(col * 0.98 * 255);
        albedo[idx + 2] = Math.round(col * 0.95 * 255);
        albedo[idx + 3] = Math.round(clamp(0.42 + dust * 0.45, 0.25, 0.9) * 255);
      }
    }
    return {
      albedo: createTexture2D(gl, size, size, albedo),
      normal: createTexture2D(gl, size, size, heightToNormalRGBA(heights, size, 6.0)),
    };
  }

  // 4. Photorealistic Procedural Earth Texture (Continents, Oceans, Polar Ice, Swirling Clouds)
  function generateEarthTexture(gl) {
    const w = 512, h = 256;
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      const v = y / h;
      const lat = (v - 0.5) * Math.PI; // -pi/2 .. pi/2
      const absLat = Math.abs(lat) / (Math.PI * 0.5);
      for (let x = 0; x < w; x++) {
        const u = x / w;
        const cont = tileableFbm2D(u * 4 + 1.3, v * 2 + 0.4, 4, 5, 2, 0.52);
        const detail = tileableFbm2D(u * 12, v * 6, 12, 4, 2, 0.5);
        const elev = cont + detail * 0.22;

        // Swirling cloud bands
        const warp = tileableFbm2D(u * 6 + 3.1, v * 3 + 2.2, 6, 3, 2, 0.5) * 0.35;
        const cloudN = tileableFbm2D((u + warp) * 6, (v + warp * 0.5) * 4, 6, 5, 2, 0.55);
        const cloud = smoothstep(0.06, 0.34, cloudN);

        let r, g, b;
        const isPolar = absLat > 0.78 + detail * 0.08;
        if (isPolar) {
          r = 0.88; g = 0.92; b = 0.96;
        } else if (elev > 0.03) {
          // Land: green forests, desert ochres near subtropics, brown mountains
          const desert = smoothstep(0.15, 0.45, Math.abs(absLat - 0.28) < 0.18 ? 0.5 - elev : 0);
          const mountain = smoothstep(0.24, 0.48, elev);
          r = 0.16 + desert * 0.48 + mountain * 0.38;
          g = 0.34 + desert * 0.24 + mountain * 0.26;
          b = 0.13 + desert * 0.12 + mountain * 0.22;
        } else {
          // Deep ocean with turquoise shallows near coasts
          const shallow = smoothstep(-0.08, 0.03, elev);
          r = 0.02 + shallow * 0.05;
          g = 0.08 + shallow * 0.22;
          b = 0.24 + shallow * 0.24;
        }

        // Composite white clouds
        r = r * (1 - cloud) + 0.96 * cloud;
        g = g * (1 - cloud) + 0.97 * cloud;
        b = b * (1 - cloud) + 0.99 * cloud;

        const idx = (y * w + x) * 4;
        data[idx] = Math.round(clamp(r, 0, 1) * 255);
        data[idx + 1] = Math.round(clamp(g, 0, 1) * 255);
        data[idx + 2] = Math.round(clamp(b, 0, 1) * 255);
        // Ocean specularity mask in alpha (high over ocean, 0 over land/clouds)
        const spec = (elev <= 0.03 && !isPolar) ? (1 - cloud) : 0;
        data[idx + 3] = Math.round(spec * 255);
      }
    }
    return createTexture2D(gl, w, h, data);
  }

  // 5. Granular Particulate Sprite Texture for Lunar Dust Veils & Regolith Clumps
  function generateDustSprite(gl) {
    const size = 128;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = (x / (size - 1)) * 2 - 1;
        const dy = (y / (size - 1)) * 2 - 1;
        const r = Math.hypot(dx, dy);
        // Multi-scale granular particulate noise breaks up circular edges into powdery dust spray
        const n1 = tileableFbm2D((x / size) * 5, (y / size) * 5, 5, 4, 2, 0.55);
        const n2 = tileableFbm2D((x / size) * 14 + 3.2, (y / size) * 14 + 1.7, 14, 3, 2, 0.5);
        const radial = Math.pow(clamp(1.0 - r * (0.95 + n1 * 0.38), 0, 1), 2.3);
        const grain = clamp(0.62 + n1 * 0.55 + n2 * 0.42, 0.0, 1.25);
        const alpha = clamp(radial * grain, 0, 1);
        const idx = (y * size + x) * 4;
        data[idx] = Math.round(clamp(0.5 + dx * 0.45, 0, 1) * 255);
        data[idx + 1] = Math.round(clamp(0.5 + dy * 0.45, 0, 1) * 255);
        data[idx + 2] = Math.round(clamp(0.55 + n1 * 0.35 + n2 * 0.2, 0, 1) * 255);
        data[idx + 3] = Math.round(alpha * 255);
      }
    }
    return createTexture2D(gl, size, size, data, { wrap: gl.CLAMP_TO_EDGE });
  }

  // 6. Aerospace Surface Imperfections Texture (Scratches, Micro-Scuffs, Grime Roughness & Regolith Dust)
  // R = crisp scratches & paint chips, G = smudge/patina roughness variation, B = brushed micro-grain, A = regolith dust
  function generateWearTexture(gl) {
    const size = 512;
    const rng = mulberry32(77315);

    // Draw crisp tileable directional scratches & lunar rock-chip scuffs onto an offscreen canvas
    const scCanvas = document.createElement('canvas');
    scCanvas.width = size;
    scCanvas.height = size;
    const ctx = scCanvas.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, size, size);

    const drawWrappedStroke = (x0, y0, cx, cy, x1, y1, width, alpha) => {
      ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const dx = ox * size, dy = oy * size;
          if (Math.max(x0, cx, x1) + dx < -20 || Math.min(x0, cx, x1) + dx > size + 20) continue;
          if (Math.max(y0, cy, y1) + dy < -20 || Math.min(y0, cy, y1) + dy > size + 20) continue;
          ctx.beginPath();
          ctx.moveTo(x0 + dx, y0 + dy);
          ctx.quadraticCurveTo(cx + dx, cy + dy, x1 + dx, y1 + dy);
          ctx.stroke();
        }
      }
    };

    // 55 tasteful varied hairline scratches (occasional lunar grit scuffs, never overcrowded!)
    for (let i = 0; i < 55; i++) {
      const x0 = rng() * size;
      const y0 = rng() * size;
      const len = 8 + Math.pow(rng(), 2.0) * 58;
      const ang = rng() * Math.PI * 2;
      const bend = (rng() - 0.5) * len * 0.24;
      const x1 = x0 + Math.cos(ang) * len;
      const y1 = y0 + Math.sin(ang) * len;
      const cx = (x0 + x1) * 0.5 - Math.sin(ang) * bend;
      const cy = (y0 + y1) * 0.5 + Math.cos(ang) * bend;
      const w = 0.45 + Math.pow(rng(), 2.4) * 1.1;
      const a = 0.22 + rng() * 0.62;
      drawWrappedStroke(x0, y0, cx, cy, x1, y1, w, a);
    }

    // 45 tiny lunar gravel paint-chip nicks & edge dings
    for (let i = 0; i < 45; i++) {
      const px = rng() * size;
      const py = rng() * size;
      const r = 0.6 + rng() * 1.7;
      const a = 0.22 + rng() * 0.55;
      ctx.fillStyle = `rgba(255, 255, 255, ${a})`;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const x = px + ox * size, y = py + oy * size;
          if (x < -4 || x > size + 4 || y < -4 || y > size + 4) continue;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    const scPixels = ctx.getImageData(0, 0, size, size).data;
    const out = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = (y * size + x) * 4;
        const scratch = scPixels[idx] / 255;
        const smudge = clamp(0.5 + tileableFbm2D(u * 6, v * 6, 6, 4, 2, 0.52) * 0.85, 0, 1);
        const brush = clamp(0.5 + tileableFbm2D(u * 4, v * 36, 4, 3, 2, 0.5) * 0.75, 0, 1);
        const dust = clamp(0.45 + tileableFbm2D(u * 10 + 4.3, v * 10 + 1.9, 10, 4, 2, 0.54) * 0.95, 0, 1);

        out[idx]     = Math.round(clamp(scratch, 0, 1) * 255);
        out[idx + 1] = Math.round(smudge * 255);
        out[idx + 2] = Math.round(brush * 255);
        out[idx + 3] = Math.round(dust * 255);
      }
    }
    return createTexture2D(gl, size, size, out);
  }

  NS.Textures = {
    createTexture2D,
    generateRegolithTextures,
    generateKaptonFoilNormal,
    generateTireTextures,
    generateEarthTexture,
    generateDustSprite,
    generateWearTexture,
  };
})(window.LunarSim);
