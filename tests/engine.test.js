'use strict';

const assert = require('assert');
const http = require('http');
const {
  GameEngine,
  normalizePattern,
  patternsEqual,
  MIN_PATTERN_LENGTH,
  CAP_FAIL_COOLDOWN_MS,
  CAP_TURBO_COST,
  CAP_TURBO_DURATION_MS,
  BIG_GRID_COST,
  BIG_GRID_BOUNTY_BONUS,
  TOWER_TOPS,
  CREDIT_PACKS,
  BOT_PROFILES,
  MAX_ACTIVE_TOWERS_PER_PLAYER,
  computeBotProbesNeeded,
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
  assert.strictEqual(bob.credits, 150 + capRes.points);
  // Zero passive CR from auto-floors, boosts, or failed raids!
  assert.strictEqual(alice.credits, 150);

  // Non-owner cannot uncap Alice's tower
  assert.strictEqual(engine.uncapTower(carol.id, created.tower.id, [8, 5, 2, 1, 0, 3]).ok, false);

  // Alice pays Credits to UNCAP her tower with a brand-new 6-dot seal (still ZERO flashes!)
  const newSecret = [8, 5, 2, 1, 0, 3];
  const prevCredits = alice.credits;
  const uncapRes = engine.uncapTower(alice.id, created.tower.id, newSecret);
  assert.strictEqual(uncapRes.ok, true);
  assert.strictEqual(uncapRes.cost, 50);
  assert.strictEqual(created.tower.status, 'active');
  assert.strictEqual(created.tower.uncapCount, 1);
  assert.deepStrictEqual(created.tower.pattern, newSecret);
  assert.strictEqual(alice.credits, prevCredits - 50);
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
    assert.ok(Array.isArray(creditAck.purchaseHistory) && creditAck.purchaseHistory.length === 1);
    assert.strictEqual(creditAck.purchaseHistory[0].packName, 'Starter Pack');
    assert.strictEqual(creditAck.purchaseHistory[0].newBalance, creditAck.newBalance);

    // S-02: Restore Purchases syncs account & receipt count cleanly over WebSocket
    wsA.send(JSON.stringify({ type: 'restore_purchases' }));
    const restoreAck = await waitForMsg(inboxA, (m) => m.type === 'action_result' && m.action === 'restore_purchases');
    assert.strictEqual(restoreAck.ok, true);
    assert.strictEqual(restoreAck.purchaseCount, 1);
    assert.strictEqual(restoreAck.credits, creditAck.newBalance);

    // Verify buildVersion cache-busting & live force_reload broadcast to all connected players
    const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
    const healthJson = await healthRes.json();
    assert.ok(healthJson.buildVersion && healthJson.buildVersion.length >= 8);
    const htmlRes = await fetch(`http://127.0.0.1:${port}/`);
    const htmlText = await htmlRes.text();
    assert.ok(htmlText.includes(`/app.js?v=${healthJson.buildVersion}`), 'index.html should cache-bust app.js');

    app.forceReloadAll('Test update refresh');
    const reloadA = await waitForMsg(inboxA, (m) => m.type === 'force_reload');
    const reloadB = await waitForMsg(inboxB, (m) => m.type === 'force_reload');
    assert.strictEqual(reloadA.reason, 'Test update refresh');
    assert.strictEqual(reloadB.reason, 'Test update refresh');
    // Towers & Credits remain 100% untouched!
    assert.strictEqual(app.engine.towers.size, 1);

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
    // Instance 1 creates player, tower, purchases Credits, 4x4 Mega Grid, Turbo & Tower Top, then shuts down (redeploy)
    const e1 = new GameEngine({ dataFile: null, redisUrl, redisToken: 'test-secret-token', botsEnabled: false });
    await e1.init();
    assert.strictEqual(e1.getStorageMode(), 'upstash-redis');
    const p1 = e1.registerPlayer('persist_user', 'SkyKing', '#fbbf24');
    e1.fulfillCreditPurchase(p1.id, { sku: 'skycap_credits_2000', provider: 'google_play', purchaseToken: 'tok_persist_1' });
    const unlocked = e1.unlockBigGrid(p1.id);
    assert.strictEqual(unlocked.ok, true);
    assert.strictEqual(unlocked.cost, BIG_GRID_COST);
    const t1 = e1.createTower(p1.id, [0, 3, 15, 12], { gridSize: 4 });
    assert.strictEqual(t1.ok, true);
    assert.strictEqual(t1.tower.gridSize, 4);
    assert.deepStrictEqual(t1.tower.pattern, [0, 1, 2, 3, 7, 11, 15, 14, 13, 12]);
    e1.buyTop(p1.id, 'crown');
    const turboOn = e1.activateCapTurbo(p1.id);
    assert.strictEqual(turboOn.ok, true);
    await e1.stop();

    // Instance 2 boots fresh with ZERO local disk -> restores EVERYTHING from cloud Redis!
    const e2 = new GameEngine({ dataFile: null, redisUrl, redisToken: 'test-secret-token', botsEnabled: false });
    await e2.init();
    const restoredPlayer = e2.players.get('persist_user');
    assert.ok(restoredPlayer, 'Player should survive redeploy');
    assert.strictEqual(restoredPlayer.name, 'SkyKing');
    assert.strictEqual(restoredPlayer.equippedTop, 'crown');
    assert.strictEqual(restoredPlayer.hasBigGrid, true);
    assert.ok(restoredPlayer.capTurboUntil > Date.now());
    assert.ok(restoredPlayer.credits > 1000);
    assert.strictEqual(e2.towers.size, 1);
    const restoredTower = Array.from(e2.towers.values())[0];
    assert.strictEqual(restoredTower.gridSize, 4);
    assert.strictEqual(e2.processedReceipts.has('tok_persist_1'), true);
    await e2.stop();

    // Legacy pre-migration Redis payload with inflated 16,639 CR -> one-time reset to 150 CR (preserving towers & unlocks!)
    mockStore.set(
      'skycap:world:legacy',
      JSON.stringify({
        players: [
          { id: 'inflated_p', name: 'RichPlayer', color: '#38bdf8', credits: 16639, hasBigGrid: true, equippedTop: 'crown', ownedTops: ['default', 'crown'] },
        ],
        towers: [],
        feed: [],
        processedReceipts: [],
      })
    );
    const eMig = new GameEngine({ dataFile: null, redisUrl, redisToken: 'test-secret-token', redisKey: 'skycap:world:legacy', botsEnabled: false });
    await eMig.init();
    const migratedP = eMig.players.get('inflated_p');
    assert.strictEqual(migratedP.credits, 150, 'One-time migration should reset inflated CR to 150');
    assert.strictEqual(migratedP.hasBigGrid, true, 'Migration must preserve 4x4 grid unlock');
    assert.strictEqual(migratedP.equippedTop, 'crown', 'Migration must preserve Tower Tops');
    // Subsequent purchases AFTER migration survive future redeploys!
    eMig.fulfillCreditPurchase('inflated_p', { sku: 'skycap_credits_250', provider: 'google_play', purchaseToken: 'post_mig_tok_1' });
    await eMig.stop();

    const eAfter = new GameEngine({ dataFile: null, redisUrl, redisToken: 'test-secret-token', redisKey: 'skycap:world:legacy', botsEnabled: false });
    await eAfter.init();
    assert.strictEqual(eAfter.players.get('inflated_p').credits, 400, 'Post-migration CR must never be reset again');
    await eAfter.stop();
  } finally {
    await new Promise((r) => mockRedis.close(r));
  }

  console.log('5. Testing 1-Minute Cap Turbo (0s lockout) & 500 CR 4x4 Mega Grid...');
  assert.strictEqual(BIG_GRID_COST, 500);
  assert.strictEqual(CAP_TURBO_DURATION_MS, 60000);

  // 4x4 midpoint expansion: corner-to-corner diagonal 0 -> 15 inserts 5 and 10
  const diag4 = normalizePattern([0, 15, 12, 3], 4);
  assert.strictEqual(diag4.valid, true);
  assert.strictEqual(diag4.gridSize, 4);
  assert.deepStrictEqual(diag4.pattern, [0, 5, 10, 15, 14, 13, 12, 9, 6, 3]);

  const e5 = new GameEngine({ dataFile: null, botsEnabled: false });
  const owner = e5.registerPlayer('grid_owner', 'VaultMaster', '#a78bfa');
  const raider = e5.registerPlayer('turbo_raider', 'SpeedBreaker', '#22d3ee');

  // Cannot create 4x4 tower before unlocking for 500 CR
  const blocked4 = e5.createTower(owner.id, [0, 1, 2, 3, 7, 11], { gridSize: 4 });
  assert.strictEqual(blocked4.ok, false);

  // Cannot unlock 4x4 with only 150 starter CR
  const poorUnlock = e5.unlockBigGrid(owner.id);
  assert.strictEqual(poorUnlock.ok, false);

  // Give owner 500 CR -> unlock 4x4 -> deducts exact 500 CR
  owner.credits = 650;
  const goodUnlock = e5.unlockBigGrid(owner.id);
  assert.strictEqual(goodUnlock.ok, true);
  assert.strictEqual(owner.credits, 150);
  assert.strictEqual(owner.hasBigGrid, true);

  // Create 4x4 tower (10-dot perimeter lock)
  const megaTowerRes = e5.createTower(owner.id, [0, 3, 15, 12], { gridSize: 4 });
  assert.strictEqual(megaTowerRes.ok, true);
  const megaTower = megaTowerRes.tower;
  assert.strictEqual(megaTower.gridSize, 4);
  assert.strictEqual(megaTower.patternLength, 10);

  // Raider fails without Turbo -> gets 6s lockout & owner gets 0 passive CR
  const ownerBeforeFail = owner.credits;
  const miss1 = e5.attemptCap(raider.id, megaTower.id, [0, 1, 2, 3, 7, 11]);
  assert.strictEqual(miss1.ok, true);
  assert.strictEqual(miss1.capped, false);
  assert.strictEqual(miss1.cooldownMs, CAP_FAIL_COOLDOWN_MS);
  assert.strictEqual(owner.credits, ownerBeforeFail);

  // Immediate retry without Turbo is blocked
  const blockedRetry = e5.attemptCap(raider.id, megaTower.id, [0, 1, 2, 3, 7, 11]);
  assert.strictEqual(blockedRetry.ok, false);
  assert.ok(blockedRetry.cooldownMs > 0);

  // Raider activates 1-Minute Cap Turbo (120 CR) -> clears lockout immediately!
  const raiderStartCr = raider.credits; // 150 CR
  const turboRes = e5.activateCapTurbo(raider.id);
  assert.strictEqual(turboRes.ok, true);
  assert.strictEqual(raider.credits, raiderStartCr - CAP_TURBO_COST);

  // Duplicate activation while already active is blocked (no wasted credits!)
  const dupTurbo = e5.activateCapTurbo(raider.id);
  assert.strictEqual(dupTurbo.ok, false);

  // Now rapid-fire failed guesses during Turbo have 0s lockout and don't spam owner defense credits!
  const ownerBeforeTurboSpam = owner.credits;
  const turboMiss1 = e5.attemptCap(raider.id, megaTower.id, [15, 14, 13, 12, 8, 4]);
  assert.strictEqual(turboMiss1.ok, true);
  assert.strictEqual(turboMiss1.capped, false);
  assert.strictEqual(turboMiss1.turboActive, true);
  assert.strictEqual(turboMiss1.cooldownMs, 0);

  const turboMiss2 = e5.attemptCap(raider.id, megaTower.id, [3, 2, 1, 0, 4, 8]);
  assert.strictEqual(turboMiss2.ok, true);
  assert.strictEqual(turboMiss2.capped, false);
  assert.strictEqual(turboMiss2.cooldownMs, 0);
  assert.strictEqual(owner.credits, ownerBeforeTurboSpam); // Anti-farm throttle holds!

  // Immediate winning guess succeeds and awards +BIG_GRID_BOUNTY_BONUS!
  const turboWin = e5.attemptCap(raider.id, megaTower.id, [0, 3, 15, 12]);
  assert.strictEqual(turboWin.ok, true);
  assert.strictEqual(turboWin.capped, true);
  const expectedBounty = 50 + megaTower.floors * 15 + (megaTower.patternLength - 5) * 20 + BIG_GRID_BOUNTY_BONUS;
  assert.strictEqual(turboWin.points, expectedBounty);

  console.log('6. Testing Pattern-Hunter Bots (probing, Re-Seal counterplay & capping)...');
  const e6 = new GameEngine({ dataFile: null, botsEnabled: true });
  await e6.init();
  assert.strictEqual(e6.towers.size, BOT_PROFILES.length, 'All rival bots should raise towers on boot');
  assert.strictEqual(e6._serializeState().towers.length, 0, 'Bot towers should not clutter Redis saves');

  // 4x4 Mega Grid takes significantly more bot probes than 3x3 Swift
  assert.ok(
    computeBotProbesNeeded({ patternLength: 6, gridSize: 4 }) >
      computeBotProbesNeeded({ patternLength: 6, gridSize: 3 })
  );

  const victim = e6.registerPlayer('human_victim', 'SkyBuilder', '#38bdf8');
  const vTowerRes = e6.createTower(victim.id, [0, 1, 2, 5, 8, 7], { initialFloors: 14 });
  assert.strictEqual(vTowerRes.ok, true);
  const vTower = vTowerRes.tower;

  const botEvents = { failed: 0, capped: false };
  e6.on('cap_failed', (info) => {
    if (info.ownerId === victim.id && info.attackerIsBot) botEvents.failed += 1;
  });
  e6.on('tower_capped', (info) => {
    if (info.towerId === vTower.id) botEvents.capped = true;
  });

  // Brand-new tower MUST be protected during 60s grace period (no instant superpower cap!)
  e6.runBotCycle(Date.now() + 5000, { force: true, forceRaid: true });
  assert.strictEqual(botEvents.failed, 0, 'Bots must respect 60s new-tower grace period');
  assert.strictEqual(vTower.status, 'active');

  // After grace period, anti-dogpile limits raids to 1 bot per 35s per tower
  let tNow = Date.now() + 70000;
  e6.runBotCycle(tNow, { force: true, forceRaid: true, guaranteedHit: true });
  assert.strictEqual(botEvents.failed, 1, 'Anti-dogpile: only 1 bot probes a tower per 35s window');
  assert.strictEqual(vTower.status, 'active', 'Tower must survive early probes');

  // After 10 total spaced-out probes on an un-resealed 6-dot tower, a bot cracks & CAPS it!
  for (let step = 0; step < 12 && vTower.status === 'active'; step++) {
    tNow += 45000;
    e6.runBotCycle(tNow, { force: true, forceRaid: true, guaranteedHit: true });
  }
  assert.ok(botEvents.failed >= 9, 'Bots should require many probes before cracking');
  assert.strictEqual(botEvents.capped, true, 'Bots should eventually decode and CAP an un-resealed tower');
  assert.strictEqual(vTower.status, 'capped');

  // Verify Re-Seal resets bot decode progress back to 0!
  const v2 = e6.registerPlayer('human_defender', 'Defender', '#fbbf24');
  const dTowerRes = e6.createTower(v2.id, [0, 5, 6, 1, 8, 3, 2, 7], { initialFloors: 12 }); // 8-dot Fortress = 8 probes
  assert.strictEqual(dTowerRes.ok, true);
  const dTower = dTowerRes.tower;
  dTower.botDecodeProgress = 5;
  dTower.lastResealAt = 0; // allow immediate reseal in test
  const resealed = e6.resealTower(v2.id, [2, 3, 8, 1, 6, 5, 0, 4]);
  assert.strictEqual(resealed.ok, true);
  assert.strictEqual(dTower.botDecodeProgress, 0, 'Re-Sealing must reset bot decode progress to 0');

  console.log('7. Testing Multi-Tower ownership & non-retiring 50 CR uncap...');
  const e7 = new GameEngine({ dataFile: null, botsEnabled: false });
  const multi = e7.registerPlayer('multi_player', 'EmpireBuilder', '#38bdf8');
  const rival = e7.registerPlayer('multi_rival', 'RivalCap', '#fb7185');
  multi.credits = 500;

  const pat1 = [0, 1, 2, 5, 8, 7];
  const pat2 = [2, 3, 8, 1, 6, 5];
  const mt1 = e7.createTower(multi.id, pat1, { initialFloors: 20 });
  const mt2 = e7.createTower(multi.id, pat2, { initialFloors: 10 });
  assert.strictEqual(mt1.ok, true);
  assert.strictEqual(mt2.ok, true);
  assert.strictEqual(e7.getActiveTowersForPlayer(multi.id).length, 2);

  // Boost specifically tower #2 (mt2) -> only mt2 grows!
  const boost2 = e7.boostTower(multi.id, mt2.tower.id);
  assert.strictEqual(boost2.ok, true);
  assert.strictEqual(mt2.tower.floors, 11);
  assert.strictEqual(mt1.tower.floors, 20);

  // Rival caps mt1 while mt2 stays active -> Multi pays flat 50 CR to uncap mt1 -> BOTH mt1 & mt2 remain active!
  const capMt1 = e7.attemptCap(rival.id, mt1.tower.id, pat1);
  assert.strictEqual(capMt1.ok, true);
  assert.strictEqual(capMt1.capped, true);
  assert.strictEqual(mt1.tower.status, 'capped');
  assert.strictEqual(mt2.tower.status, 'active');

  const crBeforeUncap = multi.credits;
  const uncapMt1 = e7.uncapTower(multi.id, mt1.tower.id, [8, 5, 2, 1, 0, 3]);
  assert.strictEqual(uncapMt1.ok, true);
  assert.strictEqual(uncapMt1.cost, 50);
  assert.strictEqual(multi.credits, crBeforeUncap - 50);
  assert.strictEqual(mt1.tower.status, 'active');
  assert.strictEqual(mt2.tower.status, 'active', 'Other active tower must NOT be retired when uncapping!');
  assert.strictEqual(e7.getActiveTowersForPlayer(multi.id).length, 2);

  // Equipping a top applies to ALL active towers
  const buyTopRes = e7.buyTop(multi.id, 'prism');
  assert.strictEqual(buyTopRes.ok, true);
  assert.strictEqual(mt1.tower.topId, 'prism');
  assert.strictEqual(mt2.tower.topId, 'prism');

  // Verify max active tower limit (5)
  for (let i = 0; i < MAX_ACTIVE_TOWERS_PER_PLAYER - 2; i++) {
    assert.strictEqual(e7.createTower(multi.id, [0, 5, 6, 1, 8, 3]).ok, true);
  }
  assert.strictEqual(e7.getActiveTowersForPlayer(multi.id).length, MAX_ACTIVE_TOWERS_PER_PLAYER);
  assert.strictEqual(e7.createTower(multi.id, [0, 5, 6, 1, 8, 3]).ok, false);

  console.log('ALL 7 TEST SUITES PASSED!');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
