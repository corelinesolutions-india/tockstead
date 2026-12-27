// Web Audio synthesizer for Tockstead metronome clicks and reference pitch pipe / drone.
// Zero external samples; 2–5ms envelopes prevent pops and clicks.

export function playMetronomeClick(ctx, dest, time, { sound = "wood", level = "normal", volume = 0.85, subVolume = 0.65, row = "main" } = {}) {
  if (level === "silent") return;

  const gainScale = level === "loud"
    ? 1.0
    : level === "normal"
      ? 0.72
      : level === "quiet"
        ? 0.42
        : 0.48 * subVolume;

  const peak = Math.max(0.001, Math.min(1.0, volume * gainScale));
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, time);
  env.gain.linearRampToValueAtTime(peak, time + 0.0025);

  const osc = ctx.createOscillator();

  // Distinguish polyrhythm bottom row pitch clearly
  const polyOffset = row === "bottom" ? 0.66 : 1.0;

  if (sound === "wood") {
    const base = level === "loud" ? 1180 : level === "sub" ? 660 : 840;
    osc.type = "triangle";
    osc.frequency.setValueAtTime(base * polyOffset, time);
    osc.frequency.exponentialRampToValueAtTime(base * polyOffset * 0.72, time + 0.028);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.036);
    osc.connect(env);
    env.connect(dest);
    osc.start(time);
    osc.stop(time + 0.042);
  } else if (sound === "click") {
    const base = level === "loud" ? 1900 : level === "sub" ? 1100 : 1420;
    osc.type = "sine";
    osc.frequency.setValueAtTime(base * polyOffset, time);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.018);
    osc.connect(env);
    env.connect(dest);
    osc.start(time);
    osc.stop(time + 0.024);
  } else if (sound === "beep") {
    const base = level === "loud" ? 1046.5 : level === "sub" ? 659.25 : 880;
    osc.type = "sine";
    osc.frequency.setValueAtTime(base * polyOffset, time);
    env.gain.setValueAtTime(peak, time + 0.035);
    env.gain.linearRampToValueAtTime(0.0001, time + 0.055);
    osc.connect(env);
    env.connect(dest);
    osc.start(time);
    osc.stop(time + 0.06);
  } else {
    // Low drum
    const base = level === "loud" ? 260 : level === "sub" ? 140 : 195;
    osc.type = "sine";
    osc.frequency.setValueAtTime(base * polyOffset, time);
    osc.frequency.exponentialRampToValueAtTime(62, time + 0.065);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.08);
    osc.connect(env);
    env.connect(dest);
    osc.start(time);
    osc.stop(time + 0.085);
  }
}

export class ReferenceTonePlayer {
  constructor() {
    this.ctx = null;
    this.activeNodes = null;
  }

  ensureContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  stop() {
    if (!this.activeNodes || !this.ctx) return;
    const now = this.ctx.currentTime;
    const { gain, oscs } = this.activeNodes;
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
      gain.gain.linearRampToValueAtTime(0.0001, now + 0.04);
      oscs.forEach(o => { try { o.stop(now + 0.05); } catch {} });
    } catch {}
    this.activeNodes = null;
  }

  play(freq, { duration = 2.6, sustain = false, fifth = false, volume = 0.25 } = {}) {
    this.stop();
    const ctx = this.ensureContext();
    const now = ctx.currentTime;

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(Math.min(3600, Math.max(700, freq * 4.5)), now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.025);

    const oscs = [];
    const main = ctx.createOscillator();
    main.type = "triangle";
    main.frequency.setValueAtTime(freq, now);
    main.connect(filter);
    oscs.push(main);

    const sub = ctx.createOscillator();
    sub.type = "sine";
    sub.frequency.setValueAtTime(freq, now);
    sub.connect(filter);
    oscs.push(sub);

    if (fifth) {
      const fOsc = ctx.createOscillator();
      fOsc.type = "sine";
      fOsc.frequency.setValueAtTime(freq * 1.4983, now);
      const fGain = ctx.createGain();
      fGain.gain.setValueAtTime(0.42, now);
      fOsc.connect(fGain);
      fGain.connect(filter);
      oscs.push(fOsc);
    }

    filter.connect(gain);
    gain.connect(ctx.destination);
    oscs.forEach(o => o.start(now));

    if (!sustain) {
      gain.gain.setValueAtTime(volume, now + Math.max(0.1, duration - 0.18));
      gain.gain.linearRampToValueAtTime(0.0001, now + duration);
      oscs.forEach(o => o.stop(now + duration + 0.02));
    }

    this.activeNodes = { gain, oscs, freq, sustain };
  }
}
