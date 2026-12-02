const lerp = (a, b, t) => a + (b - a) * t;
export const lerpAngle = (a, b, t) =>
  a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

export class Timeline {
  constructor(tickRate = 30, delay = 100) {
    this.tickRate = tickRate;
    this.delay = delay;
    this.frames = [];
    this.lastTick = -1;
    this.lastAlive = false;
    this.deathTick = -1;
  }
  death(tick) {
    this.deathTick = Math.max(this.deathTick, tick);
    this.frames.length = 0;
    this.lastAlive = false;
  }
  push(state, now) {
    if (state.tick <= this.lastTick || state.tick <= this.deathTick)
      return false;
    this.lastTick = state.tick;
    // reset on respawn to avoid sliding across the map
    if (state.alive !== this.lastAlive) this.frames.length = 0;
    this.lastAlive = state.alive;
    const byId = new Map();
    for (const snake of state.snakes) byId.set(snake.id, snake);
    this.frames.push({ state, now, byId });
    if (this.frames.length > 12) this.frames.shift();
    return true;
  }
  sample(now) {
    if (!this.frames.length) return null;
    const latest = this.frames.at(-1);
    const target = Math.min(
      latest.state.tick,
      latest.state.tick +
      ((now - latest.now - this.delay) * this.tickRate) / 1000
    );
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

export function presentedHead(sample, id, out = {}) {
  const a = sample.a.byId.get(id);
  const b = sample.b.byId.get(id) ?? a;
  if (!a) return null;
  out.x = lerp(a.x, b.x, sample.t);
  out.y = lerp(a.y, b.y, sample.t);
  out.heading = lerpAngle(a.heading, b.heading, sample.t);
  return out;
}
