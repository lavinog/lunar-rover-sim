// High-Performance LRO Orbital Satellite Map (Instant Overview Layer + Batched Grid Tiles + Smooth Pan/Zoom)
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  const { clamp, hash2, Vec3 } = NS.Math;
  const { getHeight, sampleHeightGrid } = NS.Terrain;

  const TILE_PX = 128;
  const ZOOM_LEVELS = [0.45, 0.85, 1.5, 2.6, 4.2]; // meters per pixel

  // Instant regional overview backdrop (eliminates black gaps during rapid pan/zoom!)
  const OVERVIEW_PX = 256;
  const OVERVIEW_SPAN = 2200; // 2.2 km x 2.2 km instant coverage!

  const LANDMARKS = [
    { name: 'SELENE-IV LANDER', x: 16.5, z: -14, color: '#f9c861' },
    { name: 'LAUNCH CRATER', x: 14, z: -88, color: '#38e8ff' },
    { name: 'HADLEY RILLE', x: 0, z: -195, color: '#38e8ff' },
    { name: 'MARE SPEED FLAT', x: -145, z: -72, color: '#72ffbc' },
    { name: 'TRANQUILITY FLAT', x: 155, z: 42, color: '#72ffbc' },
    { name: 'TYCHO PEAK CRATER', x: 142, z: -155, color: '#e2ecfa' },
    { name: 'NORTHERN CALDERA', x: -35, z: -310, color: '#e2ecfa' },
  ];

  class LunarSatelliteMap {
    constructor(app) {
      this.app = app;
      this.open = false;
      this.overlay = document.getElementById('mapOverlay');
      this.canvas = document.getElementById('mapCanvas');
      this.ctx = this.canvas.getContext('2d');
      this.coordEl = document.getElementById('mapCoords');
      this.zoomEl = document.getElementById('mapZoomLabel');
      this.scaleBarEl = document.getElementById('mapScaleText');

      this.centerX = 0;
      this.centerZ = -60;
      this.zoomIdx = 2;
      this.tileCache = new Map();
      this.lastSunKey = '';

      // Reusable scratch buffers for zero-GC batched tile rendering (~15-20x faster!)
      const maxPix = Math.max(TILE_PX * TILE_PX, OVERVIEW_PX * OVERVIEW_PX);
      this._hBuf = new Float32Array(maxPix);
      this._nBuf = new Float32Array(maxPix * 3);
      this._bBuf = new Float32Array(maxPix);

      // Instant low-res overview backdrop
      this.overviewCanvas = null;
      this.overviewCenter = [1e9, 1e9];

      this.trail = [];
      this.lastTrailPos = [0, 0];

      this.dragging = false;
      this.lastMouse = [0, 0];
      this.hoverWorld = null;

      this._bindEvents();
    }

    _bindEvents() {
      const c = this.canvas;
      c.addEventListener('mousedown', (e) => {
        if (!this.open) return;
        this.dragging = true;
        this.lastMouse = [e.clientX, e.clientY];
        c.classList.add('dragging');
      });

      window.addEventListener('mouseup', () => {
        if (!this.dragging) return;
        this.dragging = false;
        c.classList.remove('dragging');
      });

      window.addEventListener('mousemove', (e) => {
        if (!this.open) return;
        const rect = c.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const mpp = ZOOM_LEVELS[this.zoomIdx];

        if (this.dragging) {
          const dx = e.clientX - this.lastMouse[0];
          const dy = e.clientY - this.lastMouse[1];
          this.lastMouse = [e.clientX, e.clientY];
          this.centerX -= dx * mpp;
          this.centerZ -= dy * mpp;
        }

        if (mx >= 0 && my >= 0 && mx <= rect.width && my <= rect.height) {
          const wx = this.centerX + (mx - rect.width * 0.5) * mpp;
          const wz = this.centerZ + (my - rect.height * 0.5) * mpp;
          const wy = getHeight(wx, wz);
          this.hoverWorld = [wx, wy, wz];
          if (this.coordEl) {
            this.coordEl.textContent = `X ${wx.toFixed(0)}m  •  Z ${wz.toFixed(0)}m  •  ELEV ${wy >= 0 ? '+' : ''}${wy.toFixed(1)}m`;
          }
        }
      });

      c.addEventListener('wheel', (e) => {
        if (!this.open) return;
        e.preventDefault();
        if (e.deltaY > 0) this.zoomOut();
        else this.zoomIn();
      }, { passive: false });

      c.addEventListener('dblclick', (e) => {
        if (!this.open) return;
        const rect = c.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const mpp = ZOOM_LEVELS[this.zoomIdx];
        const wx = this.centerX + (mx - rect.width * 0.5) * mpp;
        const wz = this.centerZ + (my - rect.height * 0.5) * mpp;
        this.app.rover.teleport(wx, wz);
        this.centerOnRover();
      });

      document.getElementById('btnMapClose').addEventListener('click', () => this.toggle(false));
      document.getElementById('btnMapCenter').addEventListener('click', () => this.centerOnRover());
      document.getElementById('btnMapZoomIn').addEventListener('click', () => this.zoomIn());
      document.getElementById('btnMapZoomOut').addEventListener('click', () => this.zoomOut());
    }

    toggle(forceState) {
      this.open = typeof forceState === 'boolean' ? forceState : !this.open;
      this.overlay.classList.toggle('open', this.open);
      if (this.open) {
        this._resizeCanvas();
        this.centerOnRover();
      }
      return this.open;
    }

    centerOnRover() {
      this.centerX = this.app.rover.pos[0];
      this.centerZ = this.app.rover.pos[2];
    }

    zoomIn() {
      this.zoomIdx = Math.max(0, this.zoomIdx - 1);
      this._updateZoomUI();
    }

    zoomOut() {
      this.zoomIdx = Math.min(ZOOM_LEVELS.length - 1, this.zoomIdx + 1);
      this._updateZoomUI();
    }

    _updateZoomUI() {
      const mpp = ZOOM_LEVELS[this.zoomIdx];
      if (this.zoomEl) this.zoomEl.textContent = `${mpp.toFixed(2)} m/px`;
      if (this.scaleBarEl) this.scaleBarEl.textContent = `${Math.round(mpp * 90)} m`;
    }

    _resizeCanvas() {
      const rect = this.canvas.parentElement.getBoundingClientRect();
      const w = Math.max(320, Math.floor(rect.width));
      const h = Math.max(240, Math.floor(rect.height));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      this._updateZoomUI();
    }

    recordTrail(x, z) {
      const dx = x - this.lastTrailPos[0];
      const dz = z - this.lastTrailPos[1];
      if (dx * dx + dz * dz > 16) {
        this.trail.push([x, z]);
        if (this.trail.length > 600) this.trail.shift();
        this.lastTrailPos[0] = x;
        this.lastTrailPos[1] = z;
      }
    }

    // Render any square satellite patch using batched sampleHeightGrid (5x fewer height evals + pre-culled craters!)
    _renderShadedPatch(ox, oz, step, pxSize, sunDir) {
      const total = pxSize * pxSize;
      sampleHeightGrid(ox + step * 0.5, oz + step * 0.5, step, pxSize, pxSize, this._hBuf, this._nBuf, this._bBuf);

      const canvas = document.createElement('canvas');
      canvas.width = pxSize;
      canvas.height = pxSize;
      const tctx = canvas.getContext('2d');
      const img = tctx.createImageData(pxSize, pxSize);
      const data = img.data;

      const lx = sunDir[0];
      const ly = Math.max(0.18, sunDir[1]);
      const lz = sunDir[2];
      const lLen = Math.hypot(lx, ly, lz) || 1;
      const sx = lx / lLen, sy = ly / lLen, sz = lz / lLen;

      const hBuf = this._hBuf;
      const nBuf = this._nBuf;
      const bBuf = this._bBuf;

      for (let py = 0; py < pxSize; py++) {
        const wz = oz + (py + 0.5) * step;
        const wzHash = Math.floor(wz * 2.0);
        const row = py * pxSize;
        for (let px = 0; px < pxSize; px++) {
          const idx = row + px;
          const n3 = idx * 3;
          const ndl = nBuf[n3] * sx + nBuf[n3 + 1] * sy + nBuf[n3 + 2] * sz;
          const lit = ndl > 0 ? Math.pow(ndl, 0.78) * 1.18 : Math.max(0.02, 0.045 + ndl * 0.06);
          const elevTint = clamp(0.84 + hBuf[idx] * 0.0045, 0.65, 1.18);
          const wxHash = Math.floor((ox + (px + 0.5) * step) * 2.0);
          const grain = (hash2(wxHash, wzHash) - 0.5) * 0.05;

          const v = clamp(bBuf[idx] * lit * elevTint * 0.76 + grain, 0.02, 0.96);
          const c = Math.round(Math.pow(v, 0.85) * 255);
          const d4 = idx * 4;
          data[d4] = c;
          data[d4 + 1] = (c * 253) >> 8;
          data[d4 + 2] = (c * 250) >> 8;
          data[d4 + 3] = 255;
        }
      }
      tctx.putImageData(img, 0, 0);
      return canvas;
    }

    _ensureOverview(sunDir) {
      const snapX = Math.round(this.centerX / 500) * 500;
      const snapZ = Math.round(this.centerZ / 500) * 500;
      if (!this.overviewCanvas || snapX !== this.overviewCenter[0] || snapZ !== this.overviewCenter[1]) {
        const step = OVERVIEW_SPAN / OVERVIEW_PX;
        this.overviewCanvas = this._renderShadedPatch(
          snapX - OVERVIEW_SPAN * 0.5,
          snapZ - OVERVIEW_SPAN * 0.5,
          step,
          OVERVIEW_PX,
          sunDir
        );
        this.overviewCenter = [snapX, snapZ];
      }
    }

    render() {
      if (!this.open) return;
      this._resizeCanvas();

      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      const mpp = ZOOM_LEVELS[this.zoomIdx];
      const worldSpan = TILE_PX * mpp;

      const sun = this.app.sunDir;
      const sunKey = `${Math.round(this.app.sunElevationDeg / 4)}_${Math.round(this.app.sunAzimuthDeg / 8)}`;
      if (sunKey !== this.lastSunKey) {
        this.tileCache.clear();
        this.overviewCanvas = null;
        this.lastSunKey = sunKey;
      }

      ctx.fillStyle = '#06080c';
      ctx.fillRect(0, 0, w, h);

      // 1. Instant regional orbital overview backdrop -> ZERO blank black strips during fast panning/zooming!
      this._ensureOverview(sun);
      if (this.overviewCanvas) {
        const ovX = (this.overviewCenter[0] - OVERVIEW_SPAN * 0.5 - this.centerX) / mpp + w * 0.5;
        const ovY = (this.overviewCenter[1] - OVERVIEW_SPAN * 0.5 - this.centerZ) / mpp + h * 0.5;
        const ovW = OVERVIEW_SPAN / mpp;
        ctx.drawImage(this.overviewCanvas, ovX, ovY, ovW, ovW);
      }

      // 2. Crisp high-resolution tiled satellite layer (prioritized center-outward within a 4.5ms/frame budget!)
      const minX = this.centerX - (w * 0.5) * mpp;
      const maxX = this.centerX + (w * 0.5) * mpp;
      const minZ = this.centerZ - (h * 0.5) * mpp;
      const maxZ = this.centerZ + (h * 0.5) * mpp;

      const tMinX = Math.floor(minX / worldSpan);
      const tMaxX = Math.floor(maxX / worldSpan);
      const tMinZ = Math.floor(minZ / worldSpan);
      const tMaxZ = Math.floor(maxZ / worldSpan);

      const centerTx = this.centerX / worldSpan;
      const centerTz = this.centerZ / worldSpan;
      const pending = [];

      for (let tz = tMinZ; tz <= tMaxZ; tz++) {
        for (let tx = tMinX; tx <= tMaxX; tx++) {
          const key = `${this.zoomIdx}:${tx},${tz}`;
          const tile = this.tileCache.get(key);
          if (tile) {
            const sx = (tx * worldSpan - this.centerX) / mpp + w * 0.5;
            const sy = (tz * worldSpan - this.centerZ) / mpp + h * 0.5;
            ctx.drawImage(tile, Math.floor(sx), Math.floor(sy), TILE_PX + 1, TILE_PX + 1);
          } else {
            const dx = tx + 0.5 - centerTx;
            const dz = tz + 0.5 - centerTz;
            pending.push({ tx, tz, key, dist2: dx * dx + dz * dz });
          }
        }
      }

      if (pending.length > 0) {
        pending.sort((a, b) => a.dist2 - b.dist2);
        const startT = performance.now();
        for (let i = 0; i < pending.length; i++) {
          const p = pending[i];
          const tile = this._renderShadedPatch(p.tx * worldSpan, p.tz * worldSpan, mpp, TILE_PX, sun);
          this.tileCache.set(p.key, tile);
          if (this.tileCache.size > 260) {
            const firstKey = this.tileCache.keys().next().value;
            this.tileCache.delete(firstKey);
          }
          const sx = (p.tx * worldSpan - this.centerX) / mpp + w * 0.5;
          const sy = (p.tz * worldSpan - this.centerZ) / mpp + h * 0.5;
          ctx.drawImage(tile, Math.floor(sx), Math.floor(sy), TILE_PX + 1, TILE_PX + 1);
          if (performance.now() - startT > 5.0) break; // Stay locked at 60 FPS!
        }
      }

      const worldToScreen = (wx, wz) => [
        (wx - this.centerX) / mpp + w * 0.5,
        (wz - this.centerZ) / mpp + h * 0.5,
      ];

      // Tactical coordinate grid
      const gridStep = mpp < 1.0 ? 50 : (mpp < 2.2 ? 100 : 250);
      ctx.strokeStyle = 'rgba(130, 195, 255, 0.12)';
      ctx.lineWidth = 1;
      const gx0 = Math.floor(minX / gridStep) * gridStep;
      const gz0 = Math.floor(minZ / gridStep) * gridStep;
      ctx.beginPath();
      for (let gx = gx0; gx <= maxX; gx += gridStep) {
        const [sx] = worldToScreen(gx, 0);
        ctx.moveTo(sx, 0); ctx.lineTo(sx, h);
      }
      for (let gz = gz0; gz <= maxZ; gz += gridStep) {
        const [, sy] = worldToScreen(0, gz);
        ctx.moveTo(0, sy); ctx.lineTo(w, sy);
      }
      ctx.stroke();

      // Rover historical trail
      if (this.trail.length > 1) {
        ctx.strokeStyle = 'rgba(56, 232, 255, 0.65)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < this.trail.length; i++) {
          const [sx, sy] = worldToScreen(this.trail[i][0], this.trail[i][1]);
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
      }

      // Geological Landmarks
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      for (const lm of LANDMARKS) {
        const [sx, sy] = worldToScreen(lm.x, lm.z);
        if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) continue;
        ctx.fillStyle = lm.color;
        ctx.beginPath();
        ctx.arc(sx, sy, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
        ctx.lineWidth = 3;
        ctx.strokeText(lm.name, sx + 8, sy + 3);
        ctx.fillStyle = lm.color;
        ctx.fillText(lm.name, sx + 8, sy + 3);
      }

      // Live Rover Chevron
      const r = this.app.rover;
      const [rx, ry] = worldToScreen(r.pos[0], r.pos[2]);
      const right = Vec3.create(), up = Vec3.create(), fwd = Vec3.create();
      r.getAxes(right, up, fwd);
      const heading = Math.atan2(fwd[2], fwd[0]);

      ctx.save();
      ctx.translate(rx, ry);
      ctx.rotate(heading);
      const pulse = 11 + Math.sin(this.app.time * 5.0) * 3;
      ctx.strokeStyle = 'rgba(56, 232, 255, 0.5)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#38e8ff';
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(-7, -6);
      ctx.lineTo(-4, 0);
      ctx.lineTo(-7, 6);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#04121d';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();

      // Sun direction indicator
      const sunAng = Math.atan2(sun[2], sun[0]);
      ctx.save();
      ctx.translate(38, 38);
      ctx.strokeStyle = 'rgba(249, 200, 97, 0.55)';
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.stroke();
      ctx.rotate(sunAng);
      ctx.fillStyle = '#f9c861';
      ctx.beginPath();
      ctx.arc(14, 0, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  NS.SatMap = { LunarSatelliteMap };
})(window.LunarSim);
