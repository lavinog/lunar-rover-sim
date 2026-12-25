// Interactive LRO-Style Orbital Satellite Map View with Smooth Panning, Zooming & Tactical Overlays
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  const { clamp, Vec3 } = NS.Math;
  const { getHeight, getNormal, getSurfaceBrightness } = NS.Terrain;

  const TILE_PX = 96; // Each cached satellite tile is 96x96 pixels
  const ZOOM_LEVELS = [0.45, 0.85, 1.5, 2.6, 4.2]; // meters per pixel

  const LANDMARKS = [
    { name: 'SELENE-IV LANDER', x: 16.5, z: -14, color: '#f9c861' },
    { name: 'LAUNCH CRATER', x: 14, z: -88, color: '#38e8ff' },
    { name: 'HADLEY RILLE', x: 0, z: -195, color: '#38e8ff' },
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

      // World-space center of satellite camera (meters)
      this.centerX = 0;
      this.centerZ = -60;
      this.zoomIdx = 2; // 1.5 m/px default (~1.2km wide orbital view)
      this.tileCache = new Map();
      this.lastSunKey = '';

      // Breadcrumb path history of rover
      this.trail = [];
      this.lastTrailPos = [0, 0];

      // Panning interaction state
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

      // Double-click anywhere on the satellite map to deploy/teleport rover there!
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
      if (dx * dx + dz * dz > 16) { // every 4 meters
        this.trail.push([x, z]);
        if (this.trail.length > 600) this.trail.shift();
        this.lastTrailPos[0] = x;
        this.lastTrailPos[1] = z;
      }
    }

    // Synthesize one cached LRO-style shaded orbital satellite tile
    _generateTile(tx, tz, zIdx, sunDir) {
      const mpp = ZOOM_LEVELS[zIdx];
      const worldSpan = TILE_PX * mpp;
      const ox = tx * worldSpan;
      const oz = tz * worldSpan;

      const tileCanvas = document.createElement('canvas');
      tileCanvas.width = TILE_PX;
      tileCanvas.height = TILE_PX;
      const tctx = tileCanvas.getContext('2d');
      const img = tctx.createImageData(TILE_PX, TILE_PX);
      const data = img.data;
      const nTmp = Vec3.create();

      // Enhance grazing relief slightly at high noon so orbital topography remains readable
      const lx = sunDir[0];
      const ly = Math.max(0.18, sunDir[1]);
      const lz = sunDir[2];
      const lLen = Math.hypot(lx, ly, lz) || 1;
      const sx = lx / lLen, sy = ly / lLen, sz = lz / lLen;

      for (let py = 0; py < TILE_PX; py++) {
        const wz = oz + (py + 0.5) * mpp;
        for (let px = 0; px < TILE_PX; px++) {
          const wx = ox + (px + 0.5) * mpp;
          const h = getHeight(wx, wz);
          getNormal(wx, wz, nTmp);
          const albedo = getSurfaceBrightness(wx, wz, nTmp[1]);

          // Orbital LRO satellite illumination: crisp directional relief + subtle elevation tone + micro speckle
          let ndl = nTmp[0] * sx + nTmp[1] * sy + nTmp[2] * sz;
          // Deep lunar orbital shadows on steep unlit crater walls!
          const lit = ndl > 0 ? Math.pow(ndl, 0.78) * 1.18 : Math.max(0.02, 0.045 + ndl * 0.06);
          const elevTint = clamp(0.84 + h * 0.0045, 0.65, 1.18);
          const grain = (NS.Math.hash2(Math.floor(wx * 2.0), Math.floor(wz * 2.0)) - 0.5) * 0.055;

          const v = clamp(albedo * lit * elevTint * 0.76 + grain, 0.02, 0.96);
          const c = Math.round(Math.pow(v, 0.85) * 255);
          const idx = (py * TILE_PX + px) * 4;
          data[idx] = c;
          data[idx + 1] = Math.round(c * 0.99);
          data[idx + 2] = Math.round(c * 0.98);
          data[idx + 3] = 255;
        }
      }
      tctx.putImageData(img, 0, 0);
      return tileCanvas;
    }

    render() {
      if (!this.open) return;
      this._resizeCanvas();

      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      const mpp = ZOOM_LEVELS[this.zoomIdx];
      const worldSpan = TILE_PX * mpp;

      // Invalidate satellite cache if Sun angle changed meaningfully
      const sun = this.app.sunDir;
      const sunKey = `${Math.round(this.app.sunElevationDeg / 4)}_${Math.round(this.app.sunAzimuthDeg / 8)}`;
      if (sunKey !== this.lastSunKey) {
        this.tileCache.clear();
        this.lastSunKey = sunKey;
      }

      ctx.fillStyle = '#06080c';
      ctx.fillRect(0, 0, w, h);

      // Visible world bounds
      const minX = this.centerX - (w * 0.5) * mpp;
      const maxX = this.centerX + (w * 0.5) * mpp;
      const minZ = this.centerZ - (h * 0.5) * mpp;
      const maxZ = this.centerZ + (h * 0.5) * mpp;

      const tMinX = Math.floor(minX / worldSpan);
      const tMaxX = Math.floor(maxX / worldSpan);
      const tMinZ = Math.floor(minZ / worldSpan);
      const tMaxZ = Math.floor(maxZ / worldSpan);

      // Build visible satellite tiles briskly so panning & zooming fill smoothly without blank strips
      let builtThisFrame = 0;
      const maxBuildPerFrame = 24;

      for (let tz = tMinZ; tz <= tMaxZ; tz++) {
        for (let tx = tMinX; tx <= tMaxX; tx++) {
          const key = `${this.zoomIdx}:${tx},${tz}`;
          let tile = this.tileCache.get(key);
          if (!tile && builtThisFrame < maxBuildPerFrame) {
            tile = this._generateTile(tx, tz, this.zoomIdx, sun);
            this.tileCache.set(key, tile);
            builtThisFrame++;
            // Evict oldest tiles if cache exceeds 220 tiles
            if (this.tileCache.size > 220) {
              const firstKey = this.tileCache.keys().next().value;
              this.tileCache.delete(firstKey);
            }
          }
          if (tile) {
            const sx = (tx * worldSpan - this.centerX) / mpp + w * 0.5;
            const sy = (tz * worldSpan - this.centerZ) / mpp + h * 0.5;
            ctx.drawImage(tile, Math.floor(sx), Math.floor(sy), TILE_PX + 1, TILE_PX + 1);
          }
        }
      }

      const worldToScreen = (wx, wz) => [
        (wx - this.centerX) / mpp + w * 0.5,
        (wz - this.centerZ) / mpp + h * 0.5,
      ];

      // Subtle tactical orbital coordinate grid lines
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

      // Rover historical track trail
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

      // Geological Landmark Callouts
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

      // Live Rover Position & Heading Chevron
      const r = this.app.rover;
      const [rx, ry] = worldToScreen(r.pos[0], r.pos[2]);
      const right = Vec3.create(), up = Vec3.create(), fwd = Vec3.create();
      r.getAxes(right, up, fwd);
      const heading = Math.atan2(fwd[2], fwd[0]);

      ctx.save();
      ctx.translate(rx, ry);
      ctx.rotate(heading);
      // Pulsing sensor ring
      const pulse = 11 + Math.sin(this.app.time * 5.0) * 3;
      ctx.strokeStyle = 'rgba(56, 232, 255, 0.5)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, pulse, 0, Math.PI * 2);
      ctx.stroke();
      // Directional arrow pointing along rover forward vector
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

      // Sun direction indicator arrow in top-left corner of satellite view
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
