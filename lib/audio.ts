type AudioContextConstructor = typeof AudioContext;

function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === "undefined") return null;
  const win = window as Window & {
    webkitAudioContext?: AudioContextConstructor;
  };
  return window.AudioContext ?? win.webkitAudioContext ?? null;
}

export function createOrResumeAudioContext(
  existing: AudioContext | null
): AudioContext | null {
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;

  const ctx = existing && existing.state !== "closed" ? existing : new Ctor();
  if (ctx.state === "suspended") {
    void ctx.resume();
  }
  return ctx;
}

function playNote(
  ctx: AudioContext,
  frequency: number,
  startOffset: number,
  duration: number,
  volume: number
): void {
  const startTime = ctx.currentTime + startOffset;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();

  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(frequency, startTime);

  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(volume, startTime + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  oscillator.connect(gain);
  gain.connect(ctx.destination);

  oscillator.start(startTime);
  oscillator.stop(startTime + duration + 0.02);
}

export function playUnlockPing(ctx: AudioContext | null): void {
  if (!ctx || ctx.state === "closed") return;
  try {
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    playNote(ctx, 587.33, 0, 0.14, 0.08);
    playNote(ctx, 880, 0.08, 0.18, 0.07);
  } catch {
    // Ignore audio playback errors on restricted devices
  }
}

export function playTurnChime(ctx: AudioContext | null): void {
  if (!ctx || ctx.state === "closed") return;
  try {
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    // Bright, unmistakable 3-note ascending chime
    playNote(ctx, 523.25, 0, 0.35, 0.16); // C5
    playNote(ctx, 659.25, 0.14, 0.35, 0.16); // E5
    playNote(ctx, 783.99, 0.28, 0.65, 0.18); // G5
  } catch {
    // Ignore audio playback errors on restricted devices
  }
}
