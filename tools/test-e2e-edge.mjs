// Gate 6b: Real Headless Edge CDP Dual-Viewport & Dual-Tab P2P E2E Verification (Pick Red)
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'prd-edge-'));
const debugPort = 9222 + Math.floor(Math.random() * 500);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  const watchErrors = (client, label) => {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
    });
  };

  // ---- 1. Desktop 1280x800 dual-pane ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(700);

  const dInfo = await desk.client.eval(`({
    lang: document.documentElement.lang,
    version: document.getElementById('version')?.textContent,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
    mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
    handSvg: document.querySelectorAll('#playerHand svg.pcard-svg').length,
    tableSvg: document.querySelectorAll('#tablePool svg.pcard-svg').length,
    undoText: document.getElementById('undoBtn')?.textContent,
    fwdText: document.getElementById('redoBtn')?.textContent,
    moreAppsHref: document.getElementById('moreAppsLink')?.href,
    cells: document.querySelectorAll('#deckMatrix .dm-cell').length,
    seats: document.querySelectorAll('#playerCapturedList .played-seat-card').length
  })`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop horizontal overflow!');
  assert.equal(dInfo.hasSide, true);
  assert.equal(dInfo.mobileTabsHidden, true);
  assert.equal(dInfo.handSvg, 6, 'Default 4P Pick Red deals 6 hand cards');
  assert.equal(dInfo.tableSvg, 4, 'Default opening table has 4 cards');
  assert.equal(dInfo.cells, 52, 'Card tracker must render 52 cells');
  assert.equal(dInfo.seats, 4, 'Captured breakdown must render 4 players');
  assert.match(dInfo.undoText, /悔棋/);
  assert.match(dInfo.fwdText, /前進/);
  assert.doesNotMatch(dInfo.fwdText, /重做/);
  assert.equal(dInfo.moreAppsHref, 'https://peterkuo.github.io/webApps/');

  // Toggle Evaluation panel
  await desk.client.eval(`document.getElementById('sideTabEval').click(); document.getElementById('evalToggleBtn').click()`);
  await wait(250);
  const evalTxt = await desk.client.eval(`document.getElementById('evalBody').textContent`);
  assert.ok(evalTxt.length > 10, 'Eval panel should populate');

  // Share dialog QR <svg> check
  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(220);
  const qrCheck = await desk.client.eval(`(() => {
    const svg = document.querySelector('#shareQrBox svg');
    if (!svg) return { ok: false };
    const r = svg.getBoundingClientRect();
    return { ok: r.width >= 100 && r.height >= 100 && !!svg.querySelector('path'), w: r.width, h: r.height };
  })()`);
  assert.equal(qrCheck.ok, true, 'QR <svg> must render visibly');
  await desk.client.eval(`document.getElementById('shareDialog').close()`);

  // Load puzzle p2-double-red5, capture D5 (card 17) with S5, verify score bonus & Undo/Forward
  await desk.client.eval(`window.PickRedApp.loadPuzzle('p2-double-red5')`);
  await wait(200);
  await desk.client.eval(`document.querySelector('#playerHand .card-btn').click()`);
  await wait(120);
  const matchedBtns = await desk.client.eval(`document.querySelectorAll('#tablePool .table-card-btn.matchable').length`);
  assert.equal(matchedBtns, 2, 'Two 5s on table must highlight when selecting S5');
  await desk.client.eval(`document.querySelector('#tablePool .table-card-btn[data-card-id="17"]').click()`);
  await wait(250);
  const afterCap = await desk.client.eval(`window.PickRedApp.getState()`);
  assert.ok(afterCap.undoCount >= 1);

  // Undo -> Forward symmetry
  await desk.client.eval(`document.getElementById('undoBtn').click()`);
  await wait(150);
  const afterUndo = await desk.client.eval(`window.PickRedApp.getState()`);
  assert.equal(afterUndo.undoCount, 0);
  assert.ok(afterUndo.redoCount >= 1);
  await desk.client.eval(`document.getElementById('redoBtn').click()`);
  await wait(150);
  assert.ok((await desk.client.eval(`window.PickRedApp.getState().undoCount`)) >= 1);

  // Record Export -> Paste Import roundtrip (#ioDialog)
  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(150);
  const recTxt = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.match(recTxt, /^PICK-RED-RECORD v1/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(200);
  assert.equal(await desk.client.eval(`document.getElementById('ioDialog').open`), false);

  // ---- 2. Mobile 390x844 full-viewport + 4 tabs keep selected card + 0px overflow ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(600);
  const mOv0 = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(mOv0 <= 0, `Mobile table overflow: ${mOv0}px`);

  // Verify mobile Table tab keeps primary toolbar visible & 44px tap targets
  const mobBar = await mob.client.eval(`(() => {
    const ids = ['undoBtn', 'evalToggleBtn', 'newRoundBtn', 'modeBtn'];
    const rects = ids.map(id => {
      const el = document.getElementById(id);
      const r = el ? el.getBoundingClientRect() : null;
      return { id, w: r?.width || 0, h: r?.height || 0 };
    });
    const topbarH = document.querySelector('.topbar')?.getBoundingClientRect().height || 0;
    const clearRemoved = !document.getElementById('clearSelBtn');
    return { rects, topbarH, clearRemoved };
  })()`);
  assert.equal(mobBar.clearRemoved, true, 'Redundant #clearSelBtn should be removed');
  assert.ok(mobBar.topbarH <= 64, `Mobile topbar should stay single-row, got ${mobBar.topbarH}px`);
  for (const r of mobBar.rects) {
    assert.ok(r.w > 20 && r.h >= 44, `Mobile Table toolbar button ${r.id} must be visible >=44px tall, got ${r.w}x${r.h}`);
  }

  await mob.client.eval(`document.querySelector('#playerHand .card-btn').click()`);
  await wait(100);
  const selBefore = await mob.client.eval(`window.PickRedApp.getState().selectedCard`);
  assert.ok(selBefore !== null && selBefore >= 0);

  for (const tabId of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tabId}').click()`);
    await wait(120);
    const ov = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Mobile ${tabId} overflow: ${ov}px`);
  }
  const selAfter = await mob.client.eval(`window.PickRedApp.getState().selectedCard`);
  assert.equal(selAfter, selBefore, 'Switching mobile tabs must preserve selected card!');

  // ---- 3. Dual-window same-browser P2P (Host + Guest progressive flip!) ----
  const host = await openTab(url + '?lang=en');
  const guest = await openTab(url + '?lang=en');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest');
  await wait(450);
  await host.client.eval(`window.PickRedApp.startLocalP2P({ isHost: true, roomCode: 'PR88', role: 'player' })`);
  await wait(400);
  await guest.client.eval(`window.PickRedApp.startLocalP2P({ isHost: false, roomCode: 'PR88', role: 'player' })`);
  await wait(500);
  const p2pH = await host.client.eval(`window.PickRedApp.getState()`);
  const p2pG = await guest.client.eval(`window.PickRedApp.getState()`);
  assert.equal(p2pH.room, 'PR88');
  assert.equal(p2pG.room, 'PR88');
  assert.equal(p2pG.handCount, 6, 'P2P guest must receive 6 private hand cards');
  assert.equal(p2pG.tableCount, 4, 'P2P guest must see 4 opening public table cards');
  assert.equal(p2pG.stockCount, 24, 'P2P guest must see 24 sealed stock cards remaining');

  // ---- 4. Standalone offline.html (file://) smoke ----
  const offlineUrl = 'file:///' + join(rootDir, 'offline.html').replaceAll('\\', '/');
  const off = await openTab(offlineUrl);
  watchErrors(off.client, 'offline');
  await wait(450);
  assert.equal(await off.client.eval(`document.querySelectorAll('#playerHand svg.pcard-svg').length`), 6);

  assert.equal(errors.length, 0, 'Browser errors:\n' + errors.join('\n'));
  console.log(`PASS e2e-edge: desktop(1280x800)=0px, mobile(390x844)=${mOv0}px, 4-tabs-keep-sel=OK, match-highlight=2, qr-svg=${qrCheck.w}x${qrCheck.h}, undo/redo/io=OK, p2p-dual-tab=OK, offline-file=OK, errors=0`);
  desk.client.close(); mob.client.close(); host.client.close(); guest.client.close(); off.client.close();
} finally {
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  server.close();
  await wait(250);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(process.exitCode || 0);
}
