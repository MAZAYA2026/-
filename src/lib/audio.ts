// Web Audio API synthesized warning sounds for language mismatch and critical deferred alerts
let lastWarningSoundTime = 0;
let lastDeferredAlertTime = 0;
let lastDeliveryBlockedSoundTime = 0;

function createAudioContext(): AudioContext | null {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return null;
    const ctx = new AudioContextClass();
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  } catch {
    return null;
  }
}

function scheduleContextClose(ctx: AudioContext, delayMs: number): void {
  window.setTimeout(() => {
    try {
      if (ctx.state !== "closed") {
        ctx.close().catch(() => {});
      }
    } catch {
      // Ignore cleanup errors
    }
  }, delayMs);
}

/**
 * Plays an audible, distinct attention-grabbing warning chime/beep
 * using Web Audio API (zero external assets, 100% offline & instant).
 * Throttled to avoid deafening repetitive bursts while typing.
 */
export function playLanguageWarningSound(force = false): void {
  const now = Date.now();
  // Throttle to at most once every 1.5 seconds unless forced
  if (!force && now - lastWarningSoundTime < 1500) {
    return;
  }
  lastWarningSoundTime = now;

  try {
    const ctx = createAudioContext();
    if (!ctx) return;

    const t = ctx.currentTime;

    // Tone 1: High warning pulse (880 Hz - note A5)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(880, t);
    gain1.gain.setValueAtTime(0, t);
    gain1.gain.linearRampToValueAtTime(0.4, t + 0.02);
    gain1.gain.exponentialRampToValueAtTime(0.01, t + 0.16);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(t);
    osc1.stop(t + 0.16);

    // Tone 2: Lower follow-up alert tone (587.33 Hz - note D5)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(587.33, t + 0.18);
    gain2.gain.setValueAtTime(0, t + 0.18);
    gain2.gain.linearRampToValueAtTime(0.45, t + 0.2);
    gain2.gain.exponentialRampToValueAtTime(0.01, t + 0.45);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(t + 0.18);
    osc2.stop(t + 0.45);

    scheduleContextClose(ctx, 700);
  } catch (err) {
    // Graceful fallback if audio is not permitted in current context
    console.debug("Web Audio alert could not be played:", err);
  }
}

/**
 * Plays a clear 3-tone attention chime when querying a customer who has an unpaid deferred balance.
 */
export function playDeferredAlertSound(force = false): void {
  const now = Date.now();
  if (!force && now - lastDeferredAlertTime < 2500) {
    return;
  }
  lastDeferredAlertTime = now;

  try {
    const ctx = createAudioContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const notes = [
      { freq: 783.99, start: 0, duration: 0.14, peak: 0.36 },    // G5
      { freq: 987.77, start: 0.16, duration: 0.14, peak: 0.38 }, // B5
      { freq: 1174.66, start: 0.32, duration: 0.26, peak: 0.42 }, // D6
    ];

    notes.forEach((n) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(n.freq, t + n.start);
      gain.gain.setValueAtTime(0.001, t + n.start);
      gain.gain.linearRampToValueAtTime(n.peak, t + n.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.008, t + n.start + n.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t + n.start);
      osc.stop(t + n.start + n.duration + 0.02);
    });

    scheduleContextClose(ctx, 900);
  } catch (err) {
    console.debug("Deferred alert audio could not be played:", err);
  }
}

/**
 * Plays an urgent double-pulse warning alarm when attempting final delivery
 * while an unpaid deferred balance still exists on the invoice.
 */
export function playDeferredDeliveryBlockedSound(force = true): void {
  const now = Date.now();
  if (!force && now - lastDeliveryBlockedSoundTime < 1200) {
    return;
  }
  lastDeliveryBlockedSoundTime = now;

  try {
    const ctx = createAudioContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const pulses = [
      { freq: 659.25, start: 0.0, duration: 0.15, peak: 0.45 },  // E5
      { freq: 440.0, start: 0.16, duration: 0.17, peak: 0.48 },  // A4
      { freq: 659.25, start: 0.38, duration: 0.15, peak: 0.45 }, // E5
      { freq: 440.0, start: 0.54, duration: 0.28, peak: 0.5 },   // A4
    ];

    pulses.forEach((p) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(p.freq, t + p.start);
      gain.gain.setValueAtTime(0.001, t + p.start);
      gain.gain.linearRampToValueAtTime(p.peak, t + p.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.008, t + p.start + p.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t + p.start);
      osc.stop(t + p.start + p.duration + 0.02);
    });

    scheduleContextClose(ctx, 1100);
  } catch (err) {
    console.debug("Delivery blocked audio could not be played:", err);
  }
}

let lastCameraReminderSoundTime = 0;

/**
 * Plays a distinct, friendly 4-tone reminder chime for the 5-minute camera photography check
 * after completing a passport invoice.
 */
export function playCameraReminderSound(force = true): void {
  const now = Date.now();
  if (!force && now - lastCameraReminderSoundTime < 1500) {
    return;
  }
  lastCameraReminderSoundTime = now;

  try {
    const ctx = createAudioContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const notes = [
      { freq: 523.25, start: 0.0, duration: 0.14, peak: 0.36 },  // C5
      { freq: 659.25, start: 0.15, duration: 0.14, peak: 0.38 }, // E5
      { freq: 783.99, start: 0.30, duration: 0.16, peak: 0.42 }, // G5
      { freq: 1046.5, start: 0.48, duration: 0.34, peak: 0.45 }, // C6
    ];

    notes.forEach((n) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(n.freq, t + n.start);
      gain.gain.setValueAtTime(0.001, t + n.start);
      gain.gain.linearRampToValueAtTime(n.peak, t + n.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.008, t + n.start + n.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t + n.start);
      osc.stop(t + n.start + n.duration + 0.02);
    });

    scheduleContextClose(ctx, 1100);
  } catch (err) {
    console.debug("Camera reminder audio could not be played:", err);
  }
}


