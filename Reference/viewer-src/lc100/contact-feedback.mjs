const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// A hard strike can load several adjacent triangles over successive steps.
// Latch the struck collider until the truck has actually moved away from it.
export class BodyImpactContacts {
  static minImpulse = 1000;
  constructor() {
    this.reset(0);
  }
  reset(time) {
    this.latched = new Map();
    this.availableAt = time + 0.75;
  }
  sample(time, hits) {
    for (const [id, lastTouch] of this.latched) if (time - lastTouch > 0.3) this.latched.delete(id);
    let strongest = null;
    for (const hit of hits) {
      if (!hit.touching) continue;
      if (this.latched.has(hit.id)) {
        this.latched.set(hit.id, time);
        continue;
      }
      const {point, normal, impactSpeed: closing, impulse} = hit;
      if (!point || normal.y < -0.65 || closing < 2.6 || impulse < BodyImpactContacts.minImpulse) continue;
      const severity = clamp(
        0.18 + (closing - 2.6) * 0.045 + (impulse - BodyImpactContacts.minImpulse) / 24000,
        0.18,
        1
      );
      if (!strongest || severity > strongest.severity)
        strongest = {id: hit.id, point, normal, closing, impulse, severity};
    }
    if (!strongest) return null;
    this.latched.set(strongest.id, time);
    if (time < this.availableAt) return null;
    this.availableAt = time + 0.22;
    return strongest;
  }
}
// Physics-time triggers prevent frame-rate-dependent chatter and repeated parked impacts.
export class ContactFeedback {
  constructor() {
    this.reset(0);
  }
  reset(time) {
    this.previous = [];
    this.wheelAt = [0, 0, 0, 0];
    this.bodyAt = new Map();
    this.globalAt = time + 0.75;
    this.crashAt = time + 0.75;
  }
  sample(time, dt, wheels, speed, verticalSpeed, hits = []) {
    const out = [];
    // A substantial chassis impact has its own cooldown, so a tyre thump in the
    // same solver step cannot swallow it. Scrapes and gravel never become crashes.
    let crash;
    for (const hit of hits)
      if (
        hit.source === 'chassis' &&
        hit.impulse >= 900 &&
        hit.closing >= 2.5 &&
        (!crash || hit.impulse > crash.impulse)
      )
        crash = hit;
    if (crash && time >= this.crashAt) {
      out.push({
        kind: crash.kind,
        source: 'chassis',
        crash: true,
        energy: clamp(crash.impulse / 6500, 0.2, 1),
        pan: clamp(crash.pan || 0, -0.8, 0.8)
      });
      this.bodyAt.set(crash.id, time + 0.5);
      this.crashAt = time + 0.5;
      this.globalAt = time + 0.08;
    }
    wheels.forEach((w, i) => {
      const old = this.previous[i];
      this.previous[i] = {...w};
      if (!old || !w.contact) return;
      const compression = old.contact ? Math.max(0, (old.length - w.length) / Math.max(dt, 0.001)) : 0,
        landing = !old.contact ? Math.max(0, -verticalSpeed) : 0;
      const crossing = w.kind !== 'sand' && old.kind !== w.kind && Math.abs(speed) > 0.65;
      const energy = clamp(Math.max(compression / 5, landing / 6, crossing ? Math.abs(speed) / 8 : 0), 0, 1);
      if (energy < 0.13 || time < this.wheelAt[i] || time < this.globalAt) return;
      out.push({kind: w.kind === 'sand' ? 'suspension' : w.kind, energy, pan: i % 2 ? 0.65 : -0.65});
      this.wheelAt[i] = time + 0.24;
      this.globalAt = time + 0.055;
    });
    for (const hit of hits) {
      const pebble = hit.source === 'pebble';
      if (
        hit.impulse < (pebble ? 0.025 : 220) ||
        hit.closing < (pebble ? 0.15 : 0.65) ||
        time < (this.bodyAt.get(hit.id) || 0) ||
        time < this.globalAt
      )
        continue;
      out.push({
        kind: hit.kind,
        source: hit.source,
        energy: clamp(hit.impulse / (pebble ? 15 : 2500), pebble ? 0.02 : 0.18, pebble ? 0.35 : 1),
        pan: clamp(hit.pan || 0, -0.8, 0.8)
      });
      this.bodyAt.set(hit.id, time + (pebble ? 0.2 : 0.35));
      this.globalAt = time + 0.08;
    }
    while (this.bodyAt.size > 32) this.bodyAt.delete(this.bodyAt.keys().next().value);
    return out;
  }
}
