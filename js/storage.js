// Local persistence under tockstead:v1, shareable URLs, and file Export/Import.
// Handles blocked or full storage safely without interrupting playback.

export const STORAGE_KEY = "tockstead:v1";

export const DEFAULT_STORE = {
  version: 1,
  last: {
    bpm: 120,
    metre: "4/4",
    subdivision: "none",
    sound: "wood",
    volume: 0.85,
    subVolume: 0.65,
    btOffsetMs: 0,
    a4: 440
  },
  songs: [
    {
      id: "song-scales",
      title: "Major scales warm-up",
      bpm: 88,
      lastBpm: 92,
      topBpm: 104,
      metre: "4/4",
      subdivision: "eighth",
      levels: ["loud", "normal", "normal", "normal"],
      minutes: 14
    },
    {
      id: "song-waltz",
      title: "3/4 Etude practice",
      bpm: 108,
      lastBpm: 108,
      topBpm: 116,
      metre: "3/4",
      subdivision: "none",
      levels: ["loud", "normal", "normal"],
      minutes: 9
    }
  ],
  activeSongId: null,
  totalPracticeSeconds: 0
};

export function loadStore() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STORE);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return structuredClone(DEFAULT_STORE);
    return {
      version: 1,
      last: { ...DEFAULT_STORE.last, ...(parsed.last || {}) },
      songs: Array.isArray(parsed.songs) ? parsed.songs : [...DEFAULT_STORE.songs],
      activeSongId: parsed.activeSongId || null,
      totalPracticeSeconds: Number(parsed.totalPracticeSeconds) || 0
    };
  } catch {
    return structuredClone(DEFAULT_STORE);
  }
}

export function saveStore(store) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

export function encodeShareHash(setup) {
  const payload = {
    b: setup.bpm,
    m: setup.metre,
    sub: setup.subdivision,
    snd: setup.sound,
    lv: setup.levels,
    sp: setup.speedOn ? [setup.speedStart, setup.speedEnd, setup.speedStep, setup.speedEveryBars] : undefined,
    dr: setup.dropOn ? [setup.dropPlayBars, setup.dropMuteBars, setup.dropHideBeats ? 1 : 0] : undefined,
    note: setup.note || undefined
  };
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return "#s=" + btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeShareFromLocation(loc = window.location) {
  const hash = loc.hash || "";
  const search = new URLSearchParams(loc.search || "");

  if (hash.startsWith("#s=")) {
    const raw = hash.slice(3);
    if (!raw) return { ok: false, error: "This shared link is incomplete. Using default settings." };
    try {
      const b64 = raw.replace(/-/g, "+").replace(/_/g, "/");
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const p = JSON.parse(new TextDecoder().decode(bytes));
      if (!p || typeof p !== "object" || typeof p.b !== "number" || p.b < 20 || p.b > 300) {
        return { ok: false, error: "This shared link could not be read. Using default settings." };
      }
      return {
        ok: true,
        shared: true,
        setup: {
          bpm: Math.round(p.b),
          metre: typeof p.m === "string" ? p.m : "4/4",
          subdivision: typeof p.sub === "string" ? p.sub : "none",
          sound: typeof p.snd === "string" ? p.snd : "wood",
          levels: Array.isArray(p.lv) ? p.lv : undefined,
          speedOn: Array.isArray(p.sp),
          speedStart: Array.isArray(p.sp) ? p.sp[0] : undefined,
          speedEnd: Array.isArray(p.sp) ? p.sp[1] : undefined,
          speedStep: Array.isArray(p.sp) ? p.sp[2] : undefined,
          speedEveryBars: Array.isArray(p.sp) ? p.sp[3] : undefined,
          dropOn: Array.isArray(p.dr),
          dropPlayBars: Array.isArray(p.dr) ? p.dr[0] : undefined,
          dropMuteBars: Array.isArray(p.dr) ? p.dr[1] : undefined,
          dropHideBeats: Array.isArray(p.dr) ? Boolean(p.dr[2]) : false,
          note: typeof p.note === "string" ? p.note.slice(0, 120) : ""
        }
      };
    } catch {
      return { ok: false, error: "This shared link looks damaged. Using default settings instead." };
    }
  }

  if (search.has("bpm")) {
    const b = Number(search.get("bpm"));
    if (!Number.isFinite(b) || b < 20 || b > 300) {
      return { ok: false, error: "The tempo in that link is out of range (20–300 BPM). Using default settings." };
    }
    return {
      ok: true,
      shared: true,
      setup: {
        bpm: Math.round(b),
        metre: search.get("m") || "4/4",
        subdivision: search.get("sub") || "none",
        note: (search.get("note") || "").slice(0, 120)
      }
    };
  }

  return null;
}

export function validateImportedData(text) {
  try {
    const data = JSON.parse(text);
    const list = Array.isArray(data) ? data : (Array.isArray(data.songs) ? data.songs : null);
    if (!list) return { ok: false, error: "File does not contain a Tockstead song list." };
    const cleaned = list
      .filter(s => s && typeof s.title === "string" && s.title.trim())
      .map((s, idx) => ({
        id: typeof s.id === "string" ? s.id : `import-${Date.now()}-${idx}`,
        title: s.title.trim().slice(0, 80),
        bpm: Math.max(20, Math.min(300, Math.round(Number(s.bpm) || 120))),
        lastBpm: Math.max(20, Math.min(300, Math.round(Number(s.lastBpm || s.bpm) || 120))),
        topBpm: Math.max(20, Math.min(300, Math.round(Number(s.topBpm || s.bpm) || 120))),
        metre: typeof s.metre === "string" ? s.metre : "4/4",
        subdivision: typeof s.subdivision === "string" ? s.subdivision : "none",
        levels: Array.isArray(s.levels) ? s.levels : undefined,
        minutes: Math.max(0, Math.round(Number(s.minutes) || 0))
      }));
    if (cleaned.length === 0) return { ok: false, error: "No valid songs found in that file." };
    return { ok: true, songs: cleaned };
  } catch {
    return { ok: false, error: "Could not read that file. Choose a Tockstead JSON export." };
  }
}
