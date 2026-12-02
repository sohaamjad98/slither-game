function nearDrop(pellet, cells) {
  const minX = Math.floor((pellet.x - 18) / 32);
  const maxX = Math.floor((pellet.x + 18) / 32);
  const minY = Math.floor((pellet.y - 18) / 32);
  const maxY = Math.floor((pellet.y + 18) / 32);
  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      const points = cells.get(`${x},${y}`);
      if (!points) continue;
      for (const point of points) {
        if ((point.x - pellet.x) ** 2 + (point.y - pellet.y) ** 2 <= 324)
          return true;
      }
    }
  }
  return false;
}

export class DeathFood {
  constructor() {
    this.snakes = new Map();
    this.pellets = new Set();
    this.large = new Set();
    this.pending = new Map();
  }
  death(id, tick) {
    const snake = this.snakes.get(id);
    if (!snake) return;
    const cells = new Map();
    for (const point of snake.segments) {
      const key = `${Math.floor(point.x / 32)},${Math.floor(point.y / 32)}`;
      let bucket = cells.get(key);
      if (!bucket) cells.set(key, (bucket = []));
      bucket.push(point);
    }
    this.pending.set(id, { cells, until: tick + 6 });
  }
  observe(state) {
    for (const id of state.deaths ?? []) this.death(id, state.tick);
    const ids = new Set();
    for (const pellet of state.pellets) {
      ids.add(pellet.id);
      if (this.pellets.has(pellet.id)) continue;
      for (const path of this.pending.values()) {
        if (state.tick > path.until) continue;
        if (nearDrop(pellet, path.cells)) {
          this.large.add(pellet.id);
          break;
        }
      }
    }
    for (const id of this.large) if (!ids.has(id)) this.large.delete(id);
    for (const [id, path] of this.pending)
      if (state.tick > path.until) this.pending.delete(id);
    this.pellets = ids;
    this.snakes.clear();
    for (const snake of state.snakes) this.snakes.set(snake.id, snake);
  }
}
