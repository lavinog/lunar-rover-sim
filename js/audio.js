// Procedural Web Audio Synthesizer (Chassis-Conducted Rover & Suit Soundscape)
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
        this.masterGain.gain.value = this.muted ? 0 : 0.42;
        this.masterGain.connect(ctx.destination);

        // Shared 2-second white noise buffer
        const noiseLen = ctx.sampleRate * 2;
        const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
        const ch = noiseBuf.getChannelData(0);
        for (let i = 0; i < noiseLen; i++) ch[i] = Math.random() * 2 - 1;
        this.noiseBuf = noiseBuf;

        // 1. Electric Hub-Motor Harmonic Whine (chassis-conducted through rover frame)
        this.motorOsc1 = ctx.createOscillator();
        this.motorOsc2 = ctx.createOscillator();
        this.motorOsc1.type = 'triangle';
        this.motorOsc2.type = 'sine';
        this.motorOsc1.frequency.value = 95;
        this.motorOsc2.frequency.value = 190;

        this.motorFilter = ctx.createBiquadFilter();
        this.motorFilter.type = 'lowpass';
        this.motorFilter.frequency.value = 600;

        this.motorGain = ctx.createGain();
        this.motorGain.gain.value = 0.0;

        this.motorOsc1.connect(this.motorFilter);
        this.motorOsc2.connect(this.motorFilter);
        this.motorFilter.connect(this.motorGain);
        this.motorGain.connect(this.masterGain);
        this.motorOsc1.start();
        this.motorOsc2.start();

        // 2. Regolith Tire Crunch & Chassis Rumble
        this.gravelSrc = ctx.createBufferSource();
        this.gravelSrc.buffer = noiseBuf;
        this.gravelSrc.loop = true;

        this.gravelFilter = ctx.createBiquadFilter();
        this.gravelFilter.type = 'bandpass';
        this.gravelFilter.frequency.value = 180;
        this.gravelFilter.Q.value = 1.4;

        this.gravelGain = ctx.createGain();
        this.gravelGain.gain.value = 0.0;

        this.gravelSrc.connect(this.gravelFilter);
        this.gravelFilter.connect(this.gravelGain);
        this.gravelGain.connect(this.masterGain);
        this.gravelSrc.start();

        // 3. Cold-Gas RCS Thruster Hiss
        this.rcsSrc = ctx.createBufferSource();
        this.rcsSrc.buffer = noiseBuf;
        this.rcsSrc.loop = true;

        this.rcsFilter = ctx.createBiquadFilter();
        this.rcsFilter.type = 'highpass';
        this.rcsFilter.frequency.value = 1800;

        this.rcsGain = ctx.createGain();
        this.rcsGain.gain.value = 0.0;

        this.rcsSrc.connect(this.rcsFilter);
        this.rcsFilter.connect(this.rcsGain);
        this.rcsGain.connect(this.masterGain);
        this.rcsSrc.start();

        this.ready = true;
      } catch (e) {
        // Silently ignore if audio cannot start
      }
    }

    toggleMute() {
      this.muted = !this.muted;
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.ctx.currentTime, 0.04);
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
      osc.frequency.setValueAtTime(95 + intensity * 40, now);
      osc.frequency.exponentialRampToValueAtTime(28, now + 0.22);

      const vol = clamp(intensity * 0.55, 0.08, 0.55);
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
      // Subtle Apollo Quindar-style two-tone telemetry confirmation beep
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

      // Average wheel RPM
      let avgSpin = 0;
      let avgSlip = 0;
      for (let i = 0; i < 4; i++) {
        avgSpin += Math.abs(rover.wheels[i].spinVel);
        avgSlip += rover.wheels[i].slipSpeed;
      }
      avgSpin *= 0.25;
      avgSlip *= 0.25;

      // Electric motor pitch & gain
      const baseFreq = 68 + avgSpin * 4.8 + (rover.isBoosting ? 55 : 0);
      this.motorOsc1.frequency.setTargetAtTime(baseFreq, now, 0.05);
      this.motorOsc2.frequency.setTargetAtTime(baseFreq * 2.01, now, 0.05);
      this.motorFilter.frequency.setTargetAtTime(320 + avgSpin * 28 + (rover.isBoosting ? 700 : 0), now, 0.06);
      const motorVol = clamp(Math.abs(rover.throttleState) * 0.075 + avgSpin * 0.0012 + (rover.isBoosting ? 0.05 : 0), 0, 0.16);
      this.motorGain.gain.setTargetAtTime(motorVol, now, 0.06);

      // Grounded regolith rolling rumble
      const groundedRatio = rover.groundedCount / 4.0;
      const gravelVol = groundedRatio * clamp(rover.speed / 24.0 * 0.14 + avgSlip * 0.015, 0, 0.22);
      this.gravelGain.gain.setTargetAtTime(gravelVol, now, 0.05);
      this.gravelFilter.frequency.setTargetAtTime(110 + rover.speed * 14 + avgSlip * 25, now, 0.05);

      // Cold-gas RCS puff hiss
      const rcsVol = rover.rcsActive.length > 0 ? 0.09 : 0.0;
      this.rcsGain.gain.setTargetAtTime(rcsVol, now, 0.03);

      // Touchdown chassis impact thump
      if (rover.impactIntensity > 0.22) {
        this.playThump(rover.impactIntensity);
      }

      // Chime on new jump telemetry banner
      if (rover.jump.bannerTimer > 4.05 && this.lastJumpBanner <= 4.05) {
        this.playJumpChime();
      }
      this.lastJumpBanner = rover.jump.bannerTimer;
    }
  }

  NS.Audio = { LunarAudio };
})(window.LunarSim);
