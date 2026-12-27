let audioCtx: AudioContext | null = null;
const activeOscillators = new Set<OscillatorNode>();
let activeTimers: number[] = [];

const SOUND_MUTE_STORAGE_KEY = 'suhail_sound_muted';

export function isSoundMuted(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(SOUND_MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSoundMuted(muted: boolean): void {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(SOUND_MUTE_STORAGE_KEY, muted ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }
  if (muted) {
    stopMerchantAlertSound();
  }
}

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(
  freq: number,
  startOffset: number,
  duration: number,
  type: OscillatorType = 'sine',
  gainVal = 0.16,
) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  activeOscillators.add(osc);
  osc.onended = () => {
    activeOscillators.delete(osc);
    try {
      osc.disconnect();
      gain.disconnect();
    } catch {
      // ignore disconnect errors
    }
  };
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function unlockAudioContext() {
  try {
    const ctx = getCtx();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  } catch {
    // ignore
  }
}

export function stopMerchantAlertSound() {
  for (const timerId of activeTimers) {
    window.clearTimeout(timerId);
  }
  activeTimers = [];

  for (const osc of Array.from(activeOscillators)) {
    try {
      osc.stop();
      osc.disconnect();
    } catch {
      // already stopped
    }
    activeOscillators.delete(osc);
  }

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(0);
    }
  } catch {
    // ignore vibration errors
  }
}

/**
 * Plays a single 3-second notification chime once and stops automatically at 3.0s.
 * Respects saved mute preference and can be interrupted immediately via stopMerchantAlertSound().
 */
export function playMerchantAlertSound() {
  if (isSoundMuted()) return;
  stopMerchantAlertSound();

  try {
    // Gentle 3-second chime sequence (0.0s .. 2.85s), auto-stopped cleanly at 3000ms
    playTone(880, 0.0, 0.22, 'triangle', 0.22);
    playTone(1174.66, 0.24, 0.26, 'triangle', 0.24);
    playTone(880, 0.95, 0.22, 'triangle', 0.22);
    playTone(1174.66, 1.19, 0.26, 'triangle', 0.24);
    playTone(987.77, 1.95, 0.22, 'triangle', 0.2);
    playTone(1318.5, 2.2, 0.55, 'triangle', 0.22);
  } catch {
    // ignore audio errors
  }

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([220, 120, 220]);
    }
  } catch {
    // ignore vibration unsupported errors
  }

  if (typeof window !== 'undefined') {
    const autoStopId = window.setTimeout(() => {
      stopMerchantAlertSound();
    }, 3000);
    activeTimers.push(autoStopId);
  }
}

export function playStatusSound(status: string) {
  if (isSoundMuted()) return;
  if (status === 'rejected') {
    playTone(330, 0, 0.18, 'sine', 0.14);
    playTone(261.63, 0.2, 0.26, 'sine', 0.14);
    return;
  }
  if (status === 'delivered') {
    playTone(523.25, 0, 0.12, 'sine', 0.16);
    playTone(659.25, 0.12, 0.12, 'sine', 0.16);
    playTone(783.99, 0.24, 0.14, 'sine', 0.18);
    playTone(1046.5, 0.38, 0.28, 'sine', 0.2);
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate([120, 60, 200]);
    }
    return;
  }
  playTone(587.33, 0, 0.12, 'sine', 0.14);
  playTone(783.99, 0.14, 0.2, 'sine', 0.16);
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate([120]);
  }
}
