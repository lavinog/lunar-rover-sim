// Main Renderer, Multi-Vehicle Controller, Satellite Map & Telemetry Loop
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  const { clamp, lerp, Vec3, Mat4 } = NS.Math;
  const { getHeight } = NS.Terrain;

  const CAMERA_MODES = ['CHASE', 'ROOSTER-TAIL CAM', 'MASTCAM FPV', 'FREE ORBIT'];

  class LunarSimApp {
    constructor() {
      this.canvas = document.getElementById('glCanvas');
      this.gl = this.canvas.getContext('webgl2', {
        antialias: false,
        alpha: false,
        powerPreference: 'high-performance',
      });
      if (!this.gl) {
        document.body.innerHTML = '<div style="color:#fff;padding:40px;font-family:sans-serif">WebGL2 is required to run SELENE-IV Lunar Rover Simulator.</div>';
        return;
      }

      this.gl.getExtension('EXT_color_buffer_float');
      this.gl.getExtension('OES_texture_float_linear');

      this.time = 0;
      this.lastFrame = performance.now();
      this.fpsSmoothed = 60;

      // Wide-range Sun angle controls (1° horizon sunrise to 89° zenith, full 360° azimuth + live solar cycle!)
      this.sunElevationDeg = 16.5;
      this.sunAzimuthDeg = -38.0;
      this.sunAuto = true;
      // Phase matches initial 16.5° elevation: 35.5 - 30.5 * cos(phase) = 16.5 => phase ~ 0.898 rad
      this.sunElPhase = Math.acos((35.5 - this.sunElevationDeg) / 30.5);
      this.sunDir = Vec3.create();
      this.earthDir = Vec3.norm(Vec3.create(), Vec3.create(0.14, 0.24, -0.96));
      this.updateSunVector();

      // Controls state
      this.keys = Object.create(null);
      this.headlightsOn = true;
      this.hudVisible = true;
      this.cameraMode = 0;
      this.orbitYaw = 0.0;
      this.orbitPitch = 0.24;
      this.orbitDist = 8.2;
      this.isDragging = false;
      this.lastMouse = [0, 0];

      // Camera smoothed state
      this.camPos = Vec3.create(0, 4, 8);
      this.camTarget = Vec3.create(0, 1, 0);
      this.camRight = Vec3.create(1, 0, 0);
      this.camUp = Vec3.create(0, 1, 0);
      this.camFov = 58 * Math.PI / 180;

      // Scratch matrices
      this.viewMat = Mat4.create();
      this.projMat = Mat4.create();
      this.viewProj = Mat4.create();
      this.invViewProj = Mat4.create();
      this.lightView = Mat4.create();
      this.lightProj = Mat4.create();
      this.lightVP = Mat4.create();
      this.identityMat = Mat4.create();
      this.tmpMat = Mat4.create();

      this._initScene();
      this._initPostFBOs();
      this.satMap = new NS.SatMap.LunarSatelliteMap(this);
      this._initInput();
      this._initHUD();
      this._resize();

      requestAnimationFrame((t) => this._loop(t));
    }

    updateSunVector() {
      const el = this.sunElevationDeg * Math.PI / 180;
      const az = this.sunAzimuthDeg * Math.PI / 180;
      Vec3.set(
        this.sunDir,
        Math.cos(el) * Math.sin(az),
        Math.sin(el),
        Math.cos(el) * Math.cos(az)
      );
      Vec3.norm(this.sunDir, this.sunDir);
    }

    getActiveVehicle() {
      return this.vehicles[this.activeVehicleIdx];
    }

    selectVehicle(idx) {
      const clamped = ((idx % this.vehicles.length) + this.vehicles.length) % this.vehicles.length;
      if (clamped === this.activeVehicleIdx) return;
      this.activeVehicleIdx = clamped;
      const v = this.getActiveVehicle();
      this.rover.applyVehicleSpec(v.spec, true);
      this._rebuildWheelIndicators();
      this._syncVehicleUI();
    }

    _initScene() {
      const gl = this.gl;
      this.shaders = NS.Shaders.compileAll(gl);

      this.regolithTex = NS.Textures.generateRegolithTextures(gl);
      this.kaptonTex = NS.Textures.generateKaptonFoilNormal(gl);
      this.tireTex = NS.Textures.generateTireTextures(gl);
      this.earthTex = NS.Textures.generateEarthTexture(gl);
      this.dustSpriteTex = NS.Textures.generateDustSprite(gl);
      this.wearTex = NS.Textures.generateWearTexture(gl);

      this.shadowFBO = NS.GL.createShadowFBO(gl, 2048);
      this.emptyVAO = gl.createVertexArray();

      this.terrain = new NS.Terrain.LunarTerrain(gl);
      this.vehicles = NS.Models.createVehicleCatalog(gl);
      this.activeVehicleIdx = 0;

      this.landerMesh = NS.Models.createLanderModel(gl);
      this.earthMesh = NS.Models.createEarthMesh(gl);
      this.beaconMesh = NS.Models.createBeaconMesh(gl);

      const lx = 16.5, lz = -14.0;
      this.landerPos = [lx, getHeight(lx, lz) - 0.15, lz];
      this.landerMat = Mat4.create();
      Mat4.fromTranslation(this.landerMat, this.landerPos[0], this.landerPos[1], this.landerPos[2]);
      Mat4.rotateY(this.landerMat, this.landerMat, -0.65);

      const beaconCoords = [
        [8, -56], [20, -56],
        [-12, -165], [12, -165],
        [82, -118], [94, -128],
      ];
      this.beacons = beaconCoords.map(([bx, bz]) => {
        const m = Mat4.create();
        Mat4.fromTranslation(m, bx, getHeight(bx, bz) - 0.1, bz);
        return m;
      });

      this.rover = new NS.Physics.LunarRoverPhysics(this.landerPos, this.getActiveVehicle().spec);
      this.dust = new NS.Dust.LunarDustSystem(gl);
      this.audio = new NS.Audio.LunarAudio();

      this.terrain.update(this.rover.pos[0], this.rover.pos[2]);

      Vec3.set(this.camPos, 0, this.rover.pos[1] + 2.8, 7.6);
      Vec3.set(this.camTarget, 0, this.rover.pos[1] + 1.0, -4.0);
    }

    _initPostFBOs() {
      const gl = this.gl;
      const w = Math.max(2, this.canvas.width);
      const h = Math.max(2, this.canvas.height);
      if (this.sceneFBO) this.sceneFBO.destroy();
      if (this.bloomA) this.bloomA.destroy();
      if (this.bloomB) this.bloomB.destroy();

      this.sceneFBO = NS.GL.createColorFBO(gl, w, h, true, true);
      const bw = Math.max(2, w >> 2);
      const bh = Math.max(2, h >> 2);
      this.bloomA = NS.GL.createColorFBO(gl, bw, bh, false, true);
      this.bloomB = NS.GL.createColorFBO(gl, bw, bh, false, true);
    }

    _resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      const w = Math.floor(window.innerWidth * dpr);
      const h = Math.floor(window.innerHeight * dpr);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
        this._initPostFBOs();
      }
    }

    _initInput() {
      window.addEventListener('resize', () => this._resize());

      const unlockAudio = () => this.audio.init();
      window.addEventListener('keydown', (e) => {
        unlockAudio();
        const code = e.code;
        if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) {
          e.preventDefault();
        }
        if (!this.keys[code]) {
          this._onKeyPress(code);
        }
        this.keys[code] = true;
      });
      window.addEventListener('keyup', (e) => {
        this.keys[e.code] = false;
      });
      window.addEventListener('blur', () => {
        for (const k in this.keys) this.keys[k] = false;
      });

      this.canvas.addEventListener('mousedown', (e) => {
        unlockAudio();
        this.isDragging = true;
        this.lastMouse = [e.clientX, e.clientY];
      });
      window.addEventListener('mouseup', () => { this.isDragging = false; });
      window.addEventListener('mousemove', (e) => {
        if (!this.isDragging) return;
        const dx = e.clientX - this.lastMouse[0];
        const dy = e.clientY - this.lastMouse[1];
        this.lastMouse = [e.clientX, e.clientY];
        this.orbitYaw -= dx * 0.0065;
        this.orbitPitch = clamp(this.orbitPitch + dy * 0.0055, -0.05, 1.25);
        if (this.cameraMode !== 3) {
          this.cameraMode = 3;
          this._syncCameraBadge();
        }
      });
      this.canvas.addEventListener('wheel', (e) => {
        this.orbitDist = clamp(this.orbitDist + e.deltaY * 0.005, 3.6, 28.0);
      }, { passive: true });
    }

    _onKeyPress(code) {
      if (code === 'Tab' || code === 'KeyN') {
        const isOpen = this.satMap.toggle();
        this.ui.btnMap.classList.toggle('active', isOpen);
      } else if (code === 'Escape' && this.satMap.open) {
        this.satMap.toggle(false);
        this.ui.btnMap.classList.remove('active');
      } else if (code === 'Digit1') {
        this.selectVehicle(0);
      } else if (code === 'Digit2') {
        this.selectVehicle(1);
      } else if (code === 'Digit3') {
        this.selectVehicle(2);
      } else if (code === 'Digit4') {
        this.selectVehicle(3);
      } else if (code === 'Digit5') {
        this.selectVehicle(4);
      } else if (code === 'KeyV') {
        this.selectVehicle(this.activeVehicleIdx + 1);
      } else if (code === 'KeyC') {
        this.cameraMode = (this.cameraMode + 1) % CAMERA_MODES.length;
        this._syncCameraBadge();
      } else if (code === 'KeyL') {
        this.headlightsOn = !this.headlightsOn;
        this._syncToggles();
      } else if (code === 'KeyR') {
        this.rover.reset(true);
      } else if (code === 'KeyT') {
        this.rover.reset(false);
      } else if (code === 'KeyH') {
        this.hudVisible = !this.hudVisible;
        document.getElementById('hud').classList.toggle('hud-hidden', !this.hudVisible);
      } else if (code === 'KeyM') {
        this.audio.toggleMute();
        this._syncToggles();
      } else if (code === 'BracketLeft') {
        this.sunElevationDeg = clamp(this.sunElevationDeg - 4.0, 1.0, 89.0);
        this._syncElPhaseFromDeg();
        this.updateSunVector();
        this._syncSunUI();
      } else if (code === 'BracketRight') {
        this.sunElevationDeg = clamp(this.sunElevationDeg + 4.0, 1.0, 89.0);
        this._syncElPhaseFromDeg();
        this.updateSunVector();
        this._syncSunUI();
      } else if (code === 'Semicolon') {
        this.sunAzimuthDeg = ((this.sunAzimuthDeg - 12 + 540) % 360) - 180;
        this.updateSunVector();
        this._syncSunUI();
      } else if (code === 'Quote') {
        this.sunAzimuthDeg = ((this.sunAzimuthDeg + 12 + 540) % 360) - 180;
        this.updateSunVector();
        this._syncSunUI();
      }
    }

    _initHUD() {
      this.ui = {
        vehicleTitle: document.getElementById('vehicleTitle'),
        driveLabel: document.getElementById('driveLabel'),
        speedKmh: document.getElementById('speedKmh'),
        speedMs: document.getElementById('speedMs'),
        altVal: document.getElementById('altVal'),
        pitchVal: document.getElementById('pitchVal'),
        rollVal: document.getElementById('rollVal'),
        boostBar: document.getElementById('boostBar'),
        dustCount: document.getElementById('dustCount'),
        fpsVal: document.getElementById('fpsVal'),
        camMode: document.getElementById('camMode'),
        bestJump: document.getElementById('bestJump'),
        airLive: document.getElementById('airLive'),
        airTimeLive: document.getElementById('airTimeLive'),
        airAltLive: document.getElementById('airAltLive'),
        jumpBanner: document.getElementById('jumpBanner'),
        jumpGrade: document.getElementById('jumpGrade'),
        jumpStats: document.getElementById('jumpStats'),
        horizonBar: document.getElementById('horizonBar'),
        sunSlider: document.getElementById('sunSlider'),
        sunVal: document.getElementById('sunVal'),
        sunAzSlider: document.getElementById('sunAzSlider'),
        sunAzVal: document.getElementById('sunAzVal'),
        btnSunAuto: document.getElementById('btnSunAuto'),
        btnMap: document.getElementById('btnMap'),
        btnCam: document.getElementById('btnCam'),
        btnLights: document.getElementById('btnLights'),
        btnAudio: document.getElementById('btnAudio'),
        btnReset: document.getElementById('btnReset'),
        wheelGrid: document.getElementById('wheelGrid'),
        vehicleBtns: [
          document.getElementById('vehBtn0'),
          document.getElementById('vehBtn1'),
          document.getElementById('vehBtn2'),
          document.getElementById('vehBtn3'),
          document.getElementById('vehBtn4'),
        ],
        wheels: [],
      };

      this.ui.sunSlider.addEventListener('input', (e) => {
        this.sunElevationDeg = parseFloat(e.target.value);
        this._syncElPhaseFromDeg();
        this.updateSunVector();
        this._syncSunUI();
      });
      this.ui.sunAzSlider.addEventListener('input', (e) => {
        this.sunAzimuthDeg = parseFloat(e.target.value);
        this.updateSunVector();
        this._syncSunUI();
      });
      this.ui.btnSunAuto.addEventListener('click', () => {
        this.sunAuto = !this.sunAuto;
        this._syncSunAutoUI();
      });

      this.ui.btnMap.addEventListener('click', () => {
        this.audio.init();
        const isOpen = this.satMap.toggle();
        this.ui.btnMap.classList.toggle('active', isOpen);
      });
      this.ui.btnCam.addEventListener('click', () => {
        this.audio.init();
        this.cameraMode = (this.cameraMode + 1) % CAMERA_MODES.length;
        this._syncCameraBadge();
      });
      this.ui.btnLights.addEventListener('click', () => {
        this.audio.init();
        this.headlightsOn = !this.headlightsOn;
        this._syncToggles();
      });
      this.ui.btnAudio.addEventListener('click', () => {
        this.audio.init();
        this.audio.toggleMute();
        this._syncToggles();
      });
      this.ui.btnReset.addEventListener('click', () => {
        this.audio.init();
        this.rover.reset(false);
      });

      this.ui.vehicleBtns.forEach((btn, idx) => {
        btn.addEventListener('click', () => {
          this.audio.init();
          this.selectVehicle(idx);
        });
      });

      this._rebuildWheelIndicators();
      this._syncVehicleUI();
      this._syncCameraBadge();
      this._syncToggles();
      this._syncSunUI();
      this._syncSunAutoUI();
    }

    _syncElPhaseFromDeg() {
      const c = clamp((35.5 - this.sunElevationDeg) / 30.5, -1, 1);
      this.sunElPhase = Math.acos(c);
    }

    _syncSunAutoUI() {
      if (!this.ui || !this.ui.btnSunAuto) return;
      this.ui.btnSunAuto.classList.toggle('active', this.sunAuto);
      this.ui.btnSunAuto.textContent = this.sunAuto ? 'SUN: MOVING' : 'SUN: PAUSED';
    }

    _rebuildWheelIndicators() {
      if (!this.ui || !this.ui.wheelGrid) return;
      const n = this.rover.wheels.length;
      this.ui.wheelGrid.innerHTML = '';
      this.ui.wheelGrid.classList.toggle('six-wheel', n === 6);
      this.ui.wheels = [];
      for (let i = 0; i < n; i++) {
        const div = document.createElement('div');
        div.className = 'wheel-ind';
        this.ui.wheelGrid.appendChild(div);
        this.ui.wheels.push(div);
      }
    }

    _syncVehicleUI() {
      if (!this.ui) return;
      const v = this.getActiveVehicle();
      this.ui.vehicleTitle.textContent = v.name;
      this.ui.driveLabel.textContent = v.id === 'titan6_trailer'
        ? '6WD + 4W TRAILER'
        : (v.id === 'titan6'
          ? '6WD HAB DRIVE'
          : (v.id === 'roadster'
            ? 'TRI-MOTOR PLAID EV'
            : (v.id === 'apollo_lrv' ? '4WD APOLLO DELCO' : '4WD HUB DRIVE')));
      this.ui.vehicleBtns.forEach((b, i) => b.classList.toggle('active', i === this.activeVehicleIdx));
    }

    _syncCameraBadge() {
      if (this.ui) this.ui.camMode.textContent = CAMERA_MODES[this.cameraMode];
    }

    _syncToggles() {
      if (!this.ui) return;
      this.ui.btnLights.classList.toggle('active', this.headlightsOn);
      this.ui.btnAudio.classList.toggle('active', !this.audio.muted);
      this.ui.btnAudio.textContent = this.audio.muted ? 'AUDIO OFF' : 'AUDIO ON';
    }

    _syncSunUI() {
      if (!this.ui) return;
      this.ui.sunSlider.value = this.sunElevationDeg.toFixed(1);
      this.ui.sunVal.textContent = `${this.sunElevationDeg.toFixed(0)}°`;
      this.ui.sunAzSlider.value = this.sunAzimuthDeg.toFixed(0);
      this.ui.sunAzVal.textContent = `${this.sunAzimuthDeg >= 0 ? '+' : ''}${this.sunAzimuthDeg.toFixed(0)}°`;
    }

    _readInput() {
      if (this.satMap && this.satMap.open) {
        return { throttle: 0, steer: 0, roll: 0, pitch: 0, vert: 0, boost: false, handbrake: false, brake: 0 };
      }
      const k = this.keys;
      const throttle = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0);
      const steer    = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0);
      const roll     = (k.KeyE ? 1 : 0) - (k.KeyQ ? 1 : 0); // Q = roll left, E = roll right
      const pitch    = (k.KeyI ? 1 : 0) - (k.KeyK ? 1 : 0); // I = pitch forward (nose down), K = pitch back (nose up)
      const vert     = (k.KeyU ? 1 : 0) - (k.KeyJ ? 1 : 0); // U = vertical thrust up, J = vertical thrust down
      const boost    = !!(k.ShiftLeft || k.ShiftRight);
      const handbrake = !!k.Space;
      return { throttle, steer, roll, pitch, vert, boost, handbrake, brake: throttle < 0 ? 1 : 0 };
    }

    _updateCamera(dt) {
      const r = this.rover;
      const sp = this.getActiveVehicle().spec;
      const right = Vec3.create(), up = Vec3.create(), fwd = Vec3.create();
      r.getAxes(right, up, fwd);

      const desiredPos = Vec3.create();
      const desiredTarget = Vec3.create();
      let desiredFov = 58 * Math.PI / 180;

      if (this.cameraMode === 0) {
        const speedPull = clamp(r.speed / 34.0, 0, 1.15) * 3.0 + (r.jump.airborne ? 1.8 : 0);
        const velHorizLen = Math.hypot(r.vel[0], r.vel[2]);
        let trackX = fwd[0], trackZ = fwd[2];
        if (velHorizLen > 4.0 && r.forwardSpeed > 0.5) {
          const blend = clamp((velHorizLen - 4.0) / 14.0, 0, 0.55);
          trackX = lerp(fwd[0], r.vel[0] / velHorizLen, blend);
          trackZ = lerp(fwd[2], r.vel[2] / velHorizLen, blend);
        }
        const tl = Math.hypot(trackX, trackZ) || 1;
        trackX /= tl; trackZ /= tl;

        const backDist = sp.camBack + speedPull;
        const heightOff = sp.camUp + speedPull * 0.30;
        Vec3.set(desiredPos, r.pos[0] - trackX * backDist, r.pos[1] + heightOff, r.pos[2] - trackZ * backDist);
        const gCam = getHeight(desiredPos[0], desiredPos[2]) + 0.85;
        if (desiredPos[1] < gCam) desiredPos[1] = gCam;

        Vec3.set(desiredTarget, r.pos[0] + trackX * 4.8, r.pos[1] + sp.camUp * 0.38, r.pos[2] + trackZ * 4.8);
        desiredFov = (56 + clamp(r.speed / 42.0, 0, 1) * 16 + (r.isBoosting ? 5 : 0)) * Math.PI / 180;
      } else if (this.cameraMode === 1) {
        const scale = sp.camBack / 6.8;
        const sideX = right[0] * 2.5 * scale - fwd[0] * 4.5 * scale;
        const sideZ = right[2] * 2.5 * scale - fwd[2] * 4.5 * scale;
        Vec3.set(desiredPos, r.pos[0] + sideX, r.pos[1] + 1.1 * scale, r.pos[2] + sideZ);
        const gCam = getHeight(desiredPos[0], desiredPos[2]) + 0.45;
        if (desiredPos[1] < gCam) desiredPos[1] = gCam;
        Vec3.set(desiredTarget, r.pos[0] + fwd[0] * 1.5, r.pos[1] + 0.45 * scale, r.pos[2] + fwd[2] * 1.5);
        desiredFov = 64 * Math.PI / 180;
      } else if (this.cameraMode === 2) {
        const fp = sp.fpvPos;
        Vec3.set(
          desiredPos,
          r.pos[0] + right[0] * fp[0] + up[0] * fp[1] + fwd[0] * (-fp[2]),
          r.pos[1] + right[1] * fp[0] + up[1] * fp[1] + fwd[1] * (-fp[2]),
          r.pos[2] + right[2] * fp[0] + up[2] * fp[1] + fwd[2] * (-fp[2])
        );
        Vec3.set(
          desiredTarget,
          desiredPos[0] + fwd[0] * 18.0 - up[0] * 1.1,
          desiredPos[1] + fwd[1] * 18.0 - up[1] * 1.1,
          desiredPos[2] + fwd[2] * 18.0 - up[2] * 1.1
        );
        desiredFov = 70 * Math.PI / 180;
      } else {
        const cp = Math.cos(this.orbitPitch), spP = Math.sin(this.orbitPitch);
        const cy = Math.cos(this.orbitYaw), sy = Math.sin(this.orbitYaw);
        Vec3.set(
          desiredPos,
          r.pos[0] + sy * cp * this.orbitDist,
          r.pos[1] + 0.9 + spP * this.orbitDist,
          r.pos[2] + cy * cp * this.orbitDist
        );
        const gCam = getHeight(desiredPos[0], desiredPos[2]) + 0.5;
        if (desiredPos[1] < gCam) desiredPos[1] = gCam;
        Vec3.set(desiredTarget, r.pos[0], r.pos[1] + 0.8, r.pos[2]);
        desiredFov = 54 * Math.PI / 180;
      }

      const posAlpha = this.cameraMode === 2 ? 1.0 : 1.0 - Math.exp(-dt * 8.5);
      const tgtAlpha = this.cameraMode === 2 ? 1.0 : 1.0 - Math.exp(-dt * 12.0);
      Vec3.lerp(this.camPos, this.camPos, desiredPos, posAlpha);
      Vec3.lerp(this.camTarget, this.camTarget, desiredTarget, tgtAlpha);
      this.camFov = lerp(this.camFov, desiredFov, 1.0 - Math.exp(-dt * 5.0));

      const shake = r.impactIntensity * 0.24;
      const sx = (Math.random() - 0.5) * shake;
      const sy = (Math.random() - 0.5) * shake;
      const camShaken = Vec3.create(this.camPos[0] + sx, this.camPos[1] + sy, this.camPos[2]);

      const upRef = this.cameraMode === 2 ? up : [0, 1, 0];
      Mat4.lookAt(this.viewMat, camShaken, this.camTarget, upRef);
      const aspect = this.canvas.width / Math.max(1, this.canvas.height);
      Mat4.perspective(this.projMat, this.camFov, aspect, 0.15, 3600.0);
      Mat4.multiply(this.viewProj, this.projMat, this.viewMat);
      Mat4.invert(this.invViewProj, this.viewProj);

      Vec3.set(this.camRight, this.viewMat[0], this.viewMat[4], this.viewMat[8]);
      Vec3.set(this.camUp, this.viewMat[1], this.viewMat[5], this.viewMat[9]);
    }

    _updateShadowMatrix() {
      const rPos = this.rover.pos;
      const halfSpan = 56.0;
      const lightDist = 140.0;
      const eye = Vec3.create(
        rPos[0] + this.sunDir[0] * lightDist,
        rPos[1] + this.sunDir[1] * lightDist,
        rPos[2] + this.sunDir[2] * lightDist
      );
      const up = Math.abs(this.sunDir[1]) > 0.96 ? [0, 0, 1] : [0, 1, 0];
      Mat4.lookAt(this.lightView, eye, rPos, up);
      Mat4.ortho(this.lightProj, -halfSpan, halfSpan, -halfSpan, halfSpan, 10.0, 320.0);
      Mat4.multiply(this.lightVP, this.lightProj, this.lightView);

      const texelSpan = 2048.0 * 0.5;
      const ox = this.lightVP[12] * texelSpan;
      const oy = this.lightVP[13] * texelSpan;
      this.lightVP[12] += (Math.round(ox) - ox) / texelSpan;
      this.lightVP[13] += (Math.round(oy) - oy) / texelSpan;
    }

    _buildStrutMatrix(out, a, b) {
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const len = Math.hypot(dx, dy, dz) || 0.001;
      const zx = dx / len, zy = dy / len, zz = dz / len;
      const ux = Math.abs(zy) < 0.95 ? 0 : 1, uy = Math.abs(zy) < 0.95 ? 1 : 0, uz = 0;
      let xx = uy * zz - uz * zy;
      let xy = uz * zx - ux * zz;
      let xz = ux * zy - uy * zx;
      const xl = Math.hypot(xx, xy, xz) || 1;
      xx /= xl; xy /= xl; xz /= xl;
      const yx = zy * xz - zz * xy;
      const yy = zz * xx - zx * xz;
      const yz = zx * xy - zy * xx;
      out[0] = xx; out[1] = xy; out[2] = xz; out[3] = 0;
      out[4] = yx; out[5] = yy; out[6] = yz; out[7] = 0;
      out[8] = dx; out[9] = dy; out[10] = dz; out[11] = 0;
      out[12] = a[0]; out[13] = a[1]; out[14] = a[2]; out[15] = 1;
      return out;
    }

    _drawRover(shader, isShadow) {
      const gl = this.gl;
      const uModel = shader.u.uModel;
      const r = this.rover;
      const v = this.getActiveVehicle();
      const m = this.tmpMat;

      // 1. Main sculpted vehicle chassis
      r.getChassisMatrix(m);
      gl.uniformMatrix4fv(uModel, false, m);
      v.chassis.draw();

      const right = Vec3.create(), up = Vec3.create(), fwd = Vec3.create();
      r.getAxes(right, up, fwd);

      // 2. Articulated Earth-Tracking High-Gain Dish (when equipped)
      if (v.dish && v.dishMount) {
        const dm = v.dishMount;
        const dishWorldPos = Vec3.create(
          r.pos[0] + right[0] * dm[0] + up[0] * dm[1] - fwd[0] * dm[2],
          r.pos[1] + right[1] * dm[0] + up[1] * dm[1] - fwd[1] * dm[2],
          r.pos[2] + right[2] * dm[0] + up[2] * dm[1] - fwd[2] * dm[2]
        );
        const dzx = -this.earthDir[0], dzy = -this.earthDir[1], dzz = -this.earthDir[2];
        let dxx = dzz, dxy = 0, dxz = -dzx;
        const dxl = Math.hypot(dxx, dxz) || 1;
        dxx /= dxl; dxz /= dxl;
        const dyx = dzy * dxz - dzz * dxy;
        const dyy = dzz * dxx - dzx * dxz;
        const dyz = dzx * dxy - dzy * dxx;
        m[0] = dxx; m[1] = dxy; m[2] = dxz; m[3] = 0;
        m[4] = dyx; m[5] = dyy; m[6] = dyz; m[7] = 0;
        m[8] = dzx; m[9] = dzy; m[10] = dzz; m[11] = 0;
        m[12] = dishWorldPos[0]; m[13] = dishWorldPos[1]; m[14] = dishWorldPos[2]; m[15] = 1;
        gl.uniformMatrix4fv(uModel, false, m);
        v.dish.draw();
      }

      // 3. Articulated 4-wheel OR 6-wheel double-wishbone suspension & wheels
      const innerMount = Vec3.create();
      const upperMount = Vec3.create();
      for (let i = 0; i < r.wheels.length; i++) {
        const w = r.wheels[i];
        const mt = w.mount;

        Vec3.set(
          innerMount,
          r.pos[0] + right[0] * mt.innerX + up[0] * 0.04 - fwd[0] * mt.z,
          r.pos[1] + right[1] * mt.innerX + up[1] * 0.04 - fwd[1] * mt.z,
          r.pos[2] + right[2] * mt.innerX + up[2] * 0.04 - fwd[2] * mt.z
        );
        this._buildStrutMatrix(m, innerMount, w.worldHubPos);
        gl.uniformMatrix4fv(uModel, false, m);
        v.strut.draw();

        Vec3.set(
          upperMount,
          r.pos[0] + right[0] * (mt.innerX * 1.12) + up[0] * mt.upperY - fwd[0] * mt.z,
          r.pos[1] + right[1] * (mt.innerX * 1.12) + up[1] * mt.upperY - fwd[1] * mt.z,
          r.pos[2] + right[2] * (mt.innerX * 1.12) + up[2] * mt.upperY - fwd[2] * mt.z
        );
        this._buildStrutMatrix(m, upperMount, w.worldHubPos);
        gl.uniformMatrix4fv(uModel, false, m);
        v.strut.draw();

        r.getWheelMatrix(i, m);
        gl.uniformMatrix4fv(uModel, false, m);
        v.wheel.draw();
      }

      // 3B. Articulated 4-Wheel Lunar Cargo Trailer (when equipped!)
      if (v.trailer && r.trailer) {
        const tl = r.trailer;
        const tlModel = v.trailer;
        tl.getChassisMatrix(m);
        gl.uniformMatrix4fv(uModel, false, m);
        tlModel.chassis.draw();

        const tlR = Vec3.create(), tlU = Vec3.create(), tlF = Vec3.create();
        tl.getAxes(tlR, tlU, tlF);
        for (let i = 0; i < tl.wheels.length; i++) {
          const w = tl.wheels[i];
          const mt = w.mount;

          Vec3.set(
            innerMount,
            tl.pos[0] + tlR[0] * mt.innerX + tlU[0] * 0.14 - tlF[0] * mt.z,
            tl.pos[1] + tlR[1] * mt.innerX + tlU[1] * 0.14 - tlF[1] * mt.z,
            tl.pos[2] + tlR[2] * mt.innerX + tlU[2] * 0.14 - tlF[2] * mt.z
          );
          this._buildStrutMatrix(m, innerMount, w.worldHubPos);
          gl.uniformMatrix4fv(uModel, false, m);
          tlModel.strut.draw();

          Vec3.set(
            upperMount,
            tl.pos[0] + tlR[0] * (mt.innerX * 1.12) + tlU[0] * mt.upperY - tlF[0] * mt.z,
            tl.pos[1] + tlR[1] * (mt.innerX * 1.12) + tlU[1] * mt.upperY - tlF[1] * mt.z,
            tl.pos[2] + tlR[2] * (mt.innerX * 1.12) + tlU[2] * mt.upperY - tlF[2] * mt.z
          );
          this._buildStrutMatrix(m, upperMount, w.worldHubPos);
          gl.uniformMatrix4fv(uModel, false, m);
          tlModel.strut.draw();

          tl.getWheelMatrix(i, m);
          gl.uniformMatrix4fv(uModel, false, m);
          tlModel.wheel.draw();
        }
      }

      // 4. Selene-IV Descent Lander Base & Jump Beacons
      gl.uniformMatrix4fv(uModel, false, this.landerMat);
      this.landerMesh.draw();
      if (!isShadow) {
        for (let i = 0; i < this.beacons.length; i++) {
          gl.uniformMatrix4fv(uModel, false, this.beacons[i]);
          this.beaconMesh.draw();
        }
      }
    }

    _render() {
      const gl = this.gl;
      this.terrain.uploadTracksIfDirty();
      this._updateShadowMatrix();

      // PASS 1: 2048x2048 Directional Sun Shadow Map
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFBO.fbo);
      gl.viewport(0, 0, this.shadowFBO.size, this.shadowFBO.size);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);

      const shShadow = this.shaders.shadow;
      gl.useProgram(shShadow.program);
      gl.uniformMatrix4fv(shShadow.u.uLightVP, false, this.lightVP);

      gl.uniformMatrix4fv(shShadow.u.uModel, false, this.identityMat);
      for (const ch of this.terrain.chunks.values()) {
        if (ch.castShadow) ch.mesh.draw();
      }
      const rPos = this.rover.pos;
      for (let i = 0; i < this.terrain.activeRocks.length; i++) {
        const rk = this.terrain.activeRocks[i];
        if (Math.abs(rk.x - rPos[0]) < 62 && Math.abs(rk.z - rPos[2]) < 62) {
          gl.uniformMatrix4fv(shShadow.u.uModel, false, rk.mat);
          this.terrain.rockMeshes[rk.meshIdx].draw();
        }
      }
      this._drawRover(shShadow, true);

      // PASS 2: Main HDR Scene Render
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFBO.fbo);
      gl.viewport(0, 0, this.sceneFBO.width, this.sceneFBO.height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      // 2A. Vacuum Space Sky Dome
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      const shSky = this.shaders.sky;
      gl.useProgram(shSky.program);
      gl.uniformMatrix4fv(shSky.u.uInvViewProj, false, this.invViewProj);
      gl.uniform3fv(shSky.u.uCamPos, this.camPos);
      gl.uniform3fv(shSky.u.uSunDir, this.sunDir);
      gl.bindVertexArray(this.emptyVAO);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // 2B. Photorealistic 3D Earth
      gl.enable(gl.CULL_FACE);
      const shEarth = this.shaders.earth;
      gl.useProgram(shEarth.program);
      const earthDist = 2200.0;
      const earthRad = 148.0;
      const earthMat = this.tmpMat;
      Mat4.fromTranslation(
        earthMat,
        this.camPos[0] + this.earthDir[0] * earthDist,
        this.camPos[1] + this.earthDir[1] * earthDist,
        this.camPos[2] + this.earthDir[2] * earthDist
      );
      Mat4.rotateZ(earthMat, earthMat, 0.35);
      Mat4.scale(earthMat, earthMat, earthRad, earthRad, earthRad);
      gl.uniformMatrix4fv(shEarth.u.uViewProj, false, this.viewProj);
      gl.uniformMatrix4fv(shEarth.u.uModel, false, earthMat);
      gl.uniform3fv(shEarth.u.uCamPos, this.camPos);
      gl.uniform3fv(shEarth.u.uSunDir, this.sunDir);
      gl.uniform1f(shEarth.u.uTime, this.time);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.earthTex);
      gl.uniform1i(shEarth.u.uEarthTex, 0);
      this.earthMesh.draw();

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);

      const right = Vec3.create(), up = Vec3.create(), fwd = Vec3.create();
      this.rover.getAxes(right, up, fwd);
      const hl = this.getActiveVehicle().spec.headlights;
      const headL = Vec3.create(
        rPos[0] - right[0] * hl.x + up[0] * hl.y + fwd[0] * (-hl.z),
        rPos[1] - right[1] * hl.x + up[1] * hl.y + fwd[1] * (-hl.z),
        rPos[2] - right[2] * hl.x + up[2] * hl.y + fwd[2] * (-hl.z)
      );
      const headR = Vec3.create(
        rPos[0] + right[0] * hl.x + up[0] * hl.y + fwd[0] * (-hl.z),
        rPos[1] + right[1] * hl.x + up[1] * hl.y + fwd[1] * (-hl.z),
        rPos[2] + right[2] * hl.x + up[2] * hl.y + fwd[2] * (-hl.z)
      );
      const headDir = Vec3.norm(Vec3.create(), Vec3.create(
        fwd[0] - up[0] * 0.14,
        fwd[1] - up[1] * 0.14,
        fwd[2] - up[2] * 0.14
      ));

      // 2C. Lunar Terrain & Boulders
      const shTerr = this.shaders.terrain;
      gl.useProgram(shTerr.program);
      gl.uniformMatrix4fv(shTerr.u.uViewProj, false, this.viewProj);
      gl.uniformMatrix4fv(shTerr.u.uLightVP, false, this.lightVP);
      gl.uniform3fv(shTerr.u.uCamPos, this.camPos);
      gl.uniform3fv(shTerr.u.uSunDir, this.sunDir);
      gl.uniform3fv(shTerr.u.uEarthDir, this.earthDir);
      gl.uniform3fv(shTerr.u.uRoverPos, rPos);
      gl.uniform1f(shTerr.u.uTrackSpan, this.terrain.trackWorldSpan);
      gl.uniform1f(shTerr.u.uHeadlightsOn, this.headlightsOn ? 1.0 : 0.0);
      gl.uniform3fv(shTerr.u.uHeadPosL, headL);
      gl.uniform3fv(shTerr.u.uHeadPosR, headR);
      gl.uniform3fv(shTerr.u.uHeadDir, headDir);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.regolithTex.albedo);
      gl.uniform1i(shTerr.u.uRegolithAlbedo, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.regolithTex.normal);
      gl.uniform1i(shTerr.u.uRegolithNormal, 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.terrain.trackTex);
      gl.uniform1i(shTerr.u.uTrackTex, 2);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.shadowFBO.depthTex);
      gl.uniform1i(shTerr.u.uShadowMap, 3);

      gl.uniform1f(shTerr.u.uIsRock, 0.0);
      gl.uniformMatrix4fv(shTerr.u.uModel, false, this.identityMat);
      for (const ch of this.terrain.chunks.values()) ch.mesh.draw();
      if (this.terrain.horizonMesh) this.terrain.horizonMesh.draw();

      gl.uniform1f(shTerr.u.uIsRock, 1.0);
      for (let i = 0; i < this.terrain.activeRocks.length; i++) {
        const rk = this.terrain.activeRocks[i];
        gl.uniformMatrix4fv(shTerr.u.uModel, false, rk.mat);
        this.terrain.rockMeshes[rk.meshIdx].draw();
      }

      // 2D. Aerospace PBR Vehicles, Lander & Beacons
      const shPbr = this.shaders.pbr;
      gl.useProgram(shPbr.program);
      gl.uniformMatrix4fv(shPbr.u.uViewProj, false, this.viewProj);
      gl.uniformMatrix4fv(shPbr.u.uLightVP, false, this.lightVP);
      gl.uniform3fv(shPbr.u.uCamPos, this.camPos);
      gl.uniform3fv(shPbr.u.uSunDir, this.sunDir);
      gl.uniform3fv(shPbr.u.uEarthDir, this.earthDir);
      gl.uniform1f(shPbr.u.uEmissiveBoost, this.headlightsOn ? 1.0 : 0.0);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.kaptonTex);
      gl.uniform1i(shPbr.u.uKaptonNormal, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.tireTex.albedo);
      gl.uniform1i(shPbr.u.uTireAlbedo, 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.tireTex.normal);
      gl.uniform1i(shPbr.u.uTireNormal, 2);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.shadowFBO.depthTex);
      gl.uniform1i(shPbr.u.uShadowMap, 3);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, this.wearTex);
      gl.uniform1i(shPbr.u.uWearTex, 4);

      this._drawRover(shPbr, false);

      // 2E. Persistent Darker Ballistic Lunar Dust & RCS Plumes
      gl.disable(gl.CULL_FACE);
      this.dust.render(
        this.shaders.dust,
        this.viewProj,
        this.lightVP,
        this.camPos,
        this.camRight,
        this.camUp,
        this.sunDir,
        this.dustSpriteTex,
        this.shadowFBO.depthTex
      );

      // PASS 3: HDR Bloom + ACES Filmic Composite
      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(this.emptyVAO);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomA.fbo);
      gl.viewport(0, 0, this.bloomA.width, this.bloomA.height);
      const shEx = this.shaders.bloomExtract;
      gl.useProgram(shEx.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sceneFBO.colorTex);
      gl.uniform1i(shEx.u.uSceneTex, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const shBlur = this.shaders.blur;
      gl.useProgram(shBlur.program);
      gl.uniform1i(shBlur.u.uTex, 0);
      for (let pass = 0; pass < 2; pass++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomB.fbo);
        gl.bindTexture(gl.TEXTURE_2D, this.bloomA.colorTex);
        gl.uniform2f(shBlur.u.uDir, 1.0 / this.bloomA.width, 0.0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomA.fbo);
        gl.bindTexture(gl.TEXTURE_2D, this.bloomB.colorTex);
        gl.uniform2f(shBlur.u.uDir, 0.0, 1.0 / this.bloomA.height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      const shComp = this.shaders.composite;
      gl.useProgram(shComp.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sceneFBO.colorTex);
      gl.uniform1i(shComp.u.uSceneTex, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.bloomA.colorTex);
      gl.uniform1i(shComp.u.uBloomTex, 1);

      // Exposure adapts smoothly across the full 1°..89° lunar Sun elevation range!
      const sunElevComp = lerp(1.52, 0.78, clamp((this.sunElevationDeg - 1) / 88, 0, 1));
      gl.uniform1f(shComp.u.uExposure, sunElevComp);
      gl.uniform1f(shComp.u.uTime, this.time);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    _updateHUD() {
      if (!this.hudVisible || !this.ui) return;
      const r = this.rover;
      const kmh = r.speed * 3.6;
      this.ui.speedKmh.textContent = kmh.toFixed(0).padStart(3, '0');
      this.ui.speedMs.textContent = `${r.speed.toFixed(1)} m/s`;
      this.ui.altVal.textContent = `${r.altitude.toFixed(1)} m`;

      const right = Vec3.create(), up = Vec3.create(), fwd = Vec3.create();
      r.getAxes(right, up, fwd);
      const pitchDeg = Math.asin(clamp(fwd[1], -1, 1)) * 180 / Math.PI;
      const rollDeg = Math.asin(clamp(right[1], -1, 1)) * 180 / Math.PI;
      this.ui.pitchVal.textContent = `${pitchDeg >= 0 ? '+' : ''}${pitchDeg.toFixed(0)}°`;
      this.ui.rollVal.textContent = `${rollDeg >= 0 ? '+' : ''}${rollDeg.toFixed(0)}°`;
      this.ui.horizonBar.style.transform = `translateY(${clamp(pitchDeg * 0.7, -22, 22)}px) rotate(${clamp(-rollDeg, -45, 45)}deg)`;

      this.ui.boostBar.style.width = `${(r.boostEnergy * 100).toFixed(1)}%`;
      this.ui.boostBar.classList.toggle('boosting', r.isBoosting);

      const maxTravel = (r.spec.suspRest - r.spec.suspMin) || 0.55;
      for (let i = 0; i < r.wheels.length && i < this.ui.wheels.length; i++) {
        const w = r.wheels[i];
        const el = this.ui.wheels[i];
        el.classList.toggle('grounded', w.grounded);
        const pct = w.grounded ? clamp((w.compression / maxTravel) * 100, 12, 100) : 0;
        el.style.setProperty('--load', `${pct.toFixed(0)}%`);
      }

      this.ui.dustCount.textContent = this.dust.count.toLocaleString();
      this.ui.fpsVal.textContent = `${Math.round(this.fpsSmoothed)} FPS`;
      this.ui.bestJump.textContent = r.jump.bestDistance > 0
        ? `${r.jump.bestDistance.toFixed(1)} m / ${r.jump.bestAirTime.toFixed(2)} s`
        : '—';

      const j = r.jump;
      if (r.rcsFiring || (j.airborne && j.airTime > 0.25)) {
        this.ui.airLive.classList.add('visible');
        this.ui.airTimeLive.textContent = j.airborne ? `${j.airTime.toFixed(2)}s` : 'RCS';
        this.ui.airAltLive.textContent = `${r.altitude.toFixed(1)}m`;
      } else {
        this.ui.airLive.classList.remove('visible');
      }

      // Sync moving sun sliders live
      if (this.sunAuto) {
        this._syncSunUI();
      }

      if (j.bannerTimer > 0) {
        this.ui.jumpBanner.classList.add('visible');
        this.ui.jumpGrade.textContent = j.lastGrade;
        this.ui.jumpStats.textContent = `${j.lastDistance.toFixed(1)} m DISTANCE  •  ${j.lastAirTime.toFixed(2)} s AIRTIME  •  ${j.lastPeakAlt.toFixed(1)} m PEAK ALT`;
      } else {
        this.ui.jumpBanner.classList.remove('visible');
      }
    }

    _loop(now) {
      const rawDt = (now - this.lastFrame) * 0.001;
      this.lastFrame = now;
      const dt = clamp(rawDt, 0.001, 0.05);
      this.time += dt;
      this.fpsSmoothed = lerp(this.fpsSmoothed, 1.0 / Math.max(rawDt, 0.001), 0.08);

      // Animate Sun position smoothly over time across the lunar sky (shifts shadows & Earth phase live!)
      if (this.sunAuto) {
        this.sunAzimuthDeg += dt * 2.2;
        if (this.sunAzimuthDeg > 180) this.sunAzimuthDeg -= 360;
        this.sunElPhase += dt * 0.032;
        this.sunElevationDeg = 35.5 - 30.5 * Math.cos(this.sunElPhase);
        this.updateSunVector();
      }

      const input = this._readInput();
      this.terrain.update(this.rover.pos[0], this.rover.pos[2]);
      this.rover.update(dt, input, this.terrain.activeRocks, this.dust, this.terrain, this.getActiveVehicle().id);
      this.dust.update(dt);
      this.audio.update(this.rover);
      this.satMap.recordTrail(this.rover.pos[0], this.rover.pos[2]);
      this._updateCamera(dt);
      this._render();
      this.satMap.render();
      this._updateHUD();

      requestAnimationFrame((t) => this._loop(t));
    }
  }

  window.addEventListener('DOMContentLoaded', () => {
    window.lunarApp = new LunarSimApp();
  });
})(window.LunarSim);
