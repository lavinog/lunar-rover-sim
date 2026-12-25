// Procedural Web Audio Synthesizer — Authentic EV Inverter/PMSM Electric Whine & Lunar Chassis Audio
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  const { clamp } = NS.Math;

  class LunarAudio {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this.ready = false;
      this.lastImpactTime = 0;
      this.lastJumpBanner = 0;
    }

    init() {
      if (this.ready) {
        if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
        return;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      try {
        const ctx = new AudioCtx();
        this.ctx = ctx;

        this.masterGain = ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.44;
        this.masterGain.connect(ctx.destination);

        // Shared 2-second white noise buffer
        const noiseLen = ctx.sampleRate * 2;
        const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
        const ch = noiseBuf.getChannelData(0);
        for (let i = 0; i < noiseLen; i++) ch[i] = Math.random() * 2 - 1;
        this.noiseBuf = noiseBuf;

        // ============================================================
        // 1. Authentic High-Voltage Electric Powertrain Synthesizer
        //    Layer A: PMSM Stator Fundamental + 2nd Harmonic (clean electric hum)
        //    Layer B: High-Frequency Gear Reduction & Inverter PWM Whine (Formula E / Tesla Plaid!)
        //    Layer C: Subtle Regenerative Braking / Boost Harmonic Ring
        // ============================================================
        this.statorOsc = ctx.createOscillator();
        this.statorOsc.type = 'sine';
        this.statorOsc.frequency.value = 180;

        this.harmonicOsc = ctx.createOscillator();
        this.harmonicOsc.type = 'triangle';
        this.harmonicOsc.frequency.value = 540;

        this.inverterOsc = ctx.createOscillator();
        this.inverterOsc.type = 'sine';
        this.inverterOsc.frequency.value = 1120;

        this.pwmSubOsc = ctx.createOscillator();
        this.pwmSubOsc.type = 'sine';
        this.pwmSubOsc.frequency.value = 1680;

        // Clean resonant bandpass/lowpass shaping for futuristic EV tone
        this.statorGain = ctx.createGain();
        this.statorGain.gain.value = 0.0;

        this.inverterFilter = ctx.createBiquadFilter();
        this.inverterFilter.type = 'bandpass';
        this.inverterFilter.frequency.value = 1400;
        this.inverterFilter.Q.value = 2.6;

        this.inverterGain = ctx.createGain();
        this.inverterGain.gain.value = 0.0;

        this.pwmGain = ctx.createGain();
        this.pwmGain.gain.value = 0.0;

        // Subtle high-voltage idle hum
        this.idleOsc = ctx.createOscillator();
        this.idleOsc.type = 'sine';
        this.idleOsc.frequency.value = 120;
        this.idleGain = ctx.createGain();
        this.idleGain.gain.value = 0.012;

        this.statorOsc.connect(this.statorGain);
        this.statorGain.connect(this.masterGain);

        this.harmonicOsc.connect(this.inverterFilter);
        this.inverterOsc.connect(this.inverterFilter);
        this.inverterFilter.connect(this.inverterGain);
        this.inverterGain.connect(this.masterGain);

        this.pwmSubOsc.connect(this.pwmGain);
        this.pwmGain.connect(this.masterGain);

        this.idleOsc.connect(this.idleGain);
        this.idleGain.connect(this.masterGain);

        this.statorOsc.start();
        this.harmonicOsc.start();
        this.inverterOsc.start();
        this.pwmSubOsc.start();
        this.idleOsc.start();

        // 2. Chassis-Conducted Regolith Tire Crunch & Rumble
        this.gravelSrc = ctx.createBufferSource();
        this.gravelSrc.buffer = noiseBuf;
        this.gravelSrc.loop = true;

        this.gravelFilter = ctx.createBiquadFilter();
        this.gravelFilter.type = 'bandpass';
        this.gravelFilter.frequency.value = 160;
        this.gravelFilter.Q.value = 1.6;

        this.gravelGain = ctx.createGain();
        this.gravelGain.gain.value = 0.0;

        this.gravelSrc.connect(this.gravelFilter);
        this.gravelFilter.connect(this.gravelGain);
        this.gravelGain.connect(this.masterGain);
        this.gravelSrc.start();

        // 3. Cold-Gas RCS Attitude / SpaceX Thruster Hiss
        this.rcsSrc = ctx.createBufferSource();
        this.rcsSrc.buffer = noiseBuf;
        this.rcsSrc.loop = true;

        this.rcsFilter = ctx.createBiquadFilter();
        this.rcsFilter.type = 'highpass';
        this.rcsFilter.frequency.value = 2100;

        this.rcsGain = ctx.createGain();
        this.rcsGain.gain.value = 0.0;

        this.rcsSrc.connect(this.rcsFilter);
        this.rcsFilter.connect(this.rcsGain);
        this.rcsGain.connect(this.masterGain);
        this.rcsSrc.start();

        this.ready = true;
      } catch (e) {
        // Ignore if audio unavailable
      }
    }

    toggleMute() {
      this.muted = !this.muted;
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.44, this.ctx.currentTime, 0.04);
      }
      return this.muted;
    }

    playThump(intensity) {
      if (!this.ready || this.muted) return;
      const now = this.ctx.currentTime;
      if (now - this.lastImpactTime < 0.14) return;
      this.lastImpactTime = now;

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(92 + intensity * 38, now);
      osc.frequency.exponentialRampToValueAtTime(26, now + 0.22);

      const vol = clamp(intensity * 0.52, 0.08, 0.52);
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.26);
    }

    playJumpChime() {
      if (!this.ready || this.muted) return;
      const now = this.ctx.currentTime;
      const freqs = [880, 1320];
      freqs.forEach((f, idx) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = f;
        const t0 = now + idx * 0.09;
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(0.11, t0 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.18);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(t0);
        osc.stop(t0 + 0.20);
      });
    }

    update(rover) {
      if (!this.ready || !this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const nW = rover.wheels.length || 4;
      const pitchScale = (rover.spec && rover.spec.motorPitchScale) || 1.0;

      let avgSpin = 0;
      let avgSlip = 0;
      for (let i = 0; i < nW; i++) {
        avgSpin += Math.abs(rover.wheels[i].spinVel);
        avgSlip += rover.wheels[i].slipSpeed;
      }
      avgSpin /= nW;
      avgSlip /= nW;

      const load = Math.abs(rover.throttleState);
      const boost = rover.isBoosting ? 1.0 : 0.0;
      const regen = rover.regenLevel || 0.0;

      // Smooth high-tech EV frequency sweep proportional to motor RPM
      const statorFreq = (135 + avgSpin * 11.5 + boost * 95) * pitchScale;
      const gearWhineFreq = statorFreq * 2.98;   // Crisp electric reduction-gear whine
      const inverterFreq = statorFreq * 4.52 + (boost * 320) - (regen * 160); // Classic EV inverter whistle!
      const pwmCarrier = 1850 * pitchScale + avgSpin * 26.0 + boost * 620;    // High-voltage PWM shimmer

      this.statorOsc.frequency.setTargetAtTime(clamp(statorFreq, 80, 1800), now, 0.035);
      this.harmonicOsc.frequency.setTargetAtTime(clamp(gearWhineFreq, 240, 4200), now, 0.035);
      this.inverterOsc.frequency.setTargetAtTime(clamp(inverterFreq, 360, 5600), now, 0.035);
      this.pwmSubOsc.frequency.setTargetAtTime(clamp(pwmCarrier, 900, 7200), now, 0.04);

      this.inverterFilter.frequency.setTargetAtTime(clamp(inverterFreq * 0.92, 400, 5800), now, 0.04);

      // Gain envelope: clean silent stop -> silky rising electric torque whine under throttle/regen/boost!
      const motionNorm = clamp(avgSpin / 38.0, 0, 1);
      const statorVol = clamp((load * 0.048 + motionNorm * 0.042 + boost * 0.035 + regen * 0.035), 0, 0.13);
      const invVol = clamp((load * 0.042 + motionNorm * 0.036 + boost * 0.055 + regen * 0.048) * (0.25 + motionNorm * 0.75 + load * 0.5), 0, 0.14);
      const pwmVol = clamp((load * 0.016 + boost * 0.028 + regen * 0.018) * (0.3 + motionNorm * 0.7), 0, 0.055);

      this.statorGain.gain.setTargetAtTime(statorVol, now, 0.045);
      this.inverterGain.gain.setTargetAtTime(invVol, now, 0.045);
      this.pwmGain.gain.setTargetAtTime(pwmVol, now, 0.045);

      // Grounded regolith rolling crunch
      const groundedRatio = rover.groundedCount / nW;
      const gravelVol = groundedRatio * clamp(rover.speed / 26.0 * 0.11 + avgSlip * 0.012, 0, 0.18);
      this.gravelGain.gain.setTargetAtTime(gravelVol, now, 0.05);
      this.gravelFilter.frequency.setTargetAtTime(110 + rover.speed * 13 + avgSlip * 24, now, 0.05);

      // Cold-gas RCS / SpaceX booster hiss
      const rcsVol = rover.rcsActive.length > 0 ? (boost > 0.5 ? 0.14 : 0.085) : 0.0;
      this.rcsGain.gain.setTargetAtTime(rcsVol, now, 0.03);

      if (rover.impactIntensity > 0.22) {
        this.playThump(rover.impactIntensity);
      }

      if (rover.jump.bannerTimer > 4.05 && this.lastJumpBanner <= 4.05) {
        this.playJumpChime();
      }
      this.lastJumpBanner = rover.jump.bannerTimer;
    }
  }

  NS.Audio = { LunarAudio };
})(window.LunarSim);
