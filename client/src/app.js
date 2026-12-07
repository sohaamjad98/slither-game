// The game page (Role 4): menu, input, and the render loop.
//
// Runs in the sandboxed window. It never opens a socket: it talks to the main
// process only through window.game (preload.cjs), sending connect/input/leave
// and receiving network events. Each event updates the state below; the
// render loop (requestAnimationFrame) samples the snapshot buffer, draws the
// frame, and turns the mouse or keys into a heading.
//
// Input is handed to the main process 30 times a second (setInterval below),
// and connection.js sends it to the server at 30 Hz, both independent of the
// frame rate, so a fast monitor does not send more traffic.
import { Timeline, presentedHead } from './timeline.js';
import { Display, pointerPosition, WIDTH, HEIGHT } from './display.js';
import { Scene, loadAssets, SKINS, COLORS } from './scene.js';
import { DeathFood } from './death-food.js';
const $ = (id) => document.getElementById(id);
const screen = $('screen'),
  menu = $('menu'),
  pause = $('pause'),
  status = $('status');
// localStorage can throw (disabled storage, full quota); settings are a
// convenience, so failures fall back to defaults instead of breaking the page.
const storage = {
  get(key, fallback) {
    try {
      return localStorage.getItem(key) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, String(value));
    } catch { }
  },
};
let skin = Number(storage.get('skin', '0'));
if (!Number.isInteger(skin) || skin < 0 || skin >= 6) skin = 0;
$('nickname').value = storage.get('nickname', '');
$('server').value = storage.get('server', '127.0.0.1:4000');
// Connection and game state, updated by network events and read each frame.
let fallback = false,
  connected = false,
  connecting = false,
  info = null,
  timeline = null;
let lastSnapshot = 0,
  dead = false,
  deathTick = -1,
  score = 0,
  sample = null,
  head = null,
  lastSample = null;
const input = {
  heading: 0,
  boost: false,
},
  pointer = {
    x: 0,
    y: 0,
    valid: false,
  };
const keys = new Set();
let mouseBoost = false;
// Frame timing, reported by clientDiagnostics() for the automated tests.
let frames = 0,
  frameTotal = 0,
  worstFrame = 0,
  lastRender = 0,
  drawTotal = 0;
const recentFrames = [];
// What scene.draw() needs besides the snapshot; one object reused each frame.
const view = {
  width: 2000,
  height: 2000,
  skin,
  nickname: '',
  score: 0,
  dead: false,
  time: 0,
  trouble: false,
};
// Cached screen position, for mapping the pointer; recomputed after a resize.
let screenRect = null;
const invalidateRect = () => {
  screenRect = null;
};
new ResizeObserver(invalidateRect).observe(screen);
window.addEventListener('resize', invalidateRect);
const source = $('scene');
const display = new Display($('display'), source, (failed) => {
  fallback = failed;
  screen.classList.toggle('fallback', failed);
});
const scene = new Scene(source, await loadAssets());

function updateSkin() {
  $('skin-name').textContent = SKINS[skin];
  $('skin').style.backgroundColor = COLORS[skin];
}
updateSkin();

// Forget held keys and buttons. Used whenever the page may miss the
// matching key-up (blur, pause, menus, death), so boost never sticks on.
function clearInput() {
  keys.clear();
  mouseBoost = false;
  input.boost = false;
  pointer.valid = false;
  window.game?.input(input);
}

function setPlaying(value) {
  connected = value;
  menu.hidden = value;
  $('menu-button').hidden = !value;
  screen.classList.toggle('playing', value);
  pause.hidden = true;
  clearInput();
}

function message(text, error = false) {
  status.textContent = text;
  status.classList.toggle('error', error);
}

function stop() {
  window.game?.leave();
  connecting = false;
  setPlaying(false);
  info = null;
  timeline = null;
  sample = null;
  lastSample = null;
  $('play').disabled = false;
  $('cancel').hidden = true;
}
menu.addEventListener('submit', (event) => {
  event.preventDefault();
  if (connecting) return;
  if (!window.game) {
    message('Launch the desktop app with npm run client.', true);
    return;
  }
  clearInput();
  connecting = true;
  $('play').disabled = true;
  $('cancel').hidden = false;
  storage.set('server', $('server').value.trim());
  storage.set('nickname', $('nickname').value.trim());
  message('Connecting...');
  window.game.connect($('server').value.trim(), $('nickname').value.trim());
});
$('cancel').onclick = () => {
  stop();
  message('');
};
$('leave').onclick = () => {
  stop();
  message('');
};
$('skin').onclick = () => {
  skin = (skin + 1) % 6;
  storage.set('skin', skin);
  updateSkin();
};
$('fullscreen').onclick = () => window.game?.fullscreen();

function togglePause() {
  if (!connected) return;
  pause.hidden = !pause.hidden;
  clearInput();
}
$('menu-button').onclick = togglePause;
$('resume').onclick = () => {
  pause.hidden = true;
  clearInput();
};
// Network events from the main process (see connection.js).
window.game?.subscribe((event) => {
  if (event.type === 'welcome') {
    info = event;
    view.width = event.width;
    view.height = event.height;
    view.nickname = $('nickname').value.trim();
    timeline = new Timeline(event.tickRate);
    lastSnapshot = performance.now();
    scene.deathFood = new DeathFood();
    connecting = false;
    dead = false;
    deathTick = -1;
    score = 0;
    lastSample = null;
    setPlaying(true);
    $('play').disabled = false;
    $('cancel').hidden = true;
  } else if (event.type === 'snapshot' && timeline) {
    // push() rejects stale snapshots; only accepted ones update the state.
    if (timeline.push(event, performance.now())) {
      scene.deathFood.observe(event);
      lastSnapshot = performance.now();
      if (event.tick > deathTick) dead = !event.alive;
      const self = event.snakes.find((s) => s.id === info.playerId);
      if (self) score = self.score;
    }
  } else if (event.type === 'death' && timeline && event.tick > deathTick) {
    if (event.tick >= timeline.lastTick) {
      // tcp death can arrive before the udp snapshot
      deathTick = event.tick;
      dead = true;
      timeline.death(event.tick);
      clearInput();
      scene.deathFood.death(info.playerId, event.tick);
    }
  } else if (event.type === 'error') {
    stop();
    message(event.message, true);
  }
});
screen.addEventListener('pointermove', (event) => {
  pointer.x = event.clientX;
  pointer.y = event.clientY;
  pointer.valid = true;
});
screen.addEventListener('pointerleave', () => {
  pointer.valid = false;
});
screen.addEventListener('pointerdown', (event) => {
  if (
    event.button === 0 &&
    connected &&
    pause.hidden &&
    event.target instanceof HTMLCanvasElement
  ) {
    mouseBoost = true;
    screen.setPointerCapture(event.pointerId);
    event.preventDefault();
  }
});
window.addEventListener('pointerup', () => {
  mouseBoost = false;
});
window.addEventListener('pointercancel', clearInput);
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearInput();
});
window.addEventListener('keydown', (event) => {
  if (event.code === 'F11') {
    event.preventDefault();
    if (!event.repeat) window.game?.fullscreen();
    return;
  }
  if (event.code === 'Escape') {
    if (!event.repeat) togglePause();
    return;
  }
  if (
    !connected ||
    !pause.hidden ||
    !['Space', 'ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD'].includes(event.code)
  )
    return;
  keys.add(event.code);
  event.preventDefault();
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
// Send the current input 30 times a second while playing.
setInterval(() => {
  input.boost =
    connected && !dead && pause.hidden && (mouseBoost || keys.has('Space'));
  if (connected) window.game?.input(input);
}, 1000 / 30);

// One frame. Skipped while the window is hidden, to save power.
function render(now) {
  if (document.hidden) {
    lastRender = 0;
    requestAnimationFrame(render);
    return;
  }
  const start = performance.now(),
    elapsed = lastRender ? now - lastRender : 0;
  // Frame time for keyboard turning, capped so a stall does not spin the snake.
  const dt = Math.min(elapsed / 1000, 0.05);
  lastRender = now;
  if (elapsed > 0) {
    frames++;
    frameTotal += elapsed;
    worstFrame = Math.max(worstFrame, elapsed);
    recentFrames[frames % 600] = elapsed;
  }
  if (!connected)
    scene.menu(
      now,
      skin,
      $('connection-settings').open || Boolean(status.textContent)
    );
  else {
    // Keep drawing the last good sample if the buffer is momentarily empty.
    sample = timeline.sample(now);
    if (sample) lastSample = sample;
    const visible = sample ?? lastSample;
    if (visible) {
      head = presentedHead(visible, info.playerId, head ?? {});
      view.skin = skin;
      view.score = score;
      view.dead = dead;
      view.time = now;
      view.trouble = now - lastSnapshot > 1000;
      scene.draw(visible, info.playerId, head, view);
      // Steering: the player's head is always at the screen centre, so the
      // heading is the angle from the centre to the pointer (mapped through
      // the CRT curvature). Keys turn at 3.5 rad/s instead. A 5-pixel dead
      // zone stops the snake jittering when the pointer is on the head.
      if (head && !dead && pause.hidden) {
        const keyboard =
          (keys.has('ArrowRight') || keys.has('KeyD') ? 1 : 0) -
          (keys.has('ArrowLeft') || keys.has('KeyA') ? 1 : 0);
        if (keyboard) input.heading += keyboard * dt * 3.5;
        else if (pointer.valid) {
          screenRect ??= screen.getBoundingClientRect();
          const p = pointerPosition(
            pointer.x,
            pointer.y,
            screenRect,
            !fallback
          );
          if (p && Math.hypot(p.x - WIDTH / 2, p.y - HEIGHT / 2) > 5)
            input.heading = Math.atan2(p.y - HEIGHT / 2, p.x - WIDTH / 2);
        }
      }
    } else {
      scene.background(scene.camera.x, scene.camera.y);
      scene.text('ENTERING THE ARENA...', 174, 176);
    }
  }
  display.present(true);
  drawTotal += performance.now() - start;
  requestAnimationFrame(render);
}
requestAnimationFrame(render);
// Read-only snapshot of the client's state for the automated desktop test
// (client/test/desktop.js); not used by the game itself.
window.clientDiagnostics = () => ({
  connected,
  dead,
  score,
  playerId: info?.playerId,
  tick: timeline?.lastTick,
  heading: input.heading,
  boost: input.boost,
  crt: true,
  fallback,
  frames,
  averageFrameMs: frameTotal / Math.max(1, frames),
  worstFrameMs: worstFrame,
  p95FrameMs: [...recentFrames].sort((a, b) => a - b)[
    Math.floor(recentFrames.length * 0.95)
  ],
  averageDrawMs: drawTotal / Math.max(1, frames),
  deathPelletCount: scene.deathFood.large.size,
  snakeCount: lastSample?.state.snakes.length,
  head: head
    ? {
      x: head.x,
      y: head.y,
    }
    : null,
});
