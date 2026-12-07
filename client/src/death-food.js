// Recognises the pellets a snake drops when it dies, so they can be drawn
// larger (Role 4).
//
// The protocol does not mark which pellets came from a death, so the client
// works it out: when a player dies it remembers that snake's last body, and
// for the next 6 ticks (about 200 ms) any pellet that newly appears within
// 18 units of a body segment is treated as death food.
//
// The body is stored in a hash grid of 32-unit cells, so each new pellet is
// compared only with the segments in the few cells around it, not with the
// whole body: an 18-unit radius spans at most 3 x 3 of the 32-unit cells. (324 below is 18 squared: comparing squared distances avoids
// a square root per segment.)

// true if the pellet is within 18 units of any remembered body segment.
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
    this.snakes = new Map();  // id -> snake from the latest snapshot (its body at death)
    this.pellets = new Set(); // pellet ids in the latest snapshot, to spot new ones
    this.large = new Set();   // pellet ids recognised as death food (drawn larger)
    this.pending = new Map(); // dead snake id -> { cells, until: last tick to match }
  }
  // Remembers a dead snake's body. Called from the snapshot's death list and
  // from the TCP DEATH message, whichever comes first.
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
  // Called for every snapshot the client accepts. Pellets that disappear
  // (eaten, or out of view) are forgotten, so the sets stay small.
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
