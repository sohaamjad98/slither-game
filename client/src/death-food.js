export class DeathFood {
  constructor() {
    this.snakes = new Map();
    this.pellets = new Set();
    this.large = new Set();
    this.pending = new Map();
  }
  death(id, tick) {
    const snake = this.snakes.get(id);
    if (snake) this.pending.set(id, {
      segments: snake.segments,
      until: tick + 6
    });
  }
  observe(state) {
    for (const id of state.deaths ?? []) this.death(id, state.tick);
    const ids = new Set();
    for (const pellet of state.pellets) {
      ids.add(pellet.id);
      if (this.pellets.has(pellet.id)) continue;
      for (const path of this.pending.values()) {
        if (state.tick > path.until) continue;
        if (path.segments.some(s => (s.x - pellet.x) ** 2 + (s.y - pellet.y) ** 2 <= 18 * 18)) {
          this.large.add(pellet.id);
          break;
        }F
      }
    }
    for (const id of this.large)
      if (!ids.has(id)) this.large.delete(id);
    for (const [id, path] of this.pending)
      if (state.tick > path.until) this.pending.delete(id);
    this.pellets = ids;
    this.snakes = new Map(state.snakes.map(s => [s.id, s]));
  }
}