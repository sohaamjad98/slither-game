import { _electron as electron } from 'playwright';
import { GameServer } from '../../server/network/server.js';
import { Connection } from '../electron/connection.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { COLORS, SKINS } from '../src/scene.js';
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const artifacts = fileURLToPath(new URL('../../artifacts/', import.meta.url));
mkdirSync(artifacts, { recursive: true });
const server = new GameServer({ host: '127.0.0.1', tcpPort: 0, udpPort: 0 });
await server.start();
const peers = []; let desktop, video; const errors = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function wait(fn, ms = 5000) { const end = Date.now() + ms; while (!await fn()) { if (Date.now() > end) throw Error('Timed out'); await sleep(30); } }
function placeSnake(s, x, y, heading) {
  s.x = x; s.y = y; s.heading = heading; s.targetHeading = heading;
  s.segments.forEach((p, i) => { p.x = x - Math.cos(heading) * i * 10; p.y = y - Math.sin(heading) * i * 10; });
}
try {
  for (let i = 0; i < 9; i++) {
    let id;
    const peer = new Connection(e => {
      if (e.type === 'welcome') id = e.playerId;
      if (e.type === 'snapshot') {
        const s = e.snakes.find(s => s.id === id); if (!s) return;
        const dx = s.x - 1000, dy = s.y - 1000, r = Math.hypot(dx, dy);
        peer.setInput({ heading: Math.atan2(dy, dx) + Math.PI / 2 + Math.atan((r - 330) / 120), boost: false });
      }
    });
    peers.push(peer); peer.connect(`127.0.0.1:${server.tcpPort}`);
  }
  await wait(() => server.sessions.size === 9);
  [...server.simulation.world.snakes.values()].forEach((s, i) => {
    const angle = i * Math.PI * 2 / 9;
    placeSnake(s, 1000 + Math.cos(angle) * 330, 1000 + Math.sin(angle) * 330, angle + Math.PI / 2);
  });
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const packaged = process.argv.includes('--packaged');
  desktop = await electron.launch({
    ...(packaged ? { executablePath: resolve(root, 'dist/Slither-win32-x64/Slither.exe'), args: [] } : { args: [root] }),
    env, recordVideo: { dir: artifacts, size: { width: 1120, height: 860 } },
  });
  const page = await desktop.firstWindow();
  video = page.video();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.waitForFunction(() => typeof window.clientDiagnostics === 'function');
  assert.equal(await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px "Slither Pixel"'); }), true);
  assert.equal(await page.title(), 'Slither Game');
  assert.equal(await page.locator('#mode').count(), 0);
  const initialSkin = await page.locator('#skin-name').textContent();
  for (let i = 0; i < 6; i++) {
    const name = await page.locator('#skin-name').textContent();
    const actual = await page.locator('#skin').evaluate(e => getComputedStyle(e).backgroundColor);
    const hex = COLORS[SKINS.indexOf(name)];
    const expected = `rgb(${[1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16)).join(', ')})`;
    assert.equal(actual, expected);
    await page.locator('#skin').click();
  }
  await page.locator('#skin').click();
  assert.notEqual(await page.locator('#skin-name').textContent(), initialSkin);
  await page.screenshot({ path: artifacts + 'menu.png' });
  await page.locator('#connection-settings').evaluate(e => { e.open = true; });
  await page.locator('#server').fill(`127.0.0.1:${server.tcpPort}`);
  await page.locator('#nickname').fill('YOU');
  await page.locator('#play').click();
  await page.waitForFunction(() => window.clientDiagnostics().tick > 0);
  assert.equal(server.sessions.size, 10);
  const joined = await page.evaluate(() => window.clientDiagnostics().playerId);
  placeSnake(server.simulation.world.snakes.get(joined), 1000, 1000, 0);
  await sleep(200);
  const box = await page.locator('#screen').boundingBox();
  await page.mouse.move(box.x + box.width * .7, box.y + box.height * .5);
  await sleep(500);
  await page.screenshot({ path: artifacts + 'gameplay-crt.png' });
  const diag = () => page.evaluate(() => window.clientDiagnostics());
  await page.mouse.move(box.x + box.width * .7, box.y + box.height * .5);
  await page.waitForFunction(() => Math.abs(window.clientDiagnostics().heading) < .15);
  await page.mouse.down(); await sleep(450); assert.equal((await diag()).boost, true);
  await page.screenshot({ path: artifacts + 'boost.png' });
  await page.mouse.up(); await sleep(90); assert.equal((await diag()).boost, false);
  await page.keyboard.down('Space'); await sleep(90); assert.equal((await diag()).boost, true);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await sleep(90); assert.equal((await diag()).boost, false); await page.keyboard.up('Space');
  assert.equal((await diag()).crt, true);
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 700));
  await sleep(200);
  const resized = await page.locator('#screen').boundingBox();
  await page.mouse.move(resized.x + resized.width / 2, resized.y + resized.height * .7);
  await wait(async () => {
    await page.mouse.move(resized.x + resized.width / 2, resized.y + resized.height * .7);
    return Math.abs((await diag()).heading - Math.PI / 2) < .1;
  });
  await page.keyboard.press('F11'); await sleep(150); await page.keyboard.press('F11');
  await desktop.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.minimize(); w.restore(); });
  await sleep(200);
  await page.keyboard.press('Escape'); assert.equal(await page.locator('#pause').isVisible(), true);
  await page.screenshot({ path: artifacts + 'pause.png' });
  await page.locator('#resume').click();
  const id = (await diag()).playerId;
  await page.waitForFunction(() => !window.clientDiagnostics().dead, null, { timeout: 6000 });
  const edgeBox = await page.locator('#screen').boundingBox();
  await page.mouse.move(edgeBox.x + edgeBox.width * .8, edgeBox.y + edgeBox.height * .5);
  await sleep(100);
  const self = server.simulation.world.snakes.get(id);
  self.x = 1960; self.heading = 0; self.targetHeading = 0;
  self.segments.forEach((segment, i) => { segment.x = self.x - i * 10; segment.y = self.y; });
  await page.waitForFunction(() => window.clientDiagnostics().dead);
  await page.waitForFunction(() => window.clientDiagnostics().deathPelletCount > 0, null, { timeout: 1500 });
  await page.screenshot({ path: artifacts + 'death.png' });
  await page.waitForFunction(() => !window.clientDiagnostics().dead, null, { timeout: 6000 });
  await page.screenshot({ path: artifacts + 'respawn.png' });
  server.simulation.world.snakes.get(id).grow(250);
  server.simulation.world.pelletTarget = 1600; server.simulation.world.maintainPellets();
  await sleep(2000);
  await page.screenshot({ path: artifacts + 'dense-scene.png' });
  const metrics = await diag();
  await page.keyboard.press('Escape'); await page.locator('#leave').click();
  await wait(() => server.sessions.size === 9);
  await page.locator('#play').click(); await page.waitForFunction(() => window.clientDiagnostics().connected);
  await page.keyboard.press('Escape'); await page.locator('#leave').click();
  await page.locator('#server').fill('127.0.0.1:1'); await page.locator('#play').click();
  await page.waitForFunction(() => document.getElementById('status').classList.contains('error'));
  await page.screenshot({ path: artifacts + 'connection-error.png' });
  await page.evaluate(() => {
    window.testContextLoss = document.getElementById('display').getContext('webgl').getExtension('WEBGL_lose_context');
    window.testContextLoss.loseContext();
  });
  await page.waitForFunction(() => window.clientDiagnostics().fallback);
  assert.equal(await page.locator('#screen').evaluate(e => e.classList.contains('fallback')), true);
  await page.evaluate(() => window.testContextLoss.restoreContext());
  await page.waitForFunction(() => !window.clientDiagnostics().fallback);
  assert.equal((await diag()).crt, true);
  await page.evaluate(() => {
    localStorage.setItem('server', '127.0.0.1:4000'); localStorage.setItem('crt', 'true');
    localStorage.setItem('nickname', '');
  });
  assert.deepEqual(errors, []);
  writeFileSync(artifacts + 'verification.json', JSON.stringify({ players: 10, metrics, server: server.stats, errors }, null, 2));
  console.log(JSON.stringify({ players: 10, metrics, server: server.stats, errors }, null, 2));
} finally {
  if (desktop) await desktop.close();
  if (video) { await video.saveAs(artifacts + 'desktop-demo.webm'); await video.delete(); }
  for (const p of peers) p.close(); await server.stop();
}
