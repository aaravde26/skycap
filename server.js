'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WSServer, OPEN } = require('./ws-server');
const { GameEngine } = require('./game-engine');

const PUBLIC_DIR = path.join(__dirname, 'public');

function computeBuildVersion() {
  const hash = crypto.createHash('sha256');
  const files = ['index.html', 'style.css', 'app.js', 'billing.js'];
  for (const f of files) {
    try {
      hash.update(fs.readFileSync(path.join(PUBLIC_DIR, f)));
    } catch {
      // Ignore missing optional file
    }
  }
  if (process.env.FORCE_RELOAD_REV) {
    hash.update(String(process.env.FORCE_RELOAD_REV));
  }
  return hash.digest('hex').slice(0, 12);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function createAppServer(options = {}) {
  const port = options.port !== undefined ? options.port : Number(process.env.PORT) || 3000;
  const host = options.host || '0.0.0.0';
  const dataFile =
    options.dataFile !== undefined
      ? options.dataFile
      : path.join(__dirname, 'data', 'world.json');
  let buildVersion = options.buildVersion || computeBuildVersion();
  const adminKey =
    options.adminKey !== undefined
      ? options.adminKey
      : (process.env.ADMIN_KEY || '').trim();

  const engine = new GameEngine({
    dataFile,
    botsEnabled: options.botsEnabled,
  });

  let wss;

  function forceReloadAll(reason = 'SKYCAP updated — refreshing...') {
    buildVersion = `${buildVersion.split('-')[0]}-${Date.now().toString(36)}`;
    if (wss) {
      wss.broadcast({
        type: 'force_reload',
        buildVersion,
        reason,
      });
    }
    return buildVersion;
  }

  const httpServer = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (urlPath === '/health') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(
        JSON.stringify({
          ok: true,
          online: engine.onlinePlayerIds.size,
          towers: engine.towers.size,
          storage: engine.getStorageMode(),
          buildVersion,
          uptime: process.uptime(),
        })
      );
      return;
    }

    if (urlPath === '/admin/refresh' && req.method === 'POST') {
      const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
      if (!adminKey || auth !== adminKey) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden' }));
        return;
      }
      const nextVer = forceReloadAll('Server refreshed — reloading latest SKYCAP...');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, buildVersion: nextVer, notified: wss ? wss.clients.size : 0 }));
      return;
    }

    let relPath =
      urlPath === '/'
        ? 'index.html'
        : urlPath === '/privacy'
          ? 'privacy.html'
          : urlPath.replace(/^\/+/, '');
    const fullPath = path.resolve(PUBLIC_DIR, relPath);

    // Prevent directory traversal outside public/
    if (!fullPath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    fs.stat(fullPath, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not Found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      if (relPath === 'index.html') {
        fs.readFile(fullPath, 'utf8', (readErr, html) => {
          if (readErr) {
            res.writeHead(500, { 'Content-Type': 'text/plain' });
            res.end('Internal Error');
            return;
          }
          const busted = html
            .replace(/href="\/style\.css"/g, `href="/style.css?v=${buildVersion}"`)
            .replace(/src="\/billing\.js"/g, `src="/billing.js?v=${buildVersion}"`)
            .replace(/src="\/app\.js"/g, `src="/app.js?v=${buildVersion}"`);
          res.writeHead(200, {
            'Content-Type': MIME_TYPES['.html'],
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            Pragma: 'no-cache',
          });
          res.end(busted);
        });
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        Pragma: 'no-cache',
      });
      fs.createReadStream(fullPath).pipe(res);
    });
  });

  wss = new WSServer(httpServer);
  const clientSessions = new Map(); // WSClient -> { playerId }

  function buildSnapshotPayload(viewerId) {
    return {
      ...engine.getSnapshotFor(viewerId),
      buildVersion,
    };
  }

  let snapshotTimer = null;
  function broadcastSnapshots(immediate = false) {
    const doSend = () => {
      snapshotTimer = null;
      for (const client of wss.clients) {
        if (client.readyState !== OPEN) continue;
        const sess = clientSessions.get(client);
        const viewerId = sess ? sess.playerId : null;
        client.send({
          type: 'snapshot',
          data: buildSnapshotPayload(viewerId),
        });
      }
    };

    if (immediate) {
      if (snapshotTimer) {
        clearTimeout(snapshotTimer);
        snapshotTimer = null;
      }
      doSend();
      return;
    }

    if (!snapshotTimer) {
      snapshotTimer = setTimeout(doSend, 350);
      if (snapshotTimer.unref) snapshotTimer.unref();
    }
  }

  // Forward engine real-time events to clients
  engine.on('state_dirty', () => broadcastSnapshots(true));
  engine.on('tick_update', () => broadcastSnapshots(false));

  engine.on('tower_boosted', (info) => {
    wss.broadcast({ type: 'tower_boosted', data: info });
    broadcastSnapshots(false);
  });

  engine.on('tower_capped', (info) => {
    wss.broadcast({ type: 'tower_capped', data: info });
    broadcastSnapshots(true);
  });

  engine.on('tower_uncapped', (info) => {
    wss.broadcast({ type: 'tower_uncapped', data: info });
    broadcastSnapshots(true);
  });

  engine.on('top_equipped', (info) => {
    wss.broadcast({ type: 'top_equipped', data: info });
  });

  engine.on('cap_turbo_activated', (info) => {
    wss.broadcast({ type: 'cap_turbo_activated', data: info });
  });

  engine.on('big_grid_unlocked', (info) => {
    wss.broadcast({ type: 'big_grid_unlocked', data: info });
  });

  engine.on('cap_failed', (info) => {
    // Notify everyone for visual spark on the tower + targeted alert to owner
    for (const client of wss.clients) {
      if (client.readyState !== OPEN) continue;
      const sess = clientSessions.get(client);
      const isOwner = sess && sess.playerId === info.ownerId;
      client.send({
        type: 'cap_failed',
        data: {
          towerId: info.towerId,
          attackerName: info.attackerName,
          attackerIsBot: Boolean(info.attackerIsBot),
          decodePct: info.decodePct,
          defenseCredits: info.defenseCredits || 0,
          ownerName: info.ownerName,
          isYourTower: isOwner,
        },
      });
    }
  });

  wss.on('connection', (client) => {
    const sess = { playerId: null };
    clientSessions.set(client, sess);

    // Send an immediate read-only snapshot so spectator skyline renders right away
    client.send({
      type: 'snapshot',
      data: buildSnapshotPayload(null),
    });

    client.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'join': {
          const player = engine.registerPlayer(msg.id, msg.name, msg.color);
          sess.playerId = player.id;
          client.send({
            type: 'welcome',
            player,
            data: buildSnapshotPayload(player.id),
          });
          broadcastSnapshots(false);
          break;
        }

        case 'create_tower': {
          if (!sess.playerId) {
            client.send({ type: 'action_result', action: 'create_tower', ok: false, error: 'Join first.' });
            return;
          }
          const res = engine.createTower(sess.playerId, msg.pattern, { gridSize: msg.gridSize });
          client.send({
            type: 'action_result',
            action: 'create_tower',
            ok: res.ok,
            error: res.error,
            towerId: res.tower ? res.tower.id : null,
          });
          break;
        }

        case 'boost': {
          if (!sess.playerId) return;
          const res = engine.boostTower(sess.playerId, msg.towerId);
          client.send({
            type: 'action_result',
            action: 'boost',
            ...res,
          });
          break;
        }

        case 'reseal': {
          if (!sess.playerId) return;
          const res = engine.resealTower(sess.playerId, msg.pattern, msg.gridSize, msg.towerId);
          client.send({
            type: 'action_result',
            action: 'reseal',
            ok: res.ok,
            error: res.error,
            cooldownMs: res.cooldownMs,
          });
          break;
        }

        case 'attempt_cap': {
          if (!sess.playerId) {
            client.send({ type: 'cap_result', ok: false, error: 'Join first to cap towers.' });
            return;
          }
          const res = engine.attemptCap(sess.playerId, msg.towerId, msg.pattern);
          client.send({
            type: 'cap_result',
            towerId: msg.towerId,
            ...res,
          });
          break;
        }

        case 'uncap_tower': {
          if (!sess.playerId) {
            client.send({ type: 'action_result', action: 'uncap_tower', ok: false, error: 'Join first.' });
            return;
          }
          const res = engine.uncapTower(sess.playerId, msg.towerId, msg.pattern, msg.gridSize);
          client.send({
            type: 'action_result',
            action: 'uncap_tower',
            ok: res.ok,
            error: res.error,
            towerId: msg.towerId,
            cost: res.cost,
            remainingCredits: res.remainingCredits,
          });
          break;
        }

        case 'activate_turbo': {
          if (!sess.playerId) {
            client.send({ type: 'action_result', action: 'activate_turbo', ok: false, error: 'Join first.' });
            return;
          }
          const res = engine.activateCapTurbo(sess.playerId);
          client.send({
            type: 'action_result',
            action: 'activate_turbo',
            ...res,
          });
          break;
        }

        case 'unlock_big_grid': {
          if (!sess.playerId) {
            client.send({ type: 'action_result', action: 'unlock_big_grid', ok: false, error: 'Join first.' });
            return;
          }
          const res = engine.unlockBigGrid(sess.playerId);
          client.send({
            type: 'action_result',
            action: 'unlock_big_grid',
            ...res,
          });
          break;
        }

        case 'buy_top': {
          if (!sess.playerId) {
            client.send({ type: 'action_result', action: 'buy_top', ok: false, error: 'Join first.' });
            return;
          }
          const res = engine.buyTop(sess.playerId, msg.topId);
          client.send({
            type: 'action_result',
            action: 'buy_top',
            ...res,
            topId: msg.topId,
          });
          break;
        }

        case 'equip_top': {
          if (!sess.playerId) return;
          const res = engine.equipTop(sess.playerId, msg.topId);
          client.send({
            type: 'action_result',
            action: 'equip_top',
            ...res,
            topId: msg.topId,
          });
          break;
        }

        case 'purchase_credits': {
          if (!sess.playerId) {
            client.send({ type: 'action_result', action: 'purchase_credits', ok: false, error: 'Join first.' });
            return;
          }
          const res = engine.fulfillCreditPurchase(sess.playerId, {
            sku: msg.sku,
            provider: msg.provider,
            purchaseToken: msg.purchaseToken,
            quantity: msg.quantity,
          });
          client.send({
            type: 'action_result',
            action: 'purchase_credits',
            ...res,
          });
          break;
        }

        case 'restore_purchases': {
          if (!sess.playerId) {
            client.send({ type: 'action_result', action: 'restore_purchases', ok: false, error: 'Join first.' });
            return;
          }
          const player = engine.players.get(sess.playerId);
          client.send({
            type: 'snapshot',
            data: buildSnapshotPayload(sess.playerId),
          });
          client.send({
            type: 'action_result',
            action: 'restore_purchases',
            ok: true,
            credits: player ? player.credits : 0,
            purchaseCount: player && Array.isArray(player.purchaseHistory) ? player.purchaseHistory.length : 0,
            hasBigGrid: Boolean(player && player.hasBigGrid),
          });
          break;
        }

        case 'ping_sync': {
          client.send({ type: 'pong_sync', serverTime: Date.now(), clientTime: msg.clientTime });
          break;
        }

        default:
          break;
      }
    });

    client.on('close', () => {
      const s = clientSessions.get(client);
      clientSessions.delete(client);
      if (s && s.playerId) {
        // Check if another tab still holds this playerId
        let stillConnected = false;
        for (const other of clientSessions.values()) {
          if (other.playerId === s.playerId) {
            stillConnected = true;
            break;
          }
        }
        if (!stillConnected) {
          engine.setPlayerOffline(s.playerId);
          broadcastSnapshots(false);
        }
      }
    });
  });

  async function start() {
    await engine.init();
    engine.start();
    return new Promise((resolve) => {
      httpServer.listen(port, host, () => {
        const addr = httpServer.address();
        resolve({ port: addr.port, host: addr.address });
      });
    });
  }

  async function close() {
    if (snapshotTimer) clearTimeout(snapshotTimer);
    await engine.stop();
    wss.close();
    return new Promise((resolve) => {
      httpServer.close(() => resolve());
    });
  }

  return { httpServer, wss, engine, start, close, forceReloadAll, getBuildVersion: () => buildVersion };
}

if (require.main === module) {
  const app = createAppServer();
  app.start().then(({ port }) => {
    console.log(`SKYCAP server listening on http://localhost:${port} (storage: ${app.engine.getStorageMode()})`);
  });

  const shutdown = () => {
    app.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createAppServer };
