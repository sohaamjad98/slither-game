import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Timeline, lerpAngle, presentedHead } from '../src/timeline.js';
import { sourceUV, pointerPosition } from '../src/display.js';
import { Connection } from '../electron/connection.js';
import { DeathFood } from '../src/death-food.js';
import { GameServer } from '../../server/network/server.js';

const snake = (x, heading = 0) => ({
  id: 'p',
  x,
  y: 100,
  heading,
  segments: [{ x, y: 100 }],
  score: 0,
  alive: true,
});
const state = (tick, x, alive = true) => ({
  type: 'snapshot',
  tick,
  alive,
  snakes: alive ? [snake(x)] : [],
  pellets: [],
  leaderboard: [],
});
test('observed death food is drawn bigger without changing food values or ordinary pellets', () => {
  const food = new DeathFood();
  const before = state(10, 100);
  before.pellets = [{ id: 'old', x: 100, y: 100, value: 1 }];
  food.observe(before);
  const after = state(12, 0, false);
  after.deaths = ['p'];
  after.pellets = [
    ...before.pellets,
    { id: 'drop', x: 104, y: 100, value: 1 },
    { id: 'far', x: 800, y: 900, value: 1 },
  ];
  food.observe(after);
  assert.deepEqual([...food.large], ['drop']);
  assert.equal(after.pellets[1].value, 1);
  food.observe({ ...after, tick: 30, deaths: [], pellets: [] });
  assert.equal(food.large.size, 0);
  assert.equal(food.pending.size, 0);
});
test('leaving interest range does not classify new food as a death drop', () => {
  const food = new DeathFood();
  food.observe(state(10, 100));
  food.observe({
    ...state(12, 0, false),
    pellets: [{ id: 'new', x: 100, y: 100, value: 1 }],
  });
  assert.equal(food.large.size, 0);
});
test('death food lookup handles grid edges and keeps the same radius', () => {
  const food = new DeathFood();
  const before = state(10, 31);
  food.observe(before);
  food.death('p', 11);
  food.observe({
    ...state(12, 0, false),
    pellets: [
      { id: 'edge', x: 49, y: 100, value: 1 },
      { id: 'outside', x: 49.01, y: 100, value: 1 },
      { id: 'other-side', x: 13, y: 100, value: 1 },
    ],
  });
  assert.deepEqual([...food.large].sort(), ['edge', 'other-side']);
});
test('tick playout rejects reordered/duplicate frames and holds on loss', () => {
  const t = new Timeline(30, 100);
  assert.equal(t.push(state(30, 0), 1000), true);
  assert.equal(t.push(state(33, 12), 1100), true);
  assert.equal(t.push(state(32, 9), 1110), false);
  assert.equal(t.push(state(33, 12), 1120), false);
  assert.equal(presentedHead(t.sample(1150), 'p').x, 6);
  assert.equal(presentedHead(t.sample(5000), 'p').x, 12);
  assert.equal(presentedHead(t.sample(1150), 'missing'), null);
});
test('angles take the short path across the wrap', () => {
  const result = lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
  assert.ok(Math.abs(result - Math.PI) < 1e-9);
});
test('death, delayed alive packets, and respawn never interpolate across the map', () => {
  const t = new Timeline();
  t.push(state(20, 100), 0);
  t.death(22);
  assert.equal(t.push(state(21, 110), 10), false);
  assert.equal(t.sample(10), null);
  t.push(state(23, 0, false), 20);
  t.push(state(110, 1800), 3000);
  assert.equal(presentedHead(t.sample(3000), 'p').x, 1800);
  assert.equal(t.frames.length, 1);
});
test('jitter, duplicates, loss, long bodies, shrinking and growing remain bounded', () => {
  const t = new Timeline();
  for (let i = 1; i <= 100; i++) {
    if (i % 7 === 0) continue;
    const s = state(i, i * 3);
    s.snakes[0].segments = Array.from({ length: i % 2 ? 500 : 5 }, (_, j) => ({
      x: i * 3 - j * 10,
      y: 100,
    }));
    t.push(s, i * 33 + (i % 3) * 15);
    t.push(s, i * 33 + 20);
    const sample = t.sample(i * 33 + 50);
    const head = presentedHead(sample, 'p');
    assert.ok(Number.isFinite(head.x));
    assert.ok(t.frames.length <= 12);
  }
});
test('CRT input uses shader mapping at arbitrary scaling and ignores letterboxing', () => {
  for (const width of [640, 960, 1440]) {
    const rect = {
      left: 20,
      top: 10,
      width,
      height: width * 0.75,
      right: 20 + width,
      bottom: 10 + width * 0.75,
    };
    for (const crt of [false, true]) {
      const center = pointerPosition(
        20 + width / 2,
        10 + width * 0.375,
        rect,
        crt
      );
      assert.deepEqual(center, { x: 240, y: 180 });
      const uv = sourceUV(0.75, 0.25, crt);
      const p = pointerPosition(
        20 + width * 0.75,
        10 + width * 0.75 * 0.25,
        rect,
        crt
      );
      assert.ok(Math.abs(p.x - uv.u * 480) < 1e-9);
      assert.ok(Math.abs(p.y - uv.v * 360) < 1e-9);
    }
    assert.equal(pointerPosition(0, 0, rect, true), null);
    assert.equal(pointerPosition(20, 10, rect, true), null);
  }
});

async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw Error('Timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}
test('real TCP/UDP: first input, cadence, heartbeat, death, respawn, reconnect and cleanup', async () => {
  const server = new GameServer({ host: '127.0.0.1', tcpPort: 0, udpPort: 0 });
  await server.start();
  const events = [];
  const c = new Connection((e) => events.push(e));
  try {
    c.connect(`127.0.0.1:${server.tcpPort}`);
    await until(() => events.some((e) => e.type === 'snapshot'));
    const welcome = events.find((e) => e.type === 'welcome');
    assert.ok(welcome.playerId);
    assert.equal(welcome.token, undefined);
    c.setInput({ heading: Math.PI / 2, boost: true });
    const start = server.stats.inputsAccepted;
    await new Promise((r) => setTimeout(r, 600));
    const count = server.stats.inputsAccepted - start;
    assert.ok(count >= 12 && count <= 22, `30 Hz cadence: ${count}`);
    const seq = c.seq;
    const self = server.simulation.world.snakes.get(welcome.playerId);
    self.x = 2100;
    self.heading = 0;
    self.targetHeading = 0;
    await until(() => events.some((e) => e.type === 'death'));
    await until(
      () => server.simulation.world.snakes.get(welcome.playerId)?.alive,
      5000
    );
    assert.ok(c.seq > seq);
    await until(() => events.some((e) => e.type === 'latency'));
    c.close();
    await until(() => server.sessions.size === 0);
    c.connect(`127.0.0.1:${server.tcpPort}`);
    await until(() => server.sessions.size === 1);
    c.close();
    await until(() => server.sessions.size === 0);
    assert.equal(c.udp, null);
    assert.equal(c.tcp, null);
  } finally {
    c.close();
    await server.stop();
  }
});
test('refused connection reports an error and invalid input cannot open a socket', async () => {
  const events = [];
  const c = new Connection((e) => events.push(e));
  c.connect('invalid://host');
  assert.equal(c.tcp, null);
  assert.equal(events.at(-1).type, 'error');
  const net = await import('node:net');
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((r) => listener.close(r));
  c.connect(`127.0.0.1:${port}`);
  await until(() => events.length > 2 && events.at(-1).type === 'error');
  c.close();
});
