// Judge Dean LLC — the LC100 Drive engine voice. Four combustion events per
// crank revolution give a 48 Hz fundamental at the 2UZ-FE's 720 RPM idle.
import {clamp} from './terrain.mjs';

export function engineVoice({rpm, load, shiftTime, shiftMix}) {
  const rev = clamp((rpm - 720) / 4480, 0, 1);
  const unload = 1 - 0.45 * clamp(shiftMix, 0, 1);
  const work = clamp(load, 0, 1) * unload;
  return {
    fundamental: clamp(rpm, 720, 5200) / 15,
    pitchResponse: shiftTime > 0 ? 0.025 : 0.065,
    gainResponse: shiftTime > 0 ? 0.03 : 0.1,
    cutoff: 520 + rev * 500 + work * 180,
    gains: [0.105 + work * 0.045, 0.034 + work * 0.023, 0.01 + work * 0.01, 0.004 + work * 0.005].map(
      g => g * (0.72 + 0.28 * unload)
    )
  };
}

export function driveAudio() {
  let ctx,
    master,
    filter,
    enabled = false,
    disposed = false;
  const partials = [];

  function release() {
    enabled = false;
    for (const {osc} of partials) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {}
    }
    partials.length = 0;
    try {
      ctx?.close()?.catch(() => {});
    } catch {}
    ctx = master = filter = null;
  }

  function setup() {
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return false;
    ctx = new Audio();
    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    filter.Q.value = 0.5;
    filter.connect(master);

    const start = ctx.currentTime;
    for (const order of [1, 2, 3, 4]) {
      const osc = ctx.createOscillator(),
        level = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 48 * order;
      level.gain.value = 0;
      osc.connect(level);
      level.connect(filter);
      osc.start(start);
      partials.push({osc, level, order});
    }
    return true;
  }

  // Call on a user gesture. A blocked resume or interrupted device may be
  // retried on the next gesture without affecting the simulation.
  async function enable(value) {
    if (disposed) return false;
    let current;
    try {
      if (!value) {
        enabled = false;
        if (ctx) {
          master.gain.cancelScheduledValues(ctx.currentTime);
          master.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
        }
        return false;
      }
      if (ctx?.state === 'closed') release();
      if (!ctx && !setup()) return false;
      current = ctx;
      enabled = true;
      if (ctx.state !== 'running') await ctx.resume();
      return enabled && current === ctx;
    } catch {
      if (!current || current === ctx) release();
      return false;
    }
  }

  // Smooth on the audio clock so pitch and shift timing are independent of
  // frame rate. A short fade prevents stuck revs if rendering is suspended.
  function update(car, dt) {
    if (!enabled || !ctx || ctx.state !== 'running') return;
    try {
      const now = ctx.currentTime;
      const engine = car?.physics?.powertrain;
      const audible = engine?.running && !globalThis.document?.hidden;
      master.gain.cancelScheduledValues(now);
      master.gain.setTargetAtTime(audible ? 0.72 : 0, now, 0.045);
      if (!audible) return;
      master.gain.setTargetAtTime(0, now + clamp((dt || 0) * 4, 0.3, 0.8), 0.05);
      const voice = engineVoice(engine);
      filter.frequency.setTargetAtTime(voice.cutoff, now, 0.08);
      for (const {osc, level, order} of partials) {
        osc.frequency.setTargetAtTime(voice.fundamental * order, now, voice.pitchResponse);
        level.gain.setTargetAtTime(voice.gains[order - 1], now, voice.gainResponse);
      }
    } catch {
      release();
    }
  }

  return {
    enable,
    update,
    dispose() {
      disposed = true;
      release();
    }
  };
}
