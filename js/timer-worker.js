// Dedicated 25ms lookahead timer worker for Tockstead metronome.
let timerId = null;
let intervalMs = 25;

self.onmessage = (e) => {
  const msg = e.data;
  if (!msg || typeof msg !== "object") return;
  if (msg.cmd === "start") {
    intervalMs = msg.interval || 25;
    if (timerId !== null) clearInterval(timerId);
    timerId = setInterval(() => self.postMessage("tick"), intervalMs);
  } else if (msg.cmd === "stop") {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }
};
