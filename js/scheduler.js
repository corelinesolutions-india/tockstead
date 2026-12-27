// Pure deterministic metronome scheduler, tempo markings, and PCM WAV renderer.
// Shared by live Web Audio playback, offline WAV export, and automated tests.

export const TEMPO_MARKINGS = [
  { name: "Grave", min: 20, max: 39, sample: 32 },
  { name: "Largo", min: 40, max: 59, sample: 50 },
  { name: "Larghetto", min: 60, max: 65, sample: 62 },
  { name: "Adagio", min: 66, max: 75, sample: 70 },
  { name: "Andante", min: 76, max: 107, sample: 92 },
  { name: "Moderato", min: 108, max: 119, sample: 114 },
  { name: "Allegro", min: 120, max: 155, sample: 128 },
  { name: "Vivace", min: 156, max: 175, sample: 164 },
  { name: "Presto", min: 176, max: 199, sample: 184 },
  { name: "Prestissimo", min: 200, max: 300, sample: 216 }
];

export function tempoMarking(bpm) {
  const b = Math.round(clampBpm(bpm));
  for (const m of TEMPO_MARKINGS) {
    if (b >= m.min && b <= m.max) return m.name;
  }
  return b < 20 ? "Grave" : "Prestissimo";
}

export function clampBpm(bpm) {
  const n = Number(bpm);
  if (!Number.isFinite(n)) return 120;
  return Math.max(20, Math.min(300, Math.round(n)));
}

// Position from pivot: 1 - ln(BPM / 20) / ln(15), 0 = bottom (300 BPM), 1 = top (20 BPM)
export function bpmToWeightPos(bpm) {
  const b = Math.max(20, Math.min(300, Number(bpm) || 120));
  return Math.max(0, Math.min(1, 1 - Math.log(b / 20) / Math.log(15)));
}

export function weightPosToBpm(pos) {
  const p = Math.max(0, Math.min(1, Number(pos) || 0));
  const raw = 20 * Math.pow(15, 1 - p);
  return clampBpm(raw);
}

export const METRES = {
  "2/4": { beats: 2, defaultLevels: ["loud", "normal"], compound: false, label: "2/4" },
  "3/4": { beats: 3, defaultLevels: ["loud", "normal", "normal"], compound: false, label: "3/4" },
  "4/4": { beats: 4, defaultLevels: ["loud", "normal", "normal", "normal"], compound: false, label: "4/4" },
  "5/4": { beats: 5, defaultLevels: ["loud", "normal", "normal", "quiet", "normal"], compound: false, label: "5/4" },
  "6/8": { beats: 2, defaultLevels: ["loud", "normal"], compound: true, subPerBeat: 3, label: "6/8 (dotted quarter)" },
  "7/8": { beats: 7, defaultLevels: ["loud", "normal", "normal", "quiet", "normal", "quiet", "normal"], compound: false, label: "7/8" },
  "9/8": { beats: 3, defaultLevels: ["loud", "normal", "normal"], compound: true, subPerBeat: 3, label: "9/8 (dotted quarter)" },
  "12/8": { beats: 4, defaultLevels: ["loud", "normal", "quiet", "normal"], compound: true, subPerBeat: 3, label: "12/8 (dotted quarter)" }
};

export function getMetre(key) {
  return METRES[key] || METRES["4/4"];
}

export function defaultBeatLevels(metreKey) {
  return [...getMetre(metreKey).defaultLevels];
}

export const SUBDIVISIONS = {
  none: { count: 1, label: "None" },
  eighth: { count: 2, label: "Eighths" },
  triplet: { count: 3, label: "Triplets" },
  sixteenth: { count: 4, label: "Sixteenths" }
};

/**
 * Pure metronome engine state for zero-drift anchor-based scheduling.
 * Every beat timestamp is computed as anchorTime + beatOffset * beatDuration,
 * never by repeatedly adding rounded durations.
 */
export function createEngineState(config, startTime = 0) {
  const bpm = clampBpm(config.bpm ?? 120);
  const metreKey = config.metre || "4/4";
  const metre = getMetre(metreKey);
  const levels = Array.isArray(config.levels) && config.levels.length === metre.beats
    ? [...config.levels]
    : defaultBeatLevels(metreKey);

  return {
    bpm,
    metreKey,
    beatsPerBar: metre.beats,
    compound: Boolean(metre.compound),
    levels,
    subdivision: config.subdivision || (metre.compound ? "triplet" : "none"),
    subVolume: config.subVolume ?? 0.65,
    swing: Math.max(50, Math.min(75, Number(config.swing) || 50)),
    sound: config.sound || "wood",
    volume: config.volume ?? 0.85,
    // Speed trainer
    speedOn: Boolean(config.speedOn),
    speedStart: clampBpm(config.speedStart ?? bpm),
    speedEnd: clampBpm(config.speedEnd ?? Math.min(300, bpm + 20)),
    speedStep: Math.max(1, Math.min(20, Math.round(Number(config.speedStep) || 5))),
    speedEveryBars: Math.max(1, Math.min(32, Math.round(Number(config.speedEveryBars) || 4))),
    // Drop bars
    dropOn: Boolean(config.dropOn),
    dropPlayBars: Math.max(1, Math.min(16, Math.round(Number(config.dropPlayBars) || 2))),
    dropMuteBars: Math.max(1, Math.min(16, Math.round(Number(config.dropMuteBars) || 2))),
    dropHideBeats: Boolean(config.dropHideBeats),
    // Polyrhythm
    polyOn: Boolean(config.polyOn),
    polyTop: Math.max(2, Math.min(9, Math.round(Number(config.polyTop) || 3))),
    polyBottom: Math.max(2, Math.min(9, Math.round(Number(config.polyBottom) || 2))),
    // Anchor tracking for drift-free scheduling
    anchorTime: startTime,
    anchorBeatIndex: 0,
    nextBeatIndex: 0,
    nextPolyCycleIndex: 0,
    lastScheduledPolyTime: -1,
    totalBarsCompleted: 0,
    activeBpm: config.speedOn ? clampBpm(config.speedStart ?? bpm) : bpm
  };
}

/**
 * Re-anchor when BPM changes live so no beat is doubled or skipped,
 * and future beats compute cleanly from the new anchor.
 */
export function updateLiveBpm(state, newBpm, currentTime) {
  const clamped = clampBpm(newBpm);
  if (clamped === state.activeBpm) return;
  const oldDur = 60 / state.activeBpm;
  const nextBeatTime = state.anchorTime + (state.nextBeatIndex - state.anchorBeatIndex) * oldDur;
  state.anchorTime = Math.max(currentTime, nextBeatTime);
  state.anchorBeatIndex = state.nextBeatIndex;
  state.bpm = clamped;
  state.activeBpm = clamped;
}

export function getSpeedNextInfo(state) {
  if (!state.speedOn) return null;
  const dir = state.speedEnd >= state.speedStart ? 1 : -1;
  const current = state.activeBpm;
  if ((dir > 0 && current >= state.speedEnd) || (dir < 0 && current <= state.speedEnd)) {
    return { done: true, text: `Holding at ${state.speedEnd} BPM` };
  }
  const nextBpm = dir > 0
    ? Math.min(state.speedEnd, current + state.speedStep)
    : Math.max(state.speedEnd, current - state.speedStep);
  const barsIntoStep = state.totalBarsCompleted % state.speedEveryBars;
  const barsLeft = state.speedEveryBars - barsIntoStep;
  return {
    done: false,
    nextBpm,
    barsLeft,
    text: `Next: ${nextBpm} in ${barsLeft} ${barsLeft === 1 ? "bar" : "bars"}`
  };
}

/**
 * Compute all events whose scheduled time is < windowEnd.
 * Mutates state.nextBeatIndex cleanly so it can be called on every 25ms tick
 * or once for an entire offline duration.
 */
export function scheduleUntil(state, windowEnd) {
  const events = [];

  if (state.polyOn) {
    // Polyrhythm mode: cycle duration = polyBottom beats at activeBpm
    while (true) {
      const cycleDur = (60 / state.activeBpm) * state.polyBottom;
      const cycleStart = state.anchorTime + (state.nextPolyCycleIndex - state.anchorBeatIndex) * cycleDur;
      if (cycleStart >= windowEnd) break;

      // Top row (polyTop evenly spaced across cycle)
      for (let i = 0; i < state.polyTop; i++) {
        const t = cycleStart + (i * cycleDur) / state.polyTop;
        events.push({
          time: t,
          beat: i,
          bar: state.nextPolyCycleIndex,
          subIndex: 0,
          level: i === 0 ? "loud" : "normal",
          row: "top",
          mutedBar: false,
          hideBeat: false,
          bpm: state.activeBpm,
          beatDur: cycleDur / state.polyTop
        });
      }
      // Bottom row (polyBottom evenly spaced across cycle)
      for (let j = 0; j < state.polyBottom; j++) {
        const t = cycleStart + (j * cycleDur) / state.polyBottom;
        events.push({
          time: t,
          beat: j,
          bar: state.nextPolyCycleIndex,
          subIndex: 0,
          level: j === 0 ? "loud" : "quiet",
          row: "bottom",
          mutedBar: false,
          hideBeat: false,
          bpm: state.activeBpm,
          beatDur: cycleDur / state.polyBottom
        });
      }
      state.nextPolyCycleIndex += 1;
    }
    events.sort((a, b) => a.time - b.time);
    return events;
  }

  while (true) {
    const beatDur = 60 / state.activeBpm;
    const beatTime = state.anchorTime + (state.nextBeatIndex - state.anchorBeatIndex) * beatDur;
    if (beatTime >= windowEnd) break;

    const barIndex = Math.floor(state.nextBeatIndex / state.beatsPerBar);
    const beatInBar = state.nextBeatIndex % state.beatsPerBar;

    // Speed trainer step on bar boundary (after bar 0)
    if (state.speedOn && beatInBar === 0 && barIndex > 0 && barIndex % state.speedEveryBars === 0) {
      const dir = state.speedEnd >= state.speedStart ? 1 : -1;
      const target = dir > 0
        ? Math.min(state.speedEnd, state.activeBpm + state.speedStep)
        : Math.max(state.speedEnd, state.activeBpm - state.speedStep);
      if (target !== state.activeBpm) {
        // Re-anchor cleanly at this exact bar start
        state.anchorTime = beatTime;
        state.anchorBeatIndex = state.nextBeatIndex;
        state.activeBpm = target;
      }
    }

    const activeBeatDur = 60 / state.activeBpm;
    state.totalBarsCompleted = barIndex;

    // Drop bars check
    let mutedBar = false;
    if (state.dropOn) {
      const cycle = state.dropPlayBars + state.dropMuteBars;
      const posInCycle = barIndex % cycle;
      mutedBar = posInCycle >= state.dropPlayBars;
    }

    const level = state.levels[beatInBar] || "normal";

    // Main beat event
    events.push({
      time: beatTime,
      beat: beatInBar,
      bar: barIndex,
      subIndex: 0,
      level,
      row: "main",
      mutedBar,
      hideBeat: mutedBar && state.dropHideBeats,
      bpm: state.activeBpm,
      beatDur: activeBeatDur
    });

    // Subdivisions
    const subDef = SUBDIVISIONS[state.subdivision] || SUBDIVISIONS.none;
    const subCount = subDef.count;
    if (subCount > 1 && level !== "silent") {
      for (let s = 1; s < subCount; s++) {
        let frac = s / subCount;
        // Swing applies to eighth-note subdivision (count === 2)
        if (subCount === 2 && state.swing > 50) {
          frac = state.swing / 100;
        }
        events.push({
          time: beatTime + frac * activeBeatDur,
          beat: beatInBar,
          bar: barIndex,
          subIndex: s,
          level: "sub",
          row: "main",
          mutedBar,
          hideBeat: mutedBar && state.dropHideBeats,
          bpm: state.activeBpm,
          beatDur: activeBeatDur
        });
      }
    }

    state.nextBeatIndex += 1;
  }

  return events;
}

/**
 * Pure PCM 16-bit mono WAV renderer for Click Track Maker & tests.
 * Uses the exact same scheduleUntil() logic so click starts are within 1 sample.
 */
export function renderClickTrackWav({
  bpm = 120,
  metre = "4/4",
  bars = 8,
  countInBars = 0,
  subdivision = "none",
  sound = "wood",
  sampleRate = 44100,
  tailSeconds = 0.15
} = {}) {
  const m = getMetre(metre);
  const totalBars = Math.max(1, Math.min(256, Math.round(bars))) + Math.max(0, Math.min(4, Math.round(countInBars)));
  const totalBeats = totalBars * m.beats;
  const beatDur = 60 / clampBpm(bpm);
  const musicalSeconds = totalBeats * beatDur;
  const totalSeconds = musicalSeconds + tailSeconds;
  const numSamples = Math.round(totalSeconds * sampleRate);
  const samples = new Float32Array(numSamples);

  const state = createEngineState({ bpm, metre, subdivision, sound }, 0);
  const events = scheduleUntil(state, musicalSeconds - 1e-9);

  // Render each click with exact sample start
  for (const ev of events) {
    if (ev.mutedBar || ev.level === "silent") continue;
    const startSample = Math.round(ev.time * sampleRate);
    const isCountIn = ev.bar < countInBars;
    const freq = ev.level === "loud"
      ? (isCountIn ? 1480 : 1200)
      : ev.level === "sub"
        ? 680
        : (sound === "low" ? 260 : 840);
    const amp = ev.level === "loud" ? 0.85 : ev.level === "sub" ? 0.42 : 0.65;
    const durSec = sound === "beep" ? 0.055 : sound === "low" ? 0.075 : 0.032;
    const len = Math.min(numSamples - startSample, Math.round(durSec * sampleRate));
    const attack = Math.max(1, Math.round(0.002 * sampleRate));
    const release = Math.max(1, Math.round(0.005 * sampleRate));

    for (let i = 0; i < len; i++) {
      const idx = startSample + i;
      if (idx < 0 || idx >= numSamples) continue;
      const t = i / sampleRate;
      const env = Math.exp(-t * (sound === "low" ? 45 : 85));
      const fadeIn = i < attack ? i / attack : 1;
      const fadeOut = i > len - release ? (len - i) / release : 1;
      const wave = sound === "click"
        ? (Math.sin(2 * Math.PI * freq * t) * 0.7 + Math.sin(2 * Math.PI * freq * 2.4 * t) * 0.3)
        : Math.sin(2 * Math.PI * freq * t);
      samples[idx] = Math.max(-1, Math.min(1, samples[idx] + wave * amp * env * fadeIn * fadeOut));
    }
  }

  // Encode 16-bit PCM WAV
  const dataBytes = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return {
    buffer: buf,
    bytes: new Uint8Array(buf),
    sampleRate,
    numSamples,
    musicalSeconds,
    tailSeconds,
    totalSeconds,
    eventCount: events.length
  };
}
