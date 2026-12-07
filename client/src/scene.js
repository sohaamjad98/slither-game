// Draws the game onto the 480 x 360 pixel-art canvas (Role 4): the world
// around the player, snakes, pellets, names, leaderboard, score, minimap,
// and the animated menu background. display.js then puts it on screen.
//
// The camera follows the player's interpolated head; world units are
// scaled by 0.6 to screen pixels. Objects outside the view are skipped.
// Arrays used every frame (points, heads) are reused rather than recreated,
// so drawing does not create garbage that would cause collection pauses.
import { WIDTH as W, HEIGHT as H } from './display.js';
import { lerpAngle } from './timeline.js';
import { DeathFood } from './death-food.js';
export const COLORS = [
  '#97dc5b',
  '#a77ff7',
  '#ffb852',
  '#56cce7',
  '#f4749c',
  '#e8de8f',
];
export const SKINS = ['GREEN', 'VIOLET', 'AMBER', 'CYAN', 'ROSE', 'CREAM'];
// Picks a colour for another player from their id with a simple string hash.
// Every client computes the same colour for the same id, so other players
// look the same on every screen without colours being sent over the network.
// (Your own chosen skin is not sent, so only you see it.)
export function colorIndex(id) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return (hash >>> 0) % 6;
}
// Loads every sprite sheet before the game starts, so nothing pops in.
export async function loadAssets() {
  const assets = {};
  await Promise.all(
    ['snakes', 'highlights', 'eyes', 'pellets', 'hex', 'font'].map(
      async (name) => {
        const img = new Image();
        img.src = new URL(`../assets/${name}.png`, import.meta.url).href;
        await img.decode();
        assets[name] = img;
      }
    )
  );
  return assets;
}

export class Scene {
  constructor(canvas, assets) {
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.ctx.imageSmoothingEnabled = false;
    this.assets = assets;
    this.pattern = this.ctx.createPattern(assets.hex, 'repeat');
    this.camera = { x: 1000, y: 1000 };
    this.scale = 0.6;
    this.deathFood = new DeathFood();
    this.points = [];
    this.heads = [];
  }
  // Draws text with the bitmap font: one 6 x 8 glyph per printable ASCII
  // character, laid out left to right in font.png. The server only allows
  // printable ASCII in names for this reason.
  text(value, x, y, scale = 1, alpha = 1) {
    const c = this.ctx;
    const text = String(value).toUpperCase();
    c.globalAlpha = alpha;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code >= 32 && code < 128)
        c.drawImage(
          this.assets.font,
          (code - 32) * 6,
          0,
          6,
          8,
          Math.round(x + i * 6 * scale),
          Math.round(y),
          6 * scale,
          8 * scale
        );
    }
    c.globalAlpha = 1;
  }
  // Hex-tile floor that scrolls with the camera. The tile pattern repeats
  // every 48 x 28 pixels, so offsetting by the camera position modulo that
  // size gives endless scrolling from one small image.
  background(x, y) {
    const c = this.ctx;
    c.fillStyle = '#161b26';
    c.fillRect(0, 0, W, H);
    c.save();
    c.translate(
      Math.round(-x * this.scale) % 48,
      Math.round(-y * this.scale) % 28
    );
    c.fillStyle = this.pattern;
    c.fillRect(-48, -28, W + 96, H + 56);
    c.restore();
  }
  // Draws one 16 x 16 cell of a sprite sheet (cells are side by side, one
  // per colour), centred on (x, y) and rounded to whole pixels.
  sprite(name, color, x, y, size) {
    this.ctx.drawImage(
      this.assets[name],
      color * 16,
      0,
      16,
      16,
      Math.round(x - size / 2),
      Math.round(y - size / 2),
      size,
      size
    );
  }
  snake(
    segments,
    heading,
    skin,
    boost,
    world = true,
    time = 0,
    count = segments.length
  ) {
    // world: positions are world units and go through the camera; otherwise
    // they are already screen pixels (the menu snake).
    if (!count) return;
    const c = this.ctx,
      size = world ? 13 : 17;
    const px = (x) => (world ? (x - this.camera.x) * this.scale + W / 2 : x);
    const py = (y) => (world ? (y - this.camera.y) * this.scale + H / 2 : y);
    // Tail first, so each segment overlaps the one behind it and the head
    // is drawn on top. Every 3 segments the colour alternates, for stripes.
    for (let i = count - 1; i >= 0; i--) {
      const x = px(segments[i].x),
        y = py(segments[i].y);
      if (x < -20 || x > W + 20 || y < -20 || y > H + 20) continue;
      this.sprite('snakes', i % 6 < 3 ? skin : (skin + 1) % 6, x, y, size);
      if (boost) {
        // A bright band travels from head to tail while boosting.
        const phase = (((i - time * 0.025) % 12) + 12) % 12;
        const pulse = Math.max(0, 1 - Math.min(phase, 12 - phase) / 2.5);
        c.globalAlpha = 0.12 + pulse * 0.7;
        c.drawImage(
          this.assets.highlights,
          Math.round(x - size / 2),
          Math.round(y - size / 2),
          size,
          size
        );
        c.globalAlpha = 1;
      }
    }
    c.save();
    c.translate(Math.round(px(segments[0].x)), Math.round(py(segments[0].y)));
    c.rotate(heading);
    c.drawImage(this.assets.eyes, -size / 2, -size / 2, size, size);
    c.restore();
  }
  // Animated menu background: a snake in the chosen skin and drifting pellets.
  menu(time, skin, expanded = false) {
    const distance = time * 0.045;
    this.background(distance / this.scale, 0);
    const segments = (this.menuSegments ??= Array.from({ length: 34 }, () => ({
      x: 0,
      y: 0,
    })));
    for (let i = 0; i < segments.length; i++) {
      segments[i].x = 240 - i * 5.2;
      segments[i].y =
        (expanded ? 302 : 270) + Math.sin((distance - i * 5.2) / 40) * 10;
    }
    for (let i = 0; i < 28; i++) {
      const x =
        ((((i * 137 + 47 - distance) % (W + 20)) + (W + 20)) % (W + 20)) - 10,
        y = (i * 79 + 31) % H;
      this.sprite('pellets', i % 6, x, y, 10);
    }
    const heading = Math.atan2(
      segments[0].y - segments[1].y,
      segments[0].x - segments[1].x
    );
    this.snake(segments, heading, skin, false, false);
  }
  // Draws one game frame from an interpolated sample (see timeline.js).
  // info: world size, skin, nickname, score, death and connection flags.
  draw(sample, playerId, head, info) {
    const c = this.ctx;
    if (head) {
      this.camera.x = head.x;
      this.camera.y = head.y;
    }
    this.background(this.camera.x, this.camera.y);
    const sx = (x) => (x - this.camera.x) * this.scale + W / 2;
    const sy = (y) => (y - this.camera.y) * this.scale + H / 2;
    const left = sx(0),
      top = sy(0),
      right = sx(info.width),
      bottom = sy(info.height);
    // Shade everything outside the world, so the border is visible.
    c.fillStyle = '#402735';
    if (left > 0) c.fillRect(0, 0, left, H);
    if (top > 0) c.fillRect(0, 0, W, top);
    if (right < W) c.fillRect(right, 0, W - right, H);
    if (bottom < H) c.fillRect(0, bottom, W, H - bottom);
    c.strokeStyle = '#cc6677';
    c.lineWidth = 2;
    c.strokeRect(left, top, info.width * this.scale, info.height * this.scale);
    const state = sample.state;
    const minX = this.camera.x - (W / 2 + 18) / this.scale;
    const maxX = this.camera.x + (W / 2 + 18) / this.scale;
    const minY = this.camera.y - (H / 2 + 18) / this.scale;
    const maxY = this.camera.y + (H / 2 + 18) / this.scale;
    // Interpolated head of every snake, used below to pull nearby pellets.
    const headCount = sample.a.state.snakes.length;
    sample.a.state.snakes.forEach((a, i) => {
      const b = sample.b.byId.get(a.id) ?? a,
        t = sample.t;
      const h = this.heads[i] ?? (this.heads[i] = {});
      h.x = a.x + (b.x - a.x) * t;
      h.y = a.y + (b.y - a.y) * t;
    });
    for (const p of state.pellets) {
      if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) continue;
      let x = p.x,
        y = p.y,
        nearest = 32 * 32,
        target = null;
      for (let i = 0; i < headCount; i++) {
        const h = this.heads[i];
        const dx = h.x - x,
          dy = h.y - y;
        if (Math.abs(dx) > 32 || Math.abs(dy) > 32) continue;
        const d = dx * dx + dy * dy;
        if (d < nearest) {
          nearest = d;
          target = h;
        }
      }
      // ronak note: real pellet suction needs role 1 server movement and eating rules
      // Visual only: a pellet within 32 units of a head is drawn pulled
      // toward it. The server alone decides when a pellet is eaten.
      if (target) {
        const pull = 0.7 * (1 - Math.sqrt(nearest) / 32) ** 2;
        x += (target.x - x) * pull;
        y += (target.y - y) * pull;
      }
      // ronak note: role 3 source tag would let us size death food even when we missed the death
      this.sprite(
        'pellets',
        colorIndex(p.id),
        sx(x),
        sy(y),
        this.deathFood.large.has(p.id) ? 18 : p.value > 1 ? 15 : 9
      );
    }
    for (const a of sample.a.state.snakes) {
      const b = sample.b.byId.get(a.id) ?? a,
        t = sample.t;
      // Blend each segment between the two snapshots. The snake may have
      // grown or shrunk between them, so missing segments in `b` use its last.
      for (let i = 0; i < a.segments.length; i++) {
        const p = a.segments[i],
          q = b.segments[Math.min(i, b.segments.length - 1)] ?? p;
        const out = this.points[i] ?? (this.points[i] = {});
        out.x = p.x + (q.x - p.x) * t;
        out.y = p.y + (q.y - p.y) * t;
      }
      this.snake(
        this.points,
        lerpAngle(a.heading, b.heading, t),
        a.id === playerId ? info.skin : colorIndex(a.id),
        a.boosting,
        true,
        info.time,
        a.segments.length
      );
      if (a.id !== playerId && a.name) {
        // other players' names float above their heads
        const label = a.name.slice(0, 16);
        this.text(
          label,
          sx(this.points[0].x) - (label.length * 6) / 2,
          sy(this.points[0].y) - 18,
          1,
          0.85
        );
      }
    }
    this.text('LEADERBOARD', 354, 22, 1, 0.75);
    state.leaderboard.slice(0, 10).forEach((entry, i) => {
      const local = entry.id === playerId;
      const label = local
        ? info.nickname || 'YOU'
        : entry.name || entry.id.replace('player', 'SNAKE ');
      this.text(
        `${i + 1}. ${label.slice(0, 10)}`,
        336,
        36 + i * 11,
        1,
        local ? 1 : 0.5
      );
      this.text(
        String(entry.score).padStart(4),
        422,
        36 + i * 11,
        1,
        local ? 1 : 0.5
      );
    });
    const self = state.snakes.find((s) => s.id === playerId);
    this.text(`SCORE ${self?.score ?? info.score}`, 25, 310, 1, 0.9);
    this.text(`SEGMENTS ${self?.segments.length ?? 0}`, 25, 322, 1, 0.6);
    const rank = state.leaderboard.findIndex((e) => e.id === playerId);
    if (rank >= 0) this.text(`RANK ${rank + 1}`, 25, 334, 1, 0.6);
    // Minimap: the whole world as a 50 x 50 square with the player's dot.
    c.fillStyle = '#0d131dbb';
    c.fillRect(402, 286, 52, 52);
    c.strokeStyle = '#4e596a';
    c.lineWidth = 1;
    c.strokeRect(402.5, 286.5, 52, 52);
    if (head) {
      c.fillStyle = COLORS[info.skin];
      c.fillRect(
        402 + (head.x / info.width) * 50,
        286 + (head.y / info.height) * 50,
        3,
        3
      );
    }
    // No snapshot for over a second: say so instead of looking frozen.
    if (info.trouble) this.text('WAITING FOR SERVER...', 168, 24, 1, 0.9);
    if (!state.alive || info.dead) {
      c.fillStyle = '#101722dd';
      c.fillRect(116, 137, 248, 79);
      this.text('YOU DIED', 192, 151, 2);
      this.text(`SCORE ${info.score}`, 210, 177, 1, 0.8);
      this.text('RETURNING TO THE ARENA...', 168, 194, 1, 0.6);
    }
  }
}
