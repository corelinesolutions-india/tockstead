// Pure McLeod Pitch Method (MPM / NSDF) pitch detector.
// Handles standard instruments (4096 samples) and 5-string bass low B0 30.87 Hz (8192 samples).
// Shared by live tuner and deterministic unit tests.

export const NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

export const TRANSPOSITIONS = {
  C: { semitones: 0, label: "Concert C" },
  Bb: { semitones: 2, label: "Bb (trumpet, clarinet, tenor sax)" },
  Eb: { semitones: 9, label: "Eb (alto & baritone sax)" },
  F: { semitones: 7, label: "F (French horn)" }
};

export function freqToMidi(freq, a4 = 440) {
  return 69 + 12 * Math.log2(freq / a4);
}

export function midiToFreq(midi, a4 = 440) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

export function freqToNoteInfo(freq, a4 = 440, transposeKey = "C") {
  if (!Number.isFinite(freq) || freq <= 0) return null;
  const shift = (TRANSPOSITIONS[transposeKey] || TRANSPOSITIONS.C).semitones;
  const exactMidi = freqToMidi(freq, a4) + shift;
  const nearestMidi = Math.round(exactMidi);
  const cents = (exactMidi - nearestMidi) * 100;
  const noteIdx = ((nearestMidi % 12) + 12) % 12;
  const octave = Math.floor(nearestMidi / 12) - 1;
  const noteName = NOTE_NAMES[noteIdx];
  return {
    freq,
    midi: nearestMidi,
    note: noteName,
    octave,
    label: `${noteName}${octave}`,
    cents: Math.round(cents * 10) / 10,
    targetFreq: midiToFreq(nearestMidi - shift, a4)
  };
}

/**
 * McLeod Pitch Method (NSDF + key maxima + parabolic interpolation).
 * Correctly detects fundamental pitch even with strong 2nd/3rd harmonics,
 * and handles low bass notes down to 28 Hz when buffer length >= 4096/8192.
 */
export function detectPitchMPM(buffer, sampleRate, {
  minFreq = 27.5,
  maxFreq = 1600,
  rmsThreshold = 0.008,
  clarityThreshold = 0.65,
  kFactor = 0.93
} = {}) {
  const n = buffer.length;
  if (n < 256) return null;

  // 1. Remove DC offset & compute RMS silence gate
  let mean = 0;
  for (let i = 0; i < n; i++) mean += buffer[i];
  mean /= n;

  let sumSq = 0;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = buffer[i] - mean;
    x[i] = v;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / n);
  if (rms < rmsThreshold) return null;

  // 2. Lag bounds from frequency limits
  const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxTau = Math.min(Math.floor(n * 0.72), Math.ceil(sampleRate / minFreq));
  if (maxTau <= minTau + 2) return null;

  // Prefix sums of squared signal for fast m(tau) computation:
  // m(tau) = sum_{j=0}^{n-1-tau} (x[j]^2 + x[j+tau]^2)
  const prefixSq = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefixSq[i + 1] = prefixSq[i] + x[i] * x[i];
  }

  // Compute NSDF for tau in [0..maxTau]
  const nsdf = new Float32Array(maxTau + 1);
  for (let tau = minTau - 1; tau <= maxTau; tau++) {
    let acf = 0;
    const limit = n - tau;
    for (let j = 0; j < limit; j++) {
      acf += x[j] * x[j + tau];
    }
    const m = prefixSq[limit] + (prefixSq[n] - prefixSq[tau]);
    nsdf[tau] = m > 0 ? (2 * acf) / m : 0;
  }

  // 3. Peak picking: find positive-slope zero crossings and record highest peak in each positive lobe
  const peaks = [];
  let inPositive = false;
  let bestTau = -1;
  let bestVal = -Infinity;

  for (let tau = minTau; tau < maxTau; tau++) {
    const v = nsdf[tau];
    if (v > 0 && !inPositive) {
      inPositive = true;
      bestTau = tau;
      bestVal = v;
    } else if (v <= 0 && inPositive) {
      inPositive = false;
      if (bestTau > minTau && bestTau < maxTau) {
        peaks.push({ tau: bestTau, val: bestVal });
      }
      bestTau = -1;
      bestVal = -Infinity;
    } else if (inPositive && v > bestVal) {
      bestVal = v;
      bestTau = tau;
    }
  }
  if (inPositive && bestTau > minTau && bestTau < maxTau) {
    peaks.push({ tau: bestTau, val: bestVal });
  }

  // Fallback if signal started already positive at minTau
  if (peaks.length === 0) {
    let fallbackTau = -1;
    let fallbackVal = -Infinity;
    for (let tau = minTau + 1; tau < maxTau - 1; tau++) {
      if (nsdf[tau] > nsdf[tau - 1] && nsdf[tau] >= nsdf[tau + 1] && nsdf[tau] > fallbackVal) {
        fallbackVal = nsdf[tau];
        fallbackTau = tau;
      }
    }
    if (fallbackTau !== -1) peaks.push({ tau: fallbackTau, val: fallbackVal });
  }

  if (peaks.length === 0) return null;

  // 4. Key maximum selection: pick the FIRST peak >= kFactor * globalMax
  let globalMax = -Infinity;
  for (const p of peaks) {
    if (p.val > globalMax) globalMax = p.val;
  }
  if (globalMax < clarityThreshold) return null;

  const threshold = kFactor * globalMax;
  let chosen = peaks[0];
  for (const p of peaks) {
    if (p.val >= threshold) {
      chosen = p;
      break;
    }
  }

  // 5. Parabolic interpolation around chosen.tau
  const t = chosen.tau;
  const y0 = nsdf[t - 1];
  const y1 = nsdf[t];
  const y2 = nsdf[t + 1];
  const denom = 2 * (2 * y1 - y0 - y2);
  const delta = Math.abs(denom) > 1e-12 ? (y2 - y0) / denom : 0;
  const refinedTau = t + Math.max(-0.5, Math.min(0.5, delta));

  if (refinedTau <= 0) return null;
  const freq = sampleRate / refinedTau;
  if (freq < minFreq || freq > maxFreq) return null;

  return { freq, clarity: chosen.val, rms };
}
