import {
  TEMPO_MARKINGS,
  tempoMarking,
  clampBpm,
  bpmToWeightPos,
  weightPosToBpm,
  METRES,
  getMetre,
  defaultBeatLevels,
  createEngineState,
  updateLiveBpm,
  getSpeedNextInfo,
  scheduleUntil,
  renderClickTrackWav
} from "./scheduler.js";
import { playMetronomeClick, ReferenceTonePlayer } from "./audio-synth.js";
import { detectPitchMPM, freqToNoteInfo, midiToFreq, TRANSPOSITIONS } from "./pitch-mcleod.js";
import {
  loadStore,
  saveStore,
  encodeShareHash,
  decodeShareFromLocation,
  validateImportedData
} from "./storage.js";

// Anonymous Vercel Web Analytics helper (never sends song titles)
function trackEvent(name) {
  try {
    if (typeof window.va === "function") window.va("event", { name });
  } catch {}
}

// Register service worker cleanly (keep playing if an update arrives)
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

// Mobile menu toggle
const menuBtn = document.getElementById("menu-btn");
const mobileNav = document.getElementById("mobile-nav");
if (menuBtn && mobileNav) {
  menuBtn.addEventListener("click", () => {
    const open = mobileNav.classList.toggle("open");
    menuBtn.setAttribute("aria-expanded", String(open));
  });
}

const pageType = document.body.dataset.page || "metronome";
const store = loadStore();

// =========================================================================
// METRONOME CONTROLLER (Home, Subdivision, Speed Trainer, Silent Bar,
// Polyrhythm, Tap Tempo, Tempo Markings, Click Track Maker)
// =========================================================================
if (document.getElementById("metronome-app")) {
  initMetronome();
}

function initMetronome() {
  const els = {
    tempoBtn: document.getElementById("tempo-btn"),
    tempoInput: document.getElementById("tempo-input"),
    tempoMarking: document.getElementById("tempo-marking"),
    decBtn: document.getElementById("bpm-dec"),
    incBtn: document.getElementById("bpm-inc"),
    tapBtn: document.getElementById("tap-btn"),
    tapPad: document.getElementById("tap-pad"),
    tapInfo: document.getElementById("tap-info"),
    playBtn: document.getElementById("play-btn"),
    playLabel: document.getElementById("play-label"),
    playStatus: document.getElementById("play-status"),
    rodSvg: document.getElementById("rod-svg"),
    rodSvg: document.getElementById("rod-svg"),
    rodArm: document.getElementById("rod-arm"),
    weightGroup: document.getElementById("weight-handle"),
    beatFloor: document.getElementById("beat-floor"),
    beatFloorBottom: document.getElementById("beat-floor-bottom"),
    metreSelect: document.getElementById("metre-select"),
    subSelect: document.getElementById("sub-select"),
    subVolRange: document.getElementById("sub-vol-range"),
    soundSelect: document.getElementById("sound-select"),
    volRange: document.getElementById("vol-range"),
    btOffsetRange: document.getElementById("bt-offset-range"),
    btOffsetVal: document.getElementById("bt-offset-val"),
    speedToggle: document.getElementById("speed-toggle"),
    speedPanel: document.getElementById("speed-panel"),
    speedStart: document.getElementById("speed-start"),
    speedEnd: document.getElementById("speed-end"),
    speedStep: document.getElementById("speed-step"),
    speedEvery: document.getElementById("speed-every"),
    speedNext: document.getElementById("speed-next"),
    dropToggle: document.getElementById("drop-toggle"),
    dropPanel: document.getElementById("drop-panel"),
    dropPlay: document.getElementById("drop-play"),
    dropMute: document.getElementById("drop-mute"),
    dropHide: document.getElementById("drop-hide"),
    polyTop: document.getElementById("poly-top"),
    polyBottom: document.getElementById("poly-bottom"),
    shareBtn: document.getElementById("share-btn"),
    shareNotice: document.getElementById("share-notice"),
    saveSongBtn: document.getElementById("save-song-btn"),
    songForm: document.getElementById("song-form"),
    songTitleInput: document.getElementById("song-title-input"),
    songsList: document.getElementById("songs-list"),
    pickupNotice: document.getElementById("pickup-notice"),
    exportSongsBtn: document.getElementById("export-songs-btn"),
    importSongsInput: document.getElementById("import-songs-input"),
    importStatus: document.getElementById("import-status"),
    nextSongBtn: document.getElementById("next-song-btn"),
    prevSongBtn: document.getElementById("prev-song-btn"),
    wavBars: document.getElementById("wav-bars"),
    wavCountIn: document.getElementById("wav-countin"),
    wavDownloadBtn: document.getElementById("wav-download-btn"),
    wavStatus: document.getElementById("wav-status"),
    restoreNotice: document.getElementById("restore-notice"),
    resetSettingsBtn: document.getElementById("reset-settings-btn"),
    installHint: document.getElementById("install-hint")
  };

  // Page preset defaults: homepage restores user's last saved settings; dedicated tool pages open with their named preset
  const isHome = pageType === "metronome";
  const preset = {
    bpm: isHome ? (store.last.bpm || Number(document.body.dataset.bpm) || 120) : (Number(document.body.dataset.bpm) || store.last.bpm || 120),
    metre: isHome ? (store.last.metre || document.body.dataset.metre || "4/4") : (document.body.dataset.metre || store.last.metre || "4/4"),
    subdivision: isHome ? (store.last.subdivision || document.body.dataset.subdivision || "none") : (document.body.dataset.subdivision || store.last.subdivision || "none"),
    sound: store.last.sound || "wood",
    volume: store.last.volume ?? 0.85,
    subVolume: store.last.subVolume ?? 0.65,
    btOffsetMs: store.last.btOffsetMs ?? 0,
    speedOn: pageType === "speed-trainer",
    speedStart: 72,
    speedEnd: 108,
    speedStep: 4,
    speedEveryBars: 4,
    dropOn: pageType === "silent-bar",
    dropPlayBars: 2,
    dropMuteBars: 2,
    dropHideBeats: false,
    polyOn: pageType === "polyrhythm",
    polyTop: 3,
    polyBottom: 2
  };

  // Check shared URL first (opens as copy, never overwrites saved songs or localStorage)
  let isSharedCopy = false;
  const shared = decodeShareFromLocation();
  if (shared) {
    if (shared.ok && shared.setup) {
      isSharedCopy = true;
      Object.assign(preset, {
        bpm: shared.setup.bpm,
        metre: shared.setup.metre || preset.metre,
        subdivision: shared.setup.subdivision || preset.subdivision,
        sound: shared.setup.sound || preset.sound,
        levels: shared.setup.levels,
        speedOn: Boolean(shared.setup.speedOn),
        speedStart: shared.setup.speedStart ?? preset.speedStart,
        speedEnd: shared.setup.speedEnd ?? preset.speedEnd,
        speedStep: shared.setup.speedStep ?? preset.speedStep,
        speedEveryBars: shared.setup.speedEveryBars ?? preset.speedEveryBars,
        dropOn: Boolean(shared.setup.dropOn),
        dropPlayBars: shared.setup.dropPlayBars ?? preset.dropPlayBars,
        dropMuteBars: shared.setup.dropMuteBars ?? preset.dropMuteBars,
        dropHideBeats: Boolean(shared.setup.dropHideBeats)
      });
      showStatus(els.shareNotice, shared.setup.note
        ? `Shared setup: "${shared.setup.note}" — opened as a copy; your saved songs are unchanged.`
        : "Shared setup opened as a copy — your saved songs are unchanged.", "is-ok");
    } else if (shared.error) {
      showStatus(els.shareNotice, shared.error, "is-warn");
    }
  } else if (store.last && store.last.bpm && store.last.bpm !== 120 && pageType === "metronome" && els.restoreNotice) {
    els.restoreNotice.hidden = false;
  }

  let cfg = {
    ...preset,
    levels: preset.levels || defaultBeatLevels(preset.metre)
  };

  // Audio + Worker runtime
  let audioCtx = null;
  let worker = null;
  let engineState = null;
  let isPlaying = false;
  let rafId = null;
  let wakeLock = null;
  let visualQueue = [];
  let practiceStartMs = 0;
  let activeSongIndex = -1;
  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function persistLast() {
    if (isSharedCopy) return;
    store.last = {
      ...store.last,
      bpm: cfg.bpm,
      metre: cfg.metre,
      subdivision: cfg.subdivision,
      sound: cfg.sound,
      volume: cfg.volume,
      subVolume: cfg.subVolume,
      btOffsetMs: cfg.btOffsetMs
    };
    saveStore(store);
  }

  function showStatus(el, msg, cls = "is-ok") {
    if (!el) return;
    el.textContent = msg;
    el.className = "inline-status " + cls;
    el.hidden = false;
  }

  // Update UI for BPM & sliding weight position
  function syncBpmUI() {
    const b = clampBpm(cfg.bpm);
    cfg.bpm = b;
    if (els.tempoBtn) els.tempoBtn.textContent = String(b);
    if (els.tempoMarking) els.tempoMarking.textContent = tempoMarking(b);
    if (els.weightGroup) {
      // Track spans y=54 (20 BPM, top) to y=268 (300 BPM, bottom)
      const pos = bpmToWeightPos(b); // 1 at 20 BPM, 0 at 300 BPM
      const y = 268 - pos * (268 - 54);
      els.weightGroup.setAttribute("transform", `translate(200, ${y.toFixed(1)})`);
      els.weightGroup.setAttribute("aria-valuenow", String(b));
      els.weightGroup.setAttribute("aria-valuetext", `${b} beats per minute, ${tempoMarking(b)}`);
    }
    if (els.tapInfo && pageType === "tap-tempo") {
      const ms = (60000 / b).toFixed(1);
      const barMs = ((60000 / b) * getMetre(cfg.metre).beats).toFixed(0);
      els.tapInfo.textContent = `${b} BPM (${tempoMarking(b)}) — ${ms} ms per beat, ${barMs} ms per ${cfg.metre} bar`;
    }
  }

  function setBpm(newBpm, { live = true } = {}) {
    const clamped = clampBpm(newBpm);
    cfg.bpm = clamped;
    syncBpmUI();
    if (isPlaying && engineState && audioCtx && live) {
      updateLiveBpm(engineState, clamped, audioCtx.currentTime);
    }
    persistLast();
  }

  // Render Beat Floor
  function renderBeats() {
    if (!els.beatFloor) return;
    if (cfg.polyOn) {
      els.beatFloor.innerHTML = "";
      els.beatFloor.dataset.many = String(cfg.polyTop > 6);
      for (let i = 0; i < cfg.polyTop; i++) {
        const cell = document.createElement("div");
        cell.className = "beat-cell";
        cell.dataset.level = i === 0 ? "loud" : "normal";
        cell.dataset.polyTop = String(i);
        cell.innerHTML = `<span class="beat-num">${i + 1}</span><span class="beat-word">Top ${cfg.polyTop}</span>`;
        els.beatFloor.appendChild(cell);
      }
      if (els.beatFloorBottom) {
        els.beatFloorBottom.hidden = false;
        els.beatFloorBottom.innerHTML = "";
        els.beatFloorBottom.dataset.many = String(cfg.polyBottom > 6);
        for (let j = 0; j < cfg.polyBottom; j++) {
          const cell = document.createElement("div");
          cell.className = "beat-cell";
          cell.dataset.level = j === 0 ? "loud" : "quiet";
          cell.dataset.polyBottom = String(j);
          cell.innerHTML = `<span class="beat-num">${j + 1}</span><span class="beat-word">Bottom ${cfg.polyBottom}</span>`;
          els.beatFloorBottom.appendChild(cell);
        }
      }
      return;
    }

    const metre = getMetre(cfg.metre);
    if (!Array.isArray(cfg.levels) || cfg.levels.length !== metre.beats) {
      cfg.levels = defaultBeatLevels(cfg.metre);
    }
    els.beatFloor.innerHTML = "";
    els.beatFloor.dataset.many = String(metre.beats > 6);
    const cycle = ["loud", "normal", "quiet", "silent"];

    cfg.levels.forEach((lvl, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "beat-cell";
      btn.dataset.beat = String(idx);
      btn.dataset.level = lvl;
      btn.setAttribute("aria-label", `Beat ${idx + 1}, ${lvl}. Press to change accent.`);
      btn.innerHTML = `<span class="beat-num">${idx + 1}</span><span class="beat-word">${lvl}</span>`;
      btn.addEventListener("click", () => {
        const next = cycle[(cycle.indexOf(cfg.levels[idx]) + 1) % cycle.length];
        cfg.levels[idx] = next;
        if (engineState) engineState.levels[idx] = next;
        btn.dataset.level = next;
        btn.querySelector(".beat-word").textContent = next;
        btn.setAttribute("aria-label", `Beat ${idx + 1}, ${next}. Press to change accent.`);
        persistLast();
      });
      els.beatFloor.appendChild(btn);
    });
  }

  // Audio playback scheduler
  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
      audioCtx.onstatechange = () => {
        if (audioCtx.state === "interrupted" && isPlaying) {
          stopMetronome("Paused — audio interrupted");
        }
      };
    }
    if ("audioSession" in navigator) {
      try { navigator.audioSession.type = "playback"; } catch {}
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function scheduleTick() {
    if (!isPlaying || !audioCtx || !engineState) return;
    const lookahead = document.hidden ? 1.5 : 0.12;
    const windowEnd = audioCtx.currentTime + lookahead;
    const events = scheduleUntil(engineState, windowEnd);

    for (const ev of events) {
      if (!ev.mutedBar && ev.level !== "silent") {
        playMetronomeClick(audioCtx, audioCtx.destination, ev.time, {
          sound: cfg.sound,
          level: ev.level,
          volume: cfg.volume,
          subVolume: cfg.subVolume,
          row: ev.row
        });
      }
      if (ev.subIndex === 0) {
        visualQueue.push(ev);
      }
    }

    // Update speed trainer status display if active
    if (cfg.speedOn && els.speedNext) {
      const info = getSpeedNextInfo(engineState);
      if (info) els.speedNext.textContent = info.text;
      if (engineState.activeBpm !== cfg.bpm) {
        cfg.bpm = engineState.activeBpm;
        syncBpmUI();
      }
    }
  }

  function renderFrame() {
    if (!isPlaying || !audioCtx) return;
    const latency = (audioCtx.outputLatency || audioCtx.baseLatency || 0) + (cfg.btOffsetMs / 1000);
    const now = audioCtx.currentTime - latency;

    // Drain past beat events up to current audio time
    let latestMain = null;
    let latestTop = null;
    let latestBottom = null;

    while (visualQueue.length > 0 && visualQueue[0].time <= now) {
      const ev = visualQueue.shift();
      if (ev.row === "top") latestTop = ev;
      else if (ev.row === "bottom") latestBottom = ev;
      else latestMain = ev;
    }

    if (latestMain && els.beatFloor) {
      const cells = els.beatFloor.querySelectorAll(".beat-cell");
      cells.forEach((c, idx) => {
        c.classList.toggle("is-active", !latestMain.hideBeat && idx === latestMain.beat);
      });
    }
    if (latestTop && els.beatFloor) {
      const cells = els.beatFloor.querySelectorAll(".beat-cell");
      cells.forEach((c, idx) => c.classList.toggle("is-active", idx === latestTop.beat));
    }
    if (latestBottom && els.beatFloorBottom) {
      const cells = els.beatFloorBottom.querySelectorAll(".beat-cell");
      cells.forEach((c, idx) => c.classList.toggle("is-active", idx === latestBottom.beat));
    }

    // Pendulum rod angle derived purely from audio clock (reaches one side on each beat)
    if (els.rodArm && !reducedMotion && engineState) {
      const beatDur = 60 / engineState.activeBpm;
      const elapsedBeats = Math.max(0, (now - engineState.anchorTime) / beatDur + engineState.anchorBeatIndex);
      const angle = Math.cos(Math.PI * elapsedBeats) * 26;
      els.rodArm.setAttribute("transform", `rotate(${angle.toFixed(2)} 200 320)`);
    }

    rafId = requestAnimationFrame(renderFrame);
  }

  async function requestWakeLock() {
    if ("wakeLock" in navigator) {
      try { wakeLock = await navigator.wakeLock.request("screen"); } catch {}
    }
  }

  function releaseWakeLock() {
    if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
  }

  function startMetronome() {
    const ctx = ensureAudio();
    const startAt = ctx.currentTime + 0.04;
    if (cfg.speedOn) {
      cfg.bpm = clampBpm(cfg.speedStart);
      syncBpmUI();
    }
    engineState = createEngineState(cfg, startAt);
    visualQueue = [];
    isPlaying = true;
    practiceStartMs = Date.now();
    document.body.classList.add("is-playing");

    if (els.playBtn) els.playBtn.setAttribute("aria-pressed", "true");
    if (els.playLabel) els.playLabel.textContent = "Stop";
    if (els.playStatus) {
      els.playStatus.textContent = cfg.speedOn ? "Speed trainer running" : "Playing";
      els.playStatus.hidden = false;
    }

    if (!worker) {
      try {
        worker = new Worker("/js/timer-worker.js");
        worker.onmessage = () => scheduleTick();
      } catch {
        worker = null;
      }
    }
    if (worker) {
      worker.postMessage({ cmd: "start", interval: 25 });
    } else {
      // Fallback if Worker blocked
      worker = { _iv: setInterval(scheduleTick, 25), postMessage() {}, stopFallback() { clearInterval(this._iv); } };
    }
    scheduleTick();
    rafId = requestAnimationFrame(renderFrame);
    requestWakeLock();
    trackEvent(cfg.speedOn ? "speed_trainer" : "play");
  }

  function stopMetronome(statusMsg = "") {
    if (!isPlaying) return;
    isPlaying = false;
    document.body.classList.remove("is-playing");

    if (worker) {
      if (worker.stopFallback) { worker.stopFallback(); worker = null; }
      else worker.postMessage({ cmd: "stop" });
    }
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    releaseWakeLock();

    // Record practice minutes on this device (no streaks/guilt)
    const elapsedSec = Math.round((Date.now() - practiceStartMs) / 1000);
    if (elapsedSec >= 10) {
      store.totalPracticeSeconds = (store.totalPracticeSeconds || 0) + elapsedSec;
      if (activeSongIndex >= 0 && store.songs[activeSongIndex]) {
        const s = store.songs[activeSongIndex];
        s.minutes = (s.minutes || 0) + Math.max(1, Math.round(elapsedSec / 60));
        s.lastBpm = cfg.bpm;
        if (cfg.bpm > (s.topBpm || 0)) s.topBpm = cfg.bpm;
      }
      saveStore(store);
      renderSongs();
      if (store.totalPracticeSeconds >= 300 && els.installHint) {
        els.installHint.hidden = false;
      }
    }

    if (els.playBtn) els.playBtn.setAttribute("aria-pressed", "false");
    if (els.playLabel) els.playLabel.textContent = "Play";
    if (els.playStatus) {
      if (statusMsg) {
        els.playStatus.textContent = statusMsg;
        els.playStatus.hidden = false;
      } else {
        els.playStatus.hidden = true;
      }
    }
    if (els.rodArm) els.rodArm.setAttribute("transform", "rotate(0 200 320)");
    document.querySelectorAll(".beat-cell.is-active").forEach(c => c.classList.remove("is-active"));
  }

  document.addEventListener("visibilitychange", () => {
    if (isPlaying) scheduleTick();
  });

  // Tap Tempo: median of last 8 gaps, resets after 3 seconds
  let tapTimes = [];
  function handleTap() {
    const now = performance.now();
    if (tapTimes.length > 0 && now - tapTimes[tapTimes.length - 1] > 3000) {
      tapTimes = [];
    }
    tapTimes.push(now);
    if (tapTimes.length > 9) tapTimes.shift();
    if (tapTimes.length >= 2) {
      const gaps = [];
      for (let i = 1; i < tapTimes.length; i++) gaps.push(tapTimes[i] - tapTimes[i - 1]);
      gaps.sort((a, b) => a - b);
      const mid = Math.floor(gaps.length / 2);
      const medianGap = gaps.length % 2 === 1 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
      if (medianGap > 0) {
        setBpm(Math.round(60000 / medianGap));
      }
    }
  }

  // Sliding Weight pointer drag & keyboard slider
  if (els.weightGroup && els.rodSvg) {
    let dragging = false;
    function pointerToBpm(clientY) {
      const rect = els.rodSvg.getBoundingClientRect();
      const svgY = ((clientY - rect.top) / rect.height) * 360;
      const clampedY = Math.max(54, Math.min(268, svgY));
      const pos = (268 - clampedY) / (268 - 54);
      return weightPosToBpm(pos);
    }

    // Pointer down anywhere on the metronome rod (weight, rod, or track) grabs the weight and slides it.
    const dragSurface = els.rodSvg;
    dragSurface.classList.add("rod-draggable");
    dragSurface.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      dragging = true;
      try { dragSurface.setPointerCapture(e.pointerId); } catch {}
      setBpm(pointerToBpm(e.clientY));
      e.preventDefault();
    });
    dragSurface.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      setBpm(pointerToBpm(e.clientY));
    });
    const endDrag = () => { dragging = false; };
    dragSurface.addEventListener("pointerup", endDrag);
    dragSurface.addEventListener("pointercancel", endDrag);
    dragSurface.addEventListener("lostpointercapture", endDrag);

    // Up Arrow always raises BPM even though weight moves down
    els.weightGroup.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 5 : 1;
      if (e.key === "ArrowUp" || e.key === "ArrowRight") { e.preventDefault(); setBpm(cfg.bpm + step); }
      else if (e.key === "ArrowDown" || e.key === "ArrowLeft") { e.preventDefault(); setBpm(cfg.bpm - step); }
      else if (e.key === "Home") { e.preventDefault(); setBpm(20); }
      else if (e.key === "End") { e.preventDefault(); setBpm(300); }
    });
  }

  // Tap Tempo number to edit directly
  if (els.tempoBtn && els.tempoInput) {
    els.tempoBtn.addEventListener("click", () => {
      els.tempoBtn.hidden = true;
      els.tempoInput.hidden = false;
      els.tempoInput.value = String(cfg.bpm);
      els.tempoInput.focus();
      els.tempoInput.select();
    });
    const commitInput = () => {
      const val = Number(els.tempoInput.value);
      if (Number.isFinite(val)) setBpm(val);
      els.tempoInput.hidden = true;
      els.tempoBtn.hidden = false;
    };
    els.tempoInput.addEventListener("blur", commitInput);
    els.tempoInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); commitInput(); }
      if (e.key === "Escape") { els.tempoInput.hidden = true; els.tempoBtn.hidden = false; }
    });
  }

  // Buttons & Keyboard shortcuts
  if (els.decBtn) els.decBtn.addEventListener("click", () => setBpm(cfg.bpm - 1));
  if (els.incBtn) els.incBtn.addEventListener("click", () => setBpm(cfg.bpm + 1));
  if (els.tapBtn) els.tapBtn.addEventListener("click", handleTap);
  if (els.tapPad) els.tapPad.addEventListener("click", handleTap);
  if (els.playBtn) els.playBtn.addEventListener("click", () => (isPlaying ? stopMetronome() : startMetronome()));

  document.addEventListener("keydown", (e) => {
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.code === "Space") {
      e.preventDefault();
      isPlaying ? stopMetronome() : startMetronome();
    } else if (e.key === "t" || e.key === "T") {
      e.preventDefault();
      handleTap();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setBpm(cfg.bpm + (e.shiftKey ? 5 : 1));
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setBpm(cfg.bpm - (e.shiftKey ? 5 : 1));
    } else if (e.key === "PageDown" && store.songs.length > 0) {
      e.preventDefault();
      loadSongByIndex((activeSongIndex + 1) % store.songs.length);
    } else if (e.key === "PageUp" && store.songs.length > 0) {
      e.preventDefault();
      loadSongByIndex((activeSongIndex - 1 + store.songs.length) % store.songs.length);
    }
  });

  // Two-way sync between accessible <select> and machined segmented keys
  function syncSegGroup(selectEl) {
    if (!selectEl || !selectEl.id) return;
    const group = document.querySelector(`.seg-group[data-for="${selectEl.id}"]`);
    if (!group) return;
    group.querySelectorAll(".seg-key").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.value === selectEl.value));
    });
  }

  document.querySelectorAll(".seg-group[data-for]").forEach((group) => {
    const sel = document.getElementById(group.dataset.for);
    if (!sel) return;
    group.querySelectorAll(".seg-key").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (sel.value !== btn.dataset.value) {
          sel.value = btn.dataset.value;
          sel.dispatchEvent(new Event("change", { bubbles: true }));
        }
        syncSegGroup(sel);
      });
    });
    sel.addEventListener("change", () => syncSegGroup(sel));
  });

  // Settings bindings
  if (els.metreSelect) {
    els.metreSelect.value = cfg.metre;
    els.metreSelect.addEventListener("change", () => {
      cfg.metre = els.metreSelect.value;
      cfg.levels = defaultBeatLevels(cfg.metre);
      const m = getMetre(cfg.metre);
      if (m.compound && cfg.subdivision === "none") {
        cfg.subdivision = "triplet";
        if (els.subSelect) { els.subSelect.value = "triplet"; syncSegGroup(els.subSelect); }
      }
      renderBeats();
      if (isPlaying && engineState) {
        engineState.metreKey = cfg.metre;
        engineState.beatsPerBar = m.beats;
        engineState.levels = [...cfg.levels];
        engineState.subdivision = cfg.subdivision;
      }
      persistLast();
    });
  }

  if (els.subSelect) {
    els.subSelect.value = cfg.subdivision;
    syncSegGroup(els.subSelect);
    els.subSelect.addEventListener("change", () => {
      cfg.subdivision = els.subSelect.value;
      if (engineState) engineState.subdivision = cfg.subdivision;
      persistLast();
    });
  }

  if (els.subVolRange) {
    els.subVolRange.value = String(Math.round(cfg.subVolume * 100));
    els.subVolRange.addEventListener("input", () => {
      cfg.subVolume = Number(els.subVolRange.value) / 100;
      persistLast();
    });
  }

  if (els.soundSelect) {
    els.soundSelect.value = cfg.sound;
    syncSegGroup(els.soundSelect);
    els.soundSelect.addEventListener("change", () => {
      cfg.sound = els.soundSelect.value;
      persistLast();
    });
  }

  if (els.volRange) {
    els.volRange.value = String(Math.round(cfg.volume * 100));
    els.volRange.addEventListener("input", () => {
      cfg.volume = Number(els.volRange.value) / 100;
      persistLast();
    });
  }

  if (els.btOffsetRange) {
    els.btOffsetRange.value = String(cfg.btOffsetMs);
    if (els.btOffsetVal) els.btOffsetVal.textContent = `${cfg.btOffsetMs} ms`;
    els.btOffsetRange.addEventListener("input", () => {
      cfg.btOffsetMs = Number(els.btOffsetRange.value);
      if (els.btOffsetVal) els.btOffsetVal.textContent = `${cfg.btOffsetMs} ms`;
      persistLast();
    });
  }

  // Speed trainer panel
  function syncSpeedPanel() {
    if (els.speedToggle) els.speedToggle.setAttribute("aria-expanded", String(cfg.speedOn));
    if (els.speedPanel) els.speedPanel.hidden = !cfg.speedOn;
    if (els.speedNext && cfg.speedOn) {
      const next = Math.min(cfg.speedEnd, cfg.speedStart + cfg.speedStep);
      els.speedNext.textContent = `Next: ${next} in ${cfg.speedEveryBars} bars`;
    }
  }
  if (els.speedToggle) {
    els.speedToggle.addEventListener("click", () => {
      cfg.speedOn = !cfg.speedOn;
      syncSpeedPanel();
      if (isPlaying) { stopMetronome(); startMetronome(); }
    });
  }
  if (els.speedStart) {
    els.speedStart.value = String(cfg.speedStart);
    els.speedStart.addEventListener("change", () => { cfg.speedStart = clampBpm(els.speedStart.value); syncSpeedPanel(); });
  }
  if (els.speedEnd) {
    els.speedEnd.value = String(cfg.speedEnd);
    els.speedEnd.addEventListener("change", () => { cfg.speedEnd = clampBpm(els.speedEnd.value); syncSpeedPanel(); });
  }
  if (els.speedStep) {
    els.speedStep.value = String(cfg.speedStep);
    els.speedStep.addEventListener("change", () => { cfg.speedStep = Math.max(1, Math.min(20, Number(els.speedStep.value) || 4)); syncSpeedPanel(); });
  }
  if (els.speedEvery) {
    els.speedEvery.value = String(cfg.speedEveryBars);
    els.speedEvery.addEventListener("change", () => { cfg.speedEveryBars = Math.max(1, Math.min(32, Number(els.speedEvery.value) || 4)); syncSpeedPanel(); });
  }

  // Drop bars panel
  function syncDropPanel() {
    if (els.dropToggle) els.dropToggle.setAttribute("aria-expanded", String(cfg.dropOn));
    if (els.dropPanel) els.dropPanel.hidden = !cfg.dropOn;
  }
  if (els.dropToggle) {
    els.dropToggle.addEventListener("click", () => {
      cfg.dropOn = !cfg.dropOn;
      syncDropPanel();
      if (engineState) engineState.dropOn = cfg.dropOn;
    });
  }
  if (els.dropPlay) {
    els.dropPlay.value = String(cfg.dropPlayBars);
    els.dropPlay.addEventListener("change", () => {
      cfg.dropPlayBars = Math.max(1, Math.min(16, Number(els.dropPlay.value) || 2));
      if (engineState) engineState.dropPlayBars = cfg.dropPlayBars;
    });
  }
  if (els.dropMute) {
    els.dropMute.value = String(cfg.dropMuteBars);
    els.dropMute.addEventListener("change", () => {
      cfg.dropMuteBars = Math.max(1, Math.min(16, Number(els.dropMute.value) || 2));
      if (engineState) engineState.dropMuteBars = cfg.dropMuteBars;
    });
  }
  if (els.dropHide) {
    els.dropHide.checked = cfg.dropHideBeats;
    els.dropHide.addEventListener("change", () => {
      cfg.dropHideBeats = els.dropHide.checked;
      if (engineState) engineState.dropHideBeats = cfg.dropHideBeats;
    });
  }

  // Polyrhythm selectors
  if (els.polyTop && els.polyBottom) {
    els.polyTop.value = String(cfg.polyTop);
    els.polyBottom.value = String(cfg.polyBottom);
    const updatePoly = () => {
      cfg.polyTop = Math.max(2, Math.min(9, Number(els.polyTop.value) || 3));
      cfg.polyBottom = Math.max(2, Math.min(9, Number(els.polyBottom.value) || 2));
      renderBeats();
      if (isPlaying) { stopMetronome(); startMetronome(); }
    };
    els.polyTop.addEventListener("change", updatePoly);
    els.polyBottom.addEventListener("change", updatePoly);
  }

  // Share link
  if (els.shareBtn) {
    els.shareBtn.addEventListener("click", async () => {
      const hash = encodeShareHash(cfg);
      const url = `${window.location.origin}${window.location.pathname}${hash}`;
      try {
        await navigator.clipboard.writeText(url);
        showStatus(els.shareNotice, "Link copied. Anyone who opens it gets this exact tempo and pattern as a copy.", "is-ok");
      } catch {
        window.location.hash = hash;
        showStatus(els.shareNotice, `Copy this URL from your address bar: ${url}`, "is-ok");
      }
    });
  }

  // Reset restored settings
  if (els.resetSettingsBtn) {
    els.resetSettingsBtn.addEventListener("click", () => {
      isSharedCopy = false;
      cfg.bpm = 120;
      cfg.metre = "4/4";
      cfg.subdivision = "none";
      cfg.levels = defaultBeatLevels("4/4");
      if (els.metreSelect) els.metreSelect.value = "4/4";
      if (els.subSelect) els.subSelect.value = "none";
      syncBpmUI();
      renderBeats();
      persistLast();
      if (els.restoreNotice) els.restoreNotice.hidden = true;
    });
  }

  // My Songs & Set List
  function loadSongByIndex(idx) {
    const song = store.songs[idx];
    if (!song) return;
    activeSongIndex = idx;
    isSharedCopy = false;
    cfg.metre = song.metre || "4/4";
    cfg.subdivision = song.subdivision || "none";
    cfg.levels = Array.isArray(song.levels) ? [...song.levels] : defaultBeatLevels(cfg.metre);
    if (els.metreSelect) els.metreSelect.value = cfg.metre;
    if (els.subSelect) { els.subSelect.value = cfg.subdivision; syncSegGroup(els.subSelect); }
    setBpm(song.bpm);
    renderBeats();
    renderSongs();

    // Pick up where you stopped prompt
    if (els.pickupNotice && song.lastBpm && song.lastBpm >= 40) {
      const warmBpm = Math.max(20, song.lastBpm - 4);
      els.pickupNotice.innerHTML = `<span><strong>${escapeHtml(song.title)}</strong>: ${song.lastBpm} BPM last time — start at ${warmBpm} BPM?</span> <button type="button" class="btn btn-white" id="pickup-yes">Start at ${warmBpm}</button>`;
      els.pickupNotice.className = "inline-status is-ok";
      els.pickupNotice.hidden = false;
      const yesBtn = document.getElementById("pickup-yes");
      if (yesBtn) yesBtn.addEventListener("click", () => { setBpm(warmBpm); els.pickupNotice.hidden = true; });
    }
  }

  function renderSongs() {
    if (!els.songsList) return;
    els.songsList.innerHTML = "";
    if (store.songs.length === 0) {
      els.songsList.innerHTML = `<div class="well songs-empty"><p>Save a song to build a set list.</p></div>`;
      return;
    }
    store.songs.forEach((song, idx) => {
      const card = document.createElement("div");
      card.className = "song-row" + (idx === activeSongIndex ? " is-current" : "");
      card.innerHTML = `
        <div class="song-head">
          <h3 class="song-title">${escapeHtml(song.title)}</h3>
          <strong class="song-bpm">${song.bpm} <span>BPM</span></strong>
        </div>
        <p class="song-meta">${escapeHtml(song.metre || "4/4")} · ${escapeHtml(song.subdivision || "none")} · ${song.minutes || 0} min · top ${song.topBpm || song.bpm} BPM</p>
        <div class="song-actions">
          <button type="button" class="btn btn-ink" data-open="${idx}">Open</button>
          <button type="button" class="btn" data-up="${idx}" aria-label="Move ${escapeHtml(song.title)} up">Up</button>
          <button type="button" class="btn" data-del="${idx}" aria-label="Delete ${escapeHtml(song.title)}">Delete</button>
        </div>
      `;
      card.querySelector("[data-open]").addEventListener("click", () => loadSongByIndex(idx));
      card.querySelector("[data-up]").addEventListener("click", () => {
        if (idx === 0) return;
        const tmp = store.songs[idx - 1];
        store.songs[idx - 1] = store.songs[idx];
        store.songs[idx] = tmp;
        saveStore(store);
        renderSongs();
      });
      card.querySelector("[data-del]").addEventListener("click", () => {
        store.songs.splice(idx, 1);
        if (activeSongIndex === idx) activeSongIndex = -1;
        saveStore(store);
        renderSongs();
      });
      els.songsList.appendChild(card);
    });
  }

  if (els.saveSongBtn && els.songForm && els.songTitleInput) {
    els.saveSongBtn.addEventListener("click", () => {
      els.songForm.hidden = !els.songForm.hidden;
      if (!els.songForm.hidden) els.songTitleInput.focus();
    });
    els.songForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const title = els.songTitleInput.value.trim();
      if (!title) return;
      store.songs.unshift({
        id: "song-" + Date.now(),
        title: title.slice(0, 80),
        bpm: cfg.bpm,
        lastBpm: cfg.bpm,
        topBpm: cfg.bpm,
        metre: cfg.metre,
        subdivision: cfg.subdivision,
        levels: [...cfg.levels],
        minutes: 0
      });
      activeSongIndex = 0;
      saveStore(store);
      els.songTitleInput.value = "";
      els.songForm.hidden = true;
      renderSongs();
      trackEvent("song_saved");
    });
  }

  if (els.nextSongBtn) {
    els.nextSongBtn.addEventListener("click", () => {
      if (store.songs.length > 0) loadSongByIndex((activeSongIndex + 1) % store.songs.length);
    });
  }
  if (els.prevSongBtn) {
    els.prevSongBtn.addEventListener("click", () => {
      if (store.songs.length > 0) loadSongByIndex((activeSongIndex - 1 + store.songs.length) % store.songs.length);
    });
  }

  // Export & Import JSON file
  if (els.exportSongsBtn) {
    els.exportSongsBtn.addEventListener("click", () => {
      const blob = new Blob([JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), songs: store.songs }, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "tockstead-songs.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  }

  if (els.importSongsInput) {
    els.importSongsInput.addEventListener("change", async () => {
      const file = els.importSongsInput.files && els.importSongsInput.files[0];
      if (!file) return;
      const text = await file.text();
      const res = validateImportedData(text);
      if (!res.ok) {
        showStatus(els.importStatus, res.error, "is-err");
      } else {
        // Merge imported songs without overwriting existing saved titles
        const existingIds = new Set(store.songs.map(s => s.id));
        let added = 0;
        for (const s of res.songs) {
          if (!existingIds.has(s.id)) {
            store.songs.push(s);
            added++;
          }
        }
        saveStore(store);
        renderSongs();
        showStatus(els.importStatus, `Imported ${added} song${added === 1 ? "" : "s"} into My songs.`, "is-ok");
      }
      els.importSongsInput.value = "";
    });
  }

  // Click Track WAV Download
  if (els.wavDownloadBtn) {
    els.wavDownloadBtn.addEventListener("click", () => {
      const bars = Math.max(1, Math.min(256, Number(els.wavBars && els.wavBars.value) || 8));
      const rawCountIn = els.wavCountIn ? els.wavCountIn.value.trim() : "";
      const nCountIn = rawCountIn === "" ? 1 : Number(rawCountIn);
      const countInBars = Math.max(0, Math.min(4, Number.isFinite(nCountIn) ? nCountIn : 1));
      const wav = renderClickTrackWav({
        bpm: cfg.bpm,
        metre: cfg.metre,
        bars,
        countInBars,
        subdivision: cfg.subdivision,
        sound: cfg.sound
      });
      const blob = new Blob([wav.buffer], { type: "audio/wav" });
      const filename = `tockstead-${cfg.bpm}bpm-${cfg.metre.replace("/", "-")}-${bars}bars.wav`;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      showStatus(
        els.wavStatus,
        `Downloaded ${filename} (${wav.totalSeconds.toFixed(2)} s including 0.15 s tail, 44.1 kHz 16-bit PCM WAV).`,
        "is-ok"
      );
      trackEvent("wav_downloaded");
    });
  }

  // Tempo markings table live play buttons
  document.querySelectorAll("[data-play-tempo]").forEach(btn => {
    btn.addEventListener("click", () => {
      const b = Number(btn.dataset.playTempo);
      if (Number.isFinite(b)) {
        setBpm(b);
        if (!isPlaying) startMetronome();
      }
    });
  });

  // Initial render
  syncBpmUI();
  renderBeats();
  syncSpeedPanel();
  syncDropPanel();
  renderSongs();
}

// =========================================================================
// TUNER CONTROLLER (Guitar, Ukulele, Violin, Bass, Chromatic)
// =========================================================================
if (document.getElementById("tuner-app")) {
  initTuner();
}

function initTuner() {
  const instrument = document.body.dataset.instrument || "guitar";
  const isBass = instrument === "bass";
  const isViolin = instrument === "violin";

  const els = {
    startBtn: document.getElementById("tuner-start-btn"),
    noteDisplay: document.getElementById("tuner-note"),
    hzDisplay: document.getElementById("tuner-hz"),
    centsBox: document.getElementById("tuner-cents-box"),
    micStatus: document.getElementById("tuner-mic-status"),
    rodArm: document.getElementById("rod-arm"),
    a4Input: document.getElementById("tuner-a4"),
    tuningSelect: document.getElementById("tuning-select"),
    transposeSelect: document.getElementById("transpose-select"),
    stringsWrap: document.getElementById("strings-wrap"),
    stopToneBtn: document.getElementById("stop-tone-btn"),
    droneFifthCheck: document.getElementById("drone-fifth")
  };

  const TUNINGS = {
    guitar: {
      standard: { label: "Standard (EADGBE)", notes: [40, 45, 50, 55, 59, 64] },
      dropd: { label: "Drop D (DADGBE)", notes: [38, 45, 50, 55, 59, 64] },
      eb: { label: "Half-step down (Eb Ab Db Gb Bb Eb)", notes: [39, 44, 49, 54, 58, 63] }
    },
    ukulele: {
      highg: { label: "Standard High G (G4 C4 E4 A4)", notes: [67, 60, 64, 69] },
      lowg: { label: "Low G (G3 C4 E4 A4)", notes: [55, 60, 64, 69] },
      baritone: { label: "Baritone (D3 G3 B3 E4)", notes: [50, 55, 59, 64] }
    },
    violin: {
      standard: { label: "Standard fifths (G3 D4 A4 E5)", notes: [55, 62, 69, 76] }
    },
    bass: {
      four: { label: "4-string (E1 A1 D2 G2)", notes: [28, 33, 38, 43] },
      five: { label: "5-string (B0 E1 A1 D2 G2)", notes: [23, 28, 33, 38, 43] }
    },
    chromatic: {
      octave4: { label: "Chromatic reference (C4–B4)", notes: [60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71] }
    }
  };

  let a4 = Math.max(415, Math.min(466, Number(store.last.a4) || 440));
  let transposeKey = "C";
  let tuningKey = Object.keys(TUNINGS[instrument] || TUNINGS.guitar)[0];

  const tonePlayer = new ReferenceTonePlayer();
  let micStream = null;
  let audioCtx = null;
  let analyser = null;
  let micBuf = null;
  let rafId = null;
  let listening = false;
  const recentFreqs = [];
  let smoothedCents = 0;

  if (els.a4Input) {
    els.a4Input.value = String(a4);
    els.a4Input.addEventListener("change", () => {
      a4 = Math.max(415, Math.min(466, Number(els.a4Input.value) || 440));
      els.a4Input.value = String(a4);
      store.last.a4 = a4;
      saveStore(store);
      renderStrings();
    });
  }

  // Quick A4 preset buttons (e.g. violin 440 / 442 / 443)
  document.querySelectorAll("[data-set-a4]").forEach(btn => {
    btn.addEventListener("click", () => {
      a4 = Number(btn.dataset.setA4) || 440;
      if (els.a4Input) els.a4Input.value = String(a4);
      store.last.a4 = a4;
      saveStore(store);
      renderStrings();
    });
  });

  if (els.transposeSelect) {
    els.transposeSelect.addEventListener("change", () => {
      transposeKey = els.transposeSelect.value || "C";
    });
  }

  if (els.tuningSelect && TUNINGS[instrument]) {
    els.tuningSelect.innerHTML = "";
    Object.entries(TUNINGS[instrument]).forEach(([k, v]) => {
      const opt = document.createElement("option");
      opt.value = k;
      opt.textContent = v.label;
      els.tuningSelect.appendChild(opt);
    });
    els.tuningSelect.addEventListener("change", () => {
      tuningKey = els.tuningSelect.value;
      renderStrings();
      if (!referenceShowing && !listening) resetIdleReadout();
    });
  }

  function renderStrings() {
    if (!els.stringsWrap) return;
    const def = (TUNINGS[instrument] && TUNINGS[instrument][tuningKey]) || TUNINGS.guitar.standard;
    els.stringsWrap.innerHTML = "";
    def.notes.forEach(midi => {
      const freq = midiToFreq(midi, a4);
      const info = freqToNoteInfo(freq, a4, "C");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "string-btn";
      btn.innerHTML = `<strong>${info.label}</strong><span>${freq.toFixed(1)} Hz</span>`;
      btn.addEventListener("click", () => {
        els.stringsWrap.querySelectorAll(".string-btn").forEach(b => b.classList.remove("is-playing"));
        btn.classList.add("is-playing");
        const sustain = instrument === "chromatic";
        const fifth = Boolean(els.droneFifthCheck && els.droneFifthCheck.checked);
        tonePlayer.play(freq, { duration: 2.8, sustain, fifth });
        if (els.stopToneBtn) els.stopToneBtn.hidden = false;
        showReferenceReadout(info, freq, sustain);
      });
      els.stringsWrap.appendChild(btn);
    });
  }

  // Reference tone readout: show the tapped note + Hz in the big display.
  // While the mic is listening, hand the display back to the live reading when the tone ends.
  let referenceTimer = null;
  let lastMicInfo = null;
  let lastMicAt = 0;
  let referenceShowing = false;

  function clearReferenceTimer() {
    if (referenceTimer) { clearTimeout(referenceTimer); referenceTimer = null; }
  }

  function firstStringLabel() {
    const def = (TUNINGS[instrument] && TUNINGS[instrument][tuningKey]) || TUNINGS.guitar.standard;
    const midi = def.notes[0] || 40;
    const info = freqToNoteInfo(midiToFreq(midi, a4), a4, "C");
    return info.label;
  }

  function resetIdleReadout() {
    referenceShowing = false;
    if (els.noteDisplay) {
      els.noteDisplay.textContent = firstStringLabel();
      els.noteDisplay.classList.add("is-ghost");
      els.noteDisplay.classList.remove("is-in-tune");
    }
    if (els.hzDisplay) els.hzDisplay.textContent = listening ? "Listening" : "Play a string";
    if (els.centsBox) {
      els.centsBox.textContent = listening ? "Listening — play a note" : "Ready — start tuner or tap a reference note";
      els.centsBox.className = "tuner-cents-box off-tune";
    }
    if (els.rodArm) els.rodArm.setAttribute("transform", "rotate(0 200 320)");
    if (els.rodSvg) els.rodSvg.classList.remove("is-in-tune");
  }

  function handBackToMic() {
    clearReferenceTimer();
    if (!referenceShowing) return;
    if (listening && lastMicInfo && performance.now() - lastMicAt < 1500) {
      referenceShowing = false;
      updatePitchUI(lastMicInfo);
    } else {
      resetIdleReadout();
    }
  }

  function showReferenceReadout(info, freq, sustain) {
    clearReferenceTimer();
    referenceShowing = true;
    if (els.noteDisplay) {
      els.noteDisplay.textContent = info.label;
      els.noteDisplay.classList.remove("is-ghost", "is-in-tune");
    }
    if (els.hzDisplay) els.hzDisplay.textContent = freq.toFixed(1) + " Hz";
    if (els.centsBox) {
      els.centsBox.textContent = "Reference tone " + info.label + " — " + freq.toFixed(1) + " Hz";
      els.centsBox.className = "tuner-cents-box is-ref";
    }
    if (els.rodArm) els.rodArm.setAttribute("transform", "rotate(0 200 320)");
    if (els.rodSvg) els.rodSvg.classList.remove("is-in-tune");
    if (listening && !sustain) {
      referenceTimer = setTimeout(handBackToMic, 2900);
    }
  }

  if (els.stopToneBtn) {
    els.stopToneBtn.addEventListener("click", () => {
      tonePlayer.stop();
      handBackToMic();
      els.stringsWrap && els.stringsWrap.querySelectorAll(".string-btn").forEach(b => b.classList.remove("is-playing"));
      els.stopToneBtn.hidden = true;
    });
  }

  function setMicMessage(msg, cls = "is-warn") {
    if (!els.micStatus) return;
    els.micStatus.textContent = msg;
    els.micStatus.className = "inline-status " + cls;
    els.micStatus.hidden = false;
  }

  function updatePitchUI(info) {
    if (!info) return;
    if (els.noteDisplay) {
      els.noteDisplay.textContent = info.label;
      els.noteDisplay.classList.remove("is-ghost");
    }
    if (els.hzDisplay) els.hzDisplay.textContent = `${info.freq.toFixed(1)} Hz`;

    // Smooth needle angle: -50 cents = -32 deg, 0 = 0 deg, +50 cents = +32 deg
    const alpha = isViolin ? 0.18 : 0.3;
    smoothedCents = smoothedCents + alpha * (info.cents - smoothedCents);
    const clampedCents = Math.max(-50, Math.min(50, smoothedCents));
    const rounded = Math.round(clampedCents);

    if (els.rodArm) {
      const deg = (clampedCents / 50) * 32;
      els.rodArm.setAttribute("transform", `rotate(${deg.toFixed(2)} 200 320)`);
    }
    const inTune = Math.abs(rounded) <= 3;
    if (els.noteDisplay) els.noteDisplay.classList.toggle("is-in-tune", inTune);
    if (els.rodSvg) els.rodSvg.classList.toggle("is-in-tune", inTune);
    if (els.centsBox) {
      if (inTune) {
        els.centsBox.textContent = "In tune";
        els.centsBox.className = "tuner-cents-box in-tune";
      } else if (rounded < 0) {
        els.centsBox.textContent = `${Math.abs(rounded)} cents flat`;
        els.centsBox.className = "tuner-cents-box is-flat";
      } else {
        els.centsBox.textContent = `${rounded} cents sharp`;
        els.centsBox.className = "tuner-cents-box is-sharp";
      }
    }
  }

  function analyseLoop() {
    if (!listening || !analyser || !micBuf || !audioCtx) return;
    analyser.getFloatTimeDomainData(micBuf);
    const res = detectPitchMPM(micBuf, audioCtx.sampleRate, {
      minFreq: isBass ? 27.5 : 55,
      maxFreq: isBass ? 500 : 1600,
      rmsThreshold: 0.008
    });

    if (res) {
      recentFreqs.push(res.freq);
      const maxWin = isViolin ? 7 : 5;
      if (recentFreqs.length > maxWin) recentFreqs.shift();
      const sorted = [...recentFreqs].sort((a, b) => a - b);
      const medianFreq = sorted[Math.floor(sorted.length / 2)];
      const info = freqToNoteInfo(medianFreq, a4, transposeKey);
      lastMicInfo = info;
      lastMicAt = performance.now();
      // Live mic reading takes over from a reference tone as soon as a pitch is heard.
      clearReferenceTimer();
      referenceShowing = false;
      updatePitchUI(info);
    }
    rafId = requestAnimationFrame(analyseLoop);
  }

  function stopMic() {
    listening = false;
    clearReferenceTimer();
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    if (micStream) {
      micStream.getTracks().forEach(t => t.stop());
      micStream = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    analyser = null;
    if (els.startBtn) {
      els.startBtn.textContent = "Start tuner";
      els.startBtn.setAttribute("aria-pressed", "false");
    }
    if (els.rodArm) els.rodArm.setAttribute("transform", "rotate(0 200 320)");
  }

  async function startMic() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicMessage("Microphone access is not available in this browser. You can still tune by ear with the reference notes below.", "is-warn");
      return;
    }
    try {
      tonePlayer.stop();
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      });
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
      if (audioCtx.state === "suspended") await audioCtx.resume();
      const src = audioCtx.createMediaStreamSource(micStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = isBass ? 8192 : 4096;
      src.connect(analyser);
      micBuf = new Float32Array(analyser.fftSize);
      recentFreqs.length = 0;
      listening = true;
      if (els.startBtn) {
        els.startBtn.textContent = "Stop tuner";
        els.startBtn.setAttribute("aria-pressed", "true");
      }
      setMicMessage("Listening locally — audio never leaves your device.", "is-ok");
      trackEvent("tuner_started");
      analyseLoop();
    } catch {
      stopMic();
      setMicMessage("Microphone permission was blocked. Allow microphone access in your browser bar to use the live needle, or tap any reference note below to tune by ear.", "is-err");
    }
  }

  if (els.startBtn) {
    els.startBtn.addEventListener("click", () => (listening ? stopMic() : startMic()));
  }

  // Stop mic tracks immediately when leaving page
  window.addEventListener("pagehide", stopMic);
  window.addEventListener("beforeunload", stopMic);

  renderStrings();
  resetIdleReadout();
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
