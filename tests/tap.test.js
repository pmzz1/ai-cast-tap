'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createTapServer } = require('../server/server');
const { makeSpriteDriver, computeReactionTiming, pickInitialStates, pickNextRestState, makeLineDeck, REST_STATES } = require('../web/cast.js');
const { validId, monotonic, counterEndpoint, retryAfter } = require('../web/hits.js');

function httpReq({ port, host = '127.0.0.1', method = 'GET', path: reqPath = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: host, port, method, path: reqPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const rawBuf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(rawBuf.toString('utf8')); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, rawBuf, text: rawBuf.toString('utf8'), json });
      });
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

// Suite 1: Frontend static rules, zero inline style / innerHTML, >=14px floor, all 26 assets
test('Suite 1: Static security rules, CSP, >=14px typography floor & 26 cast assets', async () => {
  const webDir = path.join(__dirname, '..', 'web');
  const html = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(webDir, 'style.css'), 'utf8');
  const castJs = fs.readFileSync(path.join(webDir, 'cast.js'), 'utf8');
  const hitsJs = fs.readFileSync(path.join(webDir, 'hits.js'), 'utf8');
  const themeJs = fs.readFileSync(path.join(webDir, 'theme.js'), 'utf8');

  assert.equal(html.includes('style="'), false, 'Zero inline style attributes in index.html');
  assert.equal(html.includes('把鼠标移过去'), false, 'Initial tutorial quote removed');
  assert.equal(castJs.includes('innerHTML'), false, 'Zero innerHTML in cast.js');
  assert.equal(castJs.includes('pointerenter'), false, 'Zero pointerenter state changes on hover');
  assert.equal(castJs.includes('pointermove'), false, 'Zero pointermove tilt changes before click');
  assert.equal(castJs.includes('HOUR_MS'), false, '1-hour timer removed');
  assert.equal(castJs.includes('setInterval'), false, 'No periodic state timer');
  assert.equal(castJs.includes('Usage limit reached：本轮挨打额度已耗尽'), true);
  assert.equal(castJs.includes('我是算力之耻'), true);
  assert.equal(hitsJs.includes('innerHTML'), false, 'Zero innerHTML in hits.js');
  assert.equal(themeJs.includes('innerHTML'), false, 'Zero innerHTML in theme.js');
  assert.equal(html.includes('data-cast-variant="b"'), true);

  for (const m of css.matchAll(/font-size\s*:\s*(\d+(?:\.\d+)?)px/g)) {
    assert.ok(Number(m[1]) >= 14, `CSS font-size ${m[1]}px below 14px floor`);
  }

  const assets = fs.readdirSync(path.join(webDir, 'assets'));
  assert.equal(assets.length, 26, 'Expected 24 WebP sprites + 2 cursor SVGs');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-cast-tap-s1-'));
  const srv = createTapServer({ port: 0, host: '127.0.0.1', dataDir: tmpDir });
  const bound = await srv.start();
  try {
    const rootRes = await httpReq({ port: bound.port, path: '/' });
    assert.equal(rootRes.status, 200);
    assert.ok(rootRes.headers['content-security-policy'].includes("style-src 'self'"));
    assert.equal(rootRes.text.includes('data-count-endpoint="/api/token-hits"'), true, 'Server injects live endpoint cleanly');

    for (const file of assets) {
      const r = await httpReq({ port: bound.port, path: `/assets/${file}` });
      assert.equal(r.status, 200, `Asset /assets/${file} must return 200`);
    }

    assert.equal((await httpReq({ port: bound.port, path: '/assets/../server/server.js' })).status, 404);
    assert.equal((await httpReq({ port: bound.port, path: '/assets/unknown.webp' })).status, 404);
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// Suite 2: Sprite driver transitions (24 frames, doze, panic, progressive stun delay & Variant A fallback)
test('Suite 2: makeSpriteDriver 24-frame pose state machine, random distinct states, line deck & progressive stun cap', () => {
  assert.deepEqual([...pickInitialStates(() => 0.42)].sort(), [...REST_STATES].sort());
  assert.notEqual(pickNextRestState('doze', () => 0.1, true), 'doze');
  assert.deepEqual(
    [0.05, 0.5, 0.95].map((r) => pickNextRestState('doze', () => r, false)).sort(),
    [...REST_STATES].sort()
  );
  const deck = makeLineDeck(['A', 'B', 'C']);
  const firstRound = [deck(), deck(), deck()];
  assert.deepEqual([...firstRound].sort(), ['A', 'B', 'C']);
  assert.notEqual(deck(), firstRound[2]);
  assert.equal(computeReactionTiming(1, 1, false).counterAt, 1150);
  assert.equal(computeReactionTiming(5, 2, false).counterAt, 2110);
  assert.equal(computeReactionTiming(8, 3, false).counterAt, 2830);
  assert.equal(computeReactionTiming(15, 3, false).counterAt, 3200);
  assert.equal(computeReactionTiming(50, 3, false).counterAt, 3200);

  function makeFakeStage(framesList) {
    const imgs = framesList.map((state) => ({
      dataset: { castFrame: state },
      complete: true,
      naturalWidth: 512,
      addEventListener() {}
    }));
    return { dataset: {}, querySelectorAll() { return imgs; } };
  }

  function makeFakeTimers() {
    let nextId = 1;
    const queue = new Map();
    return {
      timers: {
        set(fn, ms) { const id = nextId++; queue.set(id, { fn, ms }); return id; },
        clear(id) { queue.delete(id); }
      },
      flushByDelay(ms) {
        const due = [];
        for (const [id, job] of queue.entries()) {
          if (job.ms === ms) { queue.delete(id); due.push(job.fn); }
        }
        for (const fn of due) fn();
      }
    };
  }

  const allPoses = ['idle', 'watch', 'doze', 'hit-left', 'hit-right', 'dizzy', 'panic', 'counter'];
  const stageB = makeFakeStage(allPoses);
  const clkB = makeFakeTimers();
  const phasesB = [];
  const drvB = makeSpriteDriver(stageB, clkB.timers, { phase: (p) => phasesB.push(p) });

  assert.equal(stageB.dataset.frame, 'idle');
  drvB.doze(true);
  assert.equal(stageB.dataset.frame, 'doze');
  drvB.doze(false);
  assert.equal(stageB.dataset.frame, 'idle');

  const tB = drvB.play(false, 'right', 3, 20);
  assert.equal(tB.counterAt, 3200);
  assert.equal(stageB.dataset.frame, 'hit-right');
  clkB.flushByDelay(tB.dizzyAt);
  assert.equal(stageB.dataset.frame, 'panic');
  clkB.flushByDelay(tB.counterAt);
  assert.equal(stageB.dataset.frame, 'counter');
  clkB.flushByDelay(tB.idleAt);
  assert.equal(stageB.dataset.frame, 'idle');
  assert.deepEqual(phasesB, ['hit', 'panic', 'counter', 'idle']);

  const stageShift = makeFakeStage(allPoses);
  const clkShift = makeFakeTimers();
  let drvShift;
  drvShift = makeSpriteDriver(stageShift, clkShift.timers, {
    afterCounter() { drvShift.setRestPose('doze'); }
  });
  drvShift.setRestPose('watch');
  const tS = drvShift.play(false, 'left', 1, 1);
  clkShift.flushByDelay(tS.dizzyAt);
  clkShift.flushByDelay(tS.counterAt);
  clkShift.flushByDelay(tS.idleAt);
  assert.equal(stageShift.dataset.frame, 'doze');

  // Variant A fallback when explicitly requested
  const stageA = makeFakeStage(allPoses);
  const clkA = makeFakeTimers();
  const drvA = makeSpriteDriver(stageA, clkA.timers, { initialVariant: 'a' });
  drvA.doze(true);
  assert.equal(stageA.dataset.frame, 'idle');
  const tA = drvA.play(false, 'left', 3, 8);
  assert.equal(tA.counterAt, 2830);
  clkA.flushByDelay(tA.dizzyAt);
  assert.equal(stageA.dataset.frame, 'dizzy');
});

// Suite 3: hits.js pure helper safety checks
test('Suite 3: hits.js pure helpers enforce UUIDv4, monotonic counts & same-origin endpoint', () => {
  assert.equal(validId('11111111-1111-4111-8111-111111111111'), true);
  assert.equal(validId('11111111-1111-1111-8111-111111111111'), false);
  assert.deepEqual(
    monotonic({ claude: 10, chatgpt: 5, gemini: 2 }, { claude: 8, chatgpt: 9, gemini: 2 }),
    { claude: 10, chatgpt: 9, gemini: 2 }
  );
  const loc = { href: 'https://tap.example.com/demo/', origin: 'https://tap.example.com' };
  assert.equal(counterEndpoint('/api/token-hits', loc), 'https://tap.example.com/api/token-hits');
  assert.equal(counterEndpoint('https://evil.example/api/token-hits', loc), null);
  assert.equal(counterEndpoint('/api/token-hits#frag', loc), null);
  assert.equal(retryAfter('5', 1000), 5000);
});

// Suite 4: /api/token-hits HTTP & SQLite end-to-end verification
test('Suite 4: /api/token-hits GET/POST, idempotency, conflict, validation & rate limits', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-cast-tap-s4-'));
  const ORIGIN = 'https://tap.example.com';
  const srv = createTapServer({
    port: 0,
    host: '127.0.0.1',
    publicOrigin: ORIGIN,
    dataDir: tmpDir
  });
  const bound = await srv.start();
  try {
    const initGet = await httpReq({ port: bound.port, path: '/api/token-hits' });
    assert.equal(initGet.status, 200);
    assert.deepEqual(initGet.json, { counts: { claude: 0, chatgpt: 0, gemini: 0 } });

    const id1 = '11111111-1111-4111-8111-111111111111';
    const noOrigin = await httpReq({
      port: bound.port,
      method: 'POST',
      path: '/api/token-hits',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ character: 'claude', id: id1 })
    });
    assert.equal(noOrigin.status, 403);

    const crossOrigin = await httpReq({
      port: bound.port,
      method: 'POST',
      path: '/api/token-hits',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify({ character: 'claude', id: id1 })
    });
    assert.equal(crossOrigin.status, 403);

    const okPost = await httpReq({
      port: bound.port,
      method: 'POST',
      path: '/api/token-hits',
      headers: { origin: ORIGIN, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify({ character: 'claude', id: id1 })
    });
    assert.equal(okPost.status, 200);
    assert.deepEqual(okPost.json, { counts: { claude: 1, chatgpt: 0, gemini: 0 } });

    // Idempotent replay
    const replay = await httpReq({
      port: bound.port,
      method: 'POST',
      path: '/api/token-hits',
      headers: { origin: ORIGIN, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify({ character: 'claude', id: id1 })
    });
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.json, { counts: { claude: 1, chatgpt: 0, gemini: 0 } });

    // Cross-character reuse -> 409 conflict
    const conflict = await httpReq({
      port: bound.port,
      method: 'POST',
      path: '/api/token-hits',
      headers: { origin: ORIGIN, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify({ character: 'gemini', id: id1 })
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.json.error, 'id_conflict');

    // Duplicate keys -> 400
    const dupKeys = await httpReq({
      port: bound.port,
      method: 'POST',
      path: '/api/token-hits',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: '{"character":"claude","character":"gemini","id":"22222222-2222-4222-8222-222222222222"}'
    });
    assert.equal(dupKeys.status, 400);

    // Oversized -> 413
    const oversized = await httpReq({
      port: bound.port,
      method: 'POST',
      path: '/api/token-hits',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ character: 'claude', id: 'x'.repeat(220) })
    });
    assert.equal(oversized.status, 413);

    // Rate limit enforcement
    const baseSec = Math.floor(Date.now() / 1000) + 120;
    srv.db.recordTapHit('gemini', '22222222-2222-4222-8222-222222222222', { nowSec: baseSec, perCharacterMinute: 1 });
    assert.throws(
      () => srv.db.recordTapHit('gemini', '33333333-3333-4333-8333-333333333333', { nowSec: baseSec, perCharacterMinute: 1 }),
      (err) => err.status === 429 && err.code === 'rate_limited' && err.retryAfter >= 1
    );
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
