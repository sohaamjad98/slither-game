// Snapshot buffer and interpolation (Role 4).
//
// Snapshots arrive about 20 times a second, at uneven times, and some are
// lost or reordered. Drawing each one as it arrives would make snakes jump.
// Instead the client draws the world slightly in the past: `delay` (100 ms)
// behind the newest snapshot. At that point in time there is usually a
// snapshot on each side, and positions are blended between the two, so
// movement looks smooth even when a snapshot is late or missing.
//
// If nothing newer has arrived, the picture holds on the last snapshot
// rather than guessing ahead (no extrapolation), so a snake is never drawn
// somewhere the server did not put it, for example through a wall.

const lerp = (a, b, t) => a + (b - a) * t;
// Blends two angles the short way round (350 -> 10 degrees passes through 0,
// not 180), so a snake's head never spins the long way between snapshots.
export const lerpAngle = (a, b, t) =>
  a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

export class Timeline {
  // tickRate: server ticks per second, from WELCOME; used to turn the
  // delay in milliseconds into a number of ticks.
  // delay: how far behind the newest snapshot to draw, in ms. 100 ms is two
  // snapshot intervals, so one lost snapshot is hidden; the evaluation found
  // it covers jitter up to about +-25 ms (report section 4.6).
  constructor(tickRate = 30, delay = 100) {
    this.tickRate = tickRate;
    this.delay = delay;
    this.frames = []; // { state, now (arrival time), byId }, oldest first
    this.lastTick = -1;
    this.lastAlive = false;
    this.deathTick = -1;
  }
  // Called on the TCP DEATH message, which can arrive before the UDP
  // snapshot that shows the death. Clearing the buffer and remembering the
  // tick stops older snapshots (still showing us alive) from being drawn.
  death(tick) {
    this.deathTick = Math.max(this.deathTick, tick);
    this.frames.length = 0;
    this.lastAlive = false;
  }
  // Adds a snapshot; returns false if it was ignored. Snapshots are ordered
  // by server tick, so a late (reordered) or duplicate one is dropped, as is
  // anything from before our last death.
  push(state, now) {
    if (state.tick <= this.lastTick || state.tick <= this.deathTick)
      return false;
    this.lastTick = state.tick;
    // reset on respawn to avoid sliding across the map
    if (state.alive !== this.lastAlive) this.frames.length = 0;
    this.lastAlive = state.alive;
    // Index snakes by id once here, so drawing can find the same snake in
    // the next snapshot without searching the array every frame.
    const byId = new Map();
    for (const snake of state.snakes) byId.set(snake.id, snake);
    this.frames.push({ state, now, byId });
    // 12 snapshots is about 600 ms of history, far more than the 100 ms
    // needed; the cap only stops the buffer growing while nothing is drawn.
    if (this.frames.length > 12) this.frames.shift();
    return true;
  }
  // Returns the two snapshots to draw between and how far between them
  // (t = 0 is `a`, t = 1 is `b`) for the current time.
  sample(now) {
    if (!this.frames.length) return null;
    const latest = this.frames.at(-1);
    // The tick to draw: `delay` ms before the newest snapshot arrived,
    // advancing with the clock. Capped at the newest tick, never beyond it.
    const target = Math.min(
      latest.state.tick,
      latest.state.tick +
      ((now - latest.now - this.delay) * this.tickRate) / 1000
    );
    // Drop snapshots that are entirely in the past, keeping at least two.
    while (this.frames.length > 2 && this.frames[1].state.tick <= target)
      this.frames.shift();
    const a = this.frames[0];
    const b = this.frames[1] ?? a;
    const t =
      a === b
        ? 0
        : Math.max(
          0,
          Math.min(1, (target - a.state.tick) / (b.state.tick - a.state.tick))
        );
    return { a, b, t, state: t >= 1 ? b.state : a.state };
  }
}

// The player's own head at the sampled time: the camera follows it and
// steering is measured from it. `out` is reused, so no new object is created
// every frame.
export function presentedHead(sample, id, out = {}) {
  const a = sample.a.byId.get(id);
  const b = sample.b.byId.get(id) ?? a;
  if (!a) return null;
  out.x = lerp(a.x, b.x, sample.t);
  out.y = lerp(a.y, b.y, sample.t);
  out.heading = lerpAngle(a.heading, b.heading, sample.t);
  return out;
}
