let lastPingMs = 0;
let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

/**
 * Plays a short, pleasant two-tone notification ping via Web Audio API.
 * Debounced so multiple listeners firing for the same message only ping once.
 */
export function playChatPing(): void {
  const nowMs = Date.now();
  if (nowMs - lastPingMs < 600) return;
  lastPingMs = nowMs;

  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const t0 = ctx.currentTime;
    const playTone = (freq: number, startOffset: number, duration: number, peakGain: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0 + startOffset);

      gain.gain.setValueAtTime(0.0001, t0 + startOffset);
      gain.gain.exponentialRampToValueAtTime(peakGain, t0 + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + startOffset + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0 + startOffset);
      osc.stop(t0 + startOffset + duration + 0.02);
    };

    playTone(880, 0, 0.16, 0.14);
    playTone(1318.5, 0.09, 0.24, 0.12);
  } catch {
    // Ignore audio errors if blocked by browser autoplay policy
  }
}
