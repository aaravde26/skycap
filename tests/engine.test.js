'use strict';

const assert = require('assert');
const http = require('http');
const {
  GameEngine,
  normalizePattern,
  patternsEqual,
  MIN_PATTERN_LENGTH,
  CAP_FAIL_COOLDOWN_MS,
  TOWER_TOPS,
  CREDIT_PACKS,
} = require('../game-engine');
const { createAppServer } = require('../server');

async function runTests() {
  console.log('1. Testing 6–9 dot pattern rules...');

  assert.strictEqual(MIN_PATTERN_LENGTH, 6);
  assert.strictEqual(CAP_FAIL_COOLDOWN_MS, 6000);

  const midTest = normalizePattern([0, 2, 8, 6]);
  assert.strictEqual(midTest.valid, true);
  assert.deepStrictEqual(midTest.pattern, [0, 1, 2, 5, 8, 7, 6]);

  const knightTest = normalizePattern([0, 5, 6, 1, 8, 3]);
  assert.strictEqual(knightTest.valid, true);
  assert.deepStrictEqual(knightTest.pattern, [0, 5, 6, 1, 8, 3]);

  assert.strictEqual(patternsEqual([0, 5, 6, 1, 8, 3], [0, 5, 6, 1, 8, 3]), true);
  assert.strictEqual(patternsEqual([0, 5, 6, 1, 8, 3], [3, 8, 1, 6, 5, 0]), false);
  assert.strictEqual(normalizePattern([0, 1, 2, 5, 8]).valid, false);

  console.log('2. Testing zero seal flashes, secrecy, 15s lockout, capping & credits uncap...');
  const engine = new GameEngine({ dataFile: null, botsEnabled: false });
  const alice = engine.registerPlayer('alice1', 'Alice', '#38bdf8');
  const bob = engine.registerPlayer('bob2', 'Bob', '#f472b6');
  const carol = engine.registerPlayer('carol3', 'Carol', '#fbbf24');

  const flashes = [];
  engine.on('seal_flash', (f) => flashes.push(f));

  const secret = [0, 5, 6, 1, 8, 3];
  const created = engine.createTower(alice.id, secret);
  assert.strictEqual(created.ok, true);

  // Boost 5 times & advance ticks -> seal_flash must NEVER fire!
  for (let i = 0; i < 5; i++) {
    created.tower.lastBoostAt = 0;
    const b = engine.boostTower(alice.id);
    assert.strictEqual(b.ok, true);
    assert.strictEqual(b.flashed, false);
  }
  engine.tick(Date.now() + 60000);
  assert.strictEqual(flashes.length, 0);

  // Secrecy check: Alice sees her own pattern; Bob does NOT
  const aliceSnap = engine.getSnapshotFor(alice.id);
  const bobSnap = engine.getSnapshotFor(bob.id);
  assert.deepStrictEqual(aliceSnap.towers[0].pattern, secret);
  assert.strictEqual(bobSnap.towers[0].pattern, null);

  // Wrong guess by Bob triggers 6s lockout
  const wrongAttempt = engine.attemptCap(bob.id, created.tower.id, [3, 8, 1, 6, 5, 0]);
  assert.strictEqual(wrongAttempt.ok, true);
  assert.strictEqual(wrongAttempt.capped, false);
  assert.strictEqual(wrongAttempt.cooldownMs, 6000);

  // Immediate retry during 15s lockout is blocked
  const lockedAttempt = engine.attemptCap(bob.id, created.tower.id, secret);
  assert.strictEqual(lockedAttempt.ok, false);

  // Once 15s lockout expires, Bob can immediately retry (no flash required!)
  const cdEntry = engine.capCooldowns.get(`${bob.id}:${created.tower.id}`);
  cdEntry.expiresAt = Date.now() - 1000;
  const capRes = engine.attemptCap(bob.id, created.tower.id, secret);
  assert.strictEqual(capRes.ok, true);
  assert.strictEqual(capRes.capped, true);
  assert.ok(bob.credits >= 150 + capRes.points);
  assert.ok(alice.credits >= 150 + 15);

  // Non-owner cannot uncap Alice's tower
  assert.strictEqual(engine.uncapTower(carol.id, created.tower.id, [8, 5, 2, 1, 0, 3]).ok, false);

  // Alice pays Credits to UNCAP her tower with a brand-new 6-dot seal (still ZERO flashes!)
  const newSecret = [8, 5, 2, 1, 0, 3];
  const prevCredits = alice.credits;
  const uncapRes = engine.uncapTower(alice.id, created.tower.id, newSecret);
  assert.strictEqual(uncapRes.ok, true);
  assert.strictEqual(created.tower.status, 'active');
  assert.strictEqual(created.tower.uncapCount, 1);
  assert.deepStrictEqual(created.tower.pattern, newSecret);
  assert.strictEqual(alice.credits, prevCredits - uncapRes.cost);
  assert.strictEqual(flashes.length, 0);

  // Test 10 purchasable fancy tower tops
  assert.strictEqual(TOWER_TOPS.length, 10);
  alice.credits = 200;
  const buyPrism = engine.buyTop(alice.id, 'prism'); // 60 CR
  assert.strictEqual(buyPrism.ok, true);
  assert.strictEqual(alice.credits, 140);
  assert.strictEqual(alice.equippedTop, 'prism');
  assert.strictEqual(created.tower.topId, 'prism');

  // Cannot afford Celestial Halo (900 CR) with 140 CR
  assert.strictEqual(engine.buyTop(alice.id, 'celestial').ok, false);

  // Free switch back to default and back to owned prism without charging again
  assert.strictEqual(engine.equipTop(alice.id, 'default').ok, true);
  assert.strictEqual(created.tower.topId, 'default');
  assert.strictEqual(engine.buyTop(alice.id, 'prism').ok, true);
  assert.strictEqual(alice.credits, 140);
  assert.strictEqual(created.tower.topId, 'prism');

  // Test Play-Store-ready Credit Packs: strictly increasing CR-per-dollar value!
  assert.strictEqual(CREDIT_PACKS.length, 4);
  for (let i = 1; i < CREDIT_PACKS.length; i++) {
    const prevRate = CREDIT_PACKS[i - 1].credits / CREDIT_PACKS[i - 1].priceValue;
    const curRate = CREDIT_PACKS[i].credits / CREDIT_PACKS[i].priceValue;
    assert.ok(curRate > prevRate, `Pack ${CREDIT_PACKS[i].name} must have better CR/$ than ${CREDIT_PACKS[i - 1].name}`);
  }

  const receiptToken = 'play_test_token_12345678';
  const buyCr = engine.fulfillCreditPurchase(alice.id, {
    sku: 'skycap_credits_750',
    provider: 'sandbox',
    purchaseToken: receiptToken,
  });
  assert.strictEqual(buyCr.ok, true);
  assert.strictEqual(buyCr.creditsAdded, 900);
  assert.strictEqual(alice.credits, 1040);

  // Multi-pack quantity purchase (C-01 regression test: qty 2 of 250 CR = 500 CR!)
  const buyMulti = engine.fulfillCreditPurchase(alice.id, {
    sku: 'skycap_credits_250',
    provider: 'google_play',
    purchaseToken: 'play_multi_qty_token_222',
    quantity: 2,
  });
  assert.strictEqual(buyMulti.ok, true);
  assert.strictEqual(buyMulti.quantity, 2);
  assert.strictEqual(buyMulti.creditsAdded, 500);
  assert.strictEqual(alice.credits, 1540);

  // Replaying same receipt token MUST be rejected
  const replay = engine.fulfillCreditPurchase(alice.id, {
    sku: 'skycap_credits_750',
    provider: 'sandbox',
    purchaseToken: receiptToken,
  });
  assert.strictEqual(replay.ok, false);

  console.log('3. Testing live HTTP + WebSocket multiplayer server...');
  const app = createAppServer({ port: 0, host: '127.0.0.1', dataFile: null, botsEnabled: false });
  const { port } = await app.start();

  try {
    const wsA = new WebSocket(`ws://127.0.0.1:${port}`);
    const wsB = new WebSocket(`ws://127.0.0.1:${port}`);

    const waitOpen = (ws) =>
      new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true });
        ws.addEventListener('error', reject, { once: true });
      });

    await Promise.all([waitOpen(wsA), waitOpen(wsB)]);

    const inboxA = [];
    const inboxB = [];
    wsA.addEventListener('message', (e) => inboxA.push(JSON.parse(e.data)));
    wsB.addEventListener('message', (e) => inboxB.push(JSON.parse(e.data)));

    const waitForMsg = (inbox, predicate, timeoutMs = 3000) =>
      new Promise((resolve, reject) => {
        const start = Date.now();
        const check = () => {
          const found = inbox.find(predicate);
          if (found) return resolve(found);
          if (Date.now() - start > timeoutMs) return reject(new Error('Timeout waiting for WS message'));
          setTimeout(check, 20);
        };
        check();
      });

    wsA.send(JSON.stringify({ type: 'join', name: 'PlayerA', color: '#38bdf8' }));
    wsB.send(JSON.stringify({ type: 'join', name: 'PlayerB', color: '#f472b6' }));
    await Promise.all([
      waitForMsg(inboxA, (m) => m.type === 'welcome'),
      waitForMsg(inboxB, (m) => m.type === 'welcome'),
    ]);

    const hardPattern = [2, 3, 8, 1, 6, 5, 0];
    wsA.send(JSON.stringify({ type: 'create_tower', pattern: hardPattern }));
    const createAck = await waitForMsg(inboxA, (m) => m.type === 'action_result' && m.action === 'create_tower');
    assert.strictEqual(createAck.ok, true);

    // Wait briefly and confirm PlayerB NEVER received a seal_flash
    await new Promise((r) => setTimeout(r, 150));
    assert.strictEqual(inboxB.some((m) => m.type === 'seal_flash'), false);

    // PlayerB enters the exact passcode to cap PlayerA's tower
    wsB.send(
      JSON.stringify({
        type: 'attempt_cap',
        towerId: createAck.towerId,
        pattern: hardPattern,
      })
    );
    const capBroadcastA = await waitForMsg(inboxA, (m) => m.type === 'tower_capped');
    assert.strictEqual(capBroadcastA.data.cappedByName, 'PlayerB');

    // PlayerA pays Credits over WebSocket to UNCAP with a fresh pattern
    wsA.send(
      JSON.stringify({
        type: 'uncap_tower',
        towerId: createAck.towerId,
        pattern: [6, 1, 8, 3, 2, 7],
      })
    );
    const uncapBroadcastB = await waitForMsg(inboxB, (m) => m.type === 'tower_uncapped');
    assert.strictEqual(uncapBroadcastB.data.ownerName, 'PlayerA');
    assert.strictEqual(inboxB.some((m) => m.type === 'seal_flash'), false);

    // PlayerB buys a fancy tower top over WebSocket!
    wsB.send(JSON.stringify({ type: 'buy_top', topId: 'prism' }));
    const topEventA = await waitForMsg(inboxA, (m) => m.type === 'top_equipped');
    assert.strictEqual(topEventA.data.topId, 'prism');
    assert.strictEqual(topEventA.data.purchased, true);

    // PlayerA purchases 2x Starter Pack over WebSocket (500 CR)!
    wsA.send(
      JSON.stringify({
        type: 'purchase_credits',
        sku: 'skycap_credits_250',
        provider: 'google_play',
        quantity: 2,
        purchaseToken: 'play_ws_multi_test_9999',
      })
    );
    const creditAck = await waitForMsg(inboxA, (m) => m.type === 'action_result' && m.action === 'purchase_credits');
    assert.strictEqual(creditAck.ok, true);
    assert.strictEqual(creditAck.quantity, 2);
    assert.strictEqual(creditAck.creditsAdded, 500);

    wsA.close();
    wsB.close();
  } finally {
    await app.close();
  }

  console.log('4. Testing Upstash Redis cloud persistence across simulated redeploy...');
  const mockStore = new Map();
  const mockRedis = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer test-secret-token') {
      res.writeHead(401);
      res.end('Unauthorized');
      return;
    }
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const [cmd, key, val] = JSON.parse(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (cmd === 'SET') {
        mockStore.set(key, val);
        res.end(JSON.stringify({ result: 'OK' }));
      } else if (cmd === 'GET') {
        res.end(JSON.stringify({ result: mockStore.has(key) ? mockStore.get(key) : null }));
      } else {
        res.end(JSON.stringify({ error: 'Unknown cmd' }));
      }
    });
  });

  await new Promise((r) => mockRedis.listen(0, '127.0.0.1', r));
  const redisPort = mockRedis.address().port;
  const redisUrl = `http://127.0.0.1:${redisPort}`;

  try {
    // Instance 1 creates player, tower, purchases Credits & Tower Top, then shuts down (redeploy)
    const e1 = new GameEngine({ dataFile: null, redisUrl, redisToken: 'test-secret-token' });
    await e1.init();
    assert.strictEqual(e1.getStorageMode(), 'upstash-redis');
    const p1 = e1.registerPlayer('persist_user', 'SkyKing', '#fbbf24');
    const t1 = e1.createTower(p1.id, [0, 5, 6, 1, 8, 3]);
    assert.strictEqual(t1.ok, true);
    e1.fulfillCreditPurchase(p1.id, { sku: 'skycap_credits_750', provider: 'google_play', purchaseToken: 'tok_persist_1' });
    e1.buyTop(p1.id, 'crown');
    await e1.stop();

    // Instance 2 boots fresh with ZERO local disk -> restores EVERYTHING from cloud Redis!
    const e2 = new GameEngine({ dataFile: null, redisUrl, redisToken: 'test-secret-token' });
    await e2.init();
    const restoredPlayer = e2.players.get('persist_user');
    assert.ok(restoredPlayer, 'Player should survive redeploy');
    assert.strictEqual(restoredPlayer.name, 'SkyKing');
    assert.strictEqual(restoredPlayer.equippedTop, 'crown');
    assert.ok(restoredPlayer.credits > 400);
    assert.strictEqual(e2.towers.size, 1);
    assert.strictEqual(e2.processedReceipts.has('tok_persist_1'), true);
    await e2.stop();
  } finally {
    await new Promise((r) => mockRedis.close(r));
  }

  console.log('ALL ZERO-FLASH & CLOUD PERSISTENCE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
