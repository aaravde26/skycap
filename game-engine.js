'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');

// 3x3 Android-style 9-dot grid:
// 0 1 2
// 3 4 5
// 6 7 8
const MIDPOINTS = {
  '0-2': 1, '2-0': 1,
  '0-6': 3, '6-0': 3,
  '0-8': 4, '8-0': 4,
  '1-7': 4, '7-1': 4,
  '2-6': 4, '6-2': 4,
  '2-8': 5, '8-2': 5,
  '3-5': 4, '5-3': 4,
  '6-8': 7, '8-6': 7,
};

const TOWER_STYLES = ['glass', 'deco', 'cyber', 'spire', 'brutalist'];

const PALETTE = [
  '#38bdf8', // sky cyan
  '#f472b6', // neon rose
  '#a78bfa', // electric violet
  '#34d399', // emerald mint
  '#fbbf24', // amber gold
  '#fb7185', // coral crimson
  '#22d3ee', // ice teal
  '#f97316', // sunset orange
];

const BOT_PROFILES = [
  { id: 'bot_nova', name: 'NOVA', color: '#38bdf8', style: 'cyber' },
  { id: 'bot_kairo', name: 'KAIRO', color: '#fbbf24', style: 'deco' },
  { id: 'bot_vex', name: 'VEX', color: '#f472b6', style: 'spire' },
  { id: 'bot_sora', name: 'SORA', color: '#34d399', style: 'glass' },
  { id: 'bot_mason', name: 'MASON', color: '#f97316', style: 'brutalist' },
  { id: 'bot_lyra', name: 'LYRA', color: '#a78bfa', style: 'cyber' },
];

const MIN_PATTERN_LENGTH = 6;
const MAX_PATTERN_LENGTH = 9;
const BASE_FLOOR_GROWTH_SEC = 3.6;
const BOOST_COOLDOWN_MS = 850;
const BOOSTS_PER_FLASH = 4;
const RESEAL_COOLDOWN_MS = 12000;
const CAP_FAIL_COOLDOWN_MS = 6000;
const BEACON_MIN_INTERVAL_MS = 11000;
const BEACON_MAX_INTERVAL_MS = 22000;
const STARTING_CREDITS = 150;
const AUTO_FLOOR_CREDITS = 2;
const BOOST_FLOOR_CREDITS = 6;
const FAILED_RAID_CREDITS = 15;
const MAX_FEED_ITEMS = 30;
const MAX_TOWERS = 80;

// Assortment of 10 purchasable fancy tower tops (+ free 'default' spire)
const TOWER_TOPS = [
  { id: 'prism', name: 'Neon Prism', price: 60, desc: 'Glowing crystal penthouse pyramid.' },
  { id: 'helipad', name: 'Sky Helipad', price: 100, desc: 'Cantilevered landing deck with beacons.' },
  { id: 'artdeco', name: 'Art Deco Crown', price: 150, desc: 'Stepped gold & steel sunburst arches.' },
  { id: 'garden', name: 'Sky Garden', price: 210, desc: 'Illuminated glass biodome conservatory.' },
  { id: 'observatory', name: 'Star Observatory', price: 280, desc: 'Astronomical dome sweeping a sky laser.' },
  { id: 'pagoda', name: 'Neon Pagoda', price: 360, desc: 'Twin curved cyber-pagoda lantern roofs.' },
  { id: 'tesla', name: 'Tesla Coil', price: 450, desc: 'High-voltage coils crackling with arcs.' },
  { id: 'crown', name: 'Sovereign Crown', price: 580, desc: 'Jeweled golden royal skyline diadem.' },
  { id: 'orbital', name: 'Orbital Rings', price: 720, desc: 'Dual gyroscopic rings around a levitating core.' },
  { id: 'celestial', name: 'Celestial Halo', price: 900, desc: 'Radiant golden sun-spire & starlight halo.' },
];

const TOWER_TOP_MAP = new Map(TOWER_TOPS.map((t) => [t.id, t]));

// Google Play Store-ready consumable in-app product SKUs
const CREDIT_PACKS = [
  {
    sku: 'skycap_credits_250',
    name: 'Starter Pack',
    credits: 250,
    bonus: 0,
    priceUsd: '$0.99',
    badge: null,
  },
  {
    sku: 'skycap_credits_750',
    name: 'Builder Pack',
    credits: 750,
    bonus: 150,
    priceUsd: '$2.99',
    badge: 'POPULAR',
  },
  {
    sku: 'skycap_credits_2000',
    name: 'Skyline Pack',
    credits: 2000,
    bonus: 500,
    priceUsd: '$6.99',
    badge: null,
  },
  {
    sku: 'skycap_credits_5000',
    name: 'Architect Vault',
    credits: 5000,
    bonus: 1500,
    priceUsd: '$14.99',
    badge: 'BEST VALUE',
  },
];

const CREDIT_PACK_MAP = new Map(CREDIT_PACKS.map((p) => [p.sku, p]));

function computeUncapCost(floors, uncapCount = 0) {
  const base = 80 + Math.max(1, floors) * 12;
  return Math.round((base * Math.pow(1.45, uncapCount)) / 5) * 5;
}

function randomBeaconDelayMs() {
  return BEACON_MIN_INTERVAL_MS + Math.floor(Math.random() * (BEACON_MAX_INTERVAL_MS - BEACON_MIN_INTERVAL_MS));
}

function sanitizeName(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^\w\s-]/g, '')
    .slice(0, 16)
    .trim();
  return cleaned || `Builder${Math.floor(100 + Math.random() * 900)}`;
}

function sanitizeColor(raw) {
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw)) {
    return raw;
  }
  return PALETTE[Math.floor(Math.random() * PALETTE.length)];
}

function dotCoords(d) {
  return { r: Math.floor(d / 3), c: d % 3 };
}

function segmentsIntersect(a1, a2, b1, b2) {
  if (a1 === b1 || a1 === b2 || a2 === b1 || a2 === b2) return false;
  const p1 = dotCoords(a1);
  const p2 = dotCoords(a2);
  const p3 = dotCoords(b1);
  const p4 = dotCoords(b2);
  const cross = (o, a, b) => (a.c - o.c) * (b.r - o.r) - (a.r - o.r) * (b.c - o.c);
  const d1 = cross(p3, p4, p1);
  const d2 = cross(p3, p4, p2);
  const d3 = cross(p1, p2, p3);
  const d4 = cross(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function evaluatePatternComplexity(pattern) {
  const len = pattern.length;
  let knightMoves = 0;
  let crossings = 0;

  for (let i = 1; i < len; i++) {
    const a = pattern[i - 1];
    const b = pattern[i];
    const pa = dotCoords(a);
    const pb = dotCoords(b);
    const dr = Math.abs(pa.r - pb.r);
    const dc = Math.abs(pa.c - pb.c);
    if ((dr === 2 && dc === 1) || (dr === 1 && dc === 2)) {
      knightMoves += 1;
    }
    for (let j = 1; j < i - 1; j++) {
      if (segmentsIntersect(pattern[j - 1], pattern[j], a, b)) {
        crossings += 1;
      }
    }
  }

  if (len <= 6) {
    return {
      tier: 'Swift',
      buildMultiplier: 1.24,
      flashStepMs: 145,
      knightMoves,
      crossings,
      difficultyScore: len + knightMoves * 1.5 + crossings,
    };
  }
  if (len === 7) {
    return {
      tier: 'Standard',
      buildMultiplier: 1.06,
      flashStepMs: 125,
      knightMoves,
      crossings,
      difficultyScore: len + knightMoves * 1.5 + crossings,
    };
  }
  return {
    tier: 'Fortress',
    buildMultiplier: 0.88,
    flashStepMs: 105,
    knightMoves,
    crossings,
    difficultyScore: len + knightMoves * 2 + crossings * 1.5,
  };
}

function normalizePattern(rawDots) {
  if (!Array.isArray(rawDots)) {
    return { valid: false, error: 'Pattern must be a sequence of dots.' };
  }

  const visited = new Set();
  const pattern = [];

  for (const val of rawDots) {
    const dot = Number(val);
    if (!Number.isInteger(dot) || dot < 0 || dot > 8) {
      return { valid: false, error: 'Invalid dot index in pattern.' };
    }
    if (visited.has(dot)) {
      continue;
    }

    if (pattern.length > 0) {
      const prev = pattern[pattern.length - 1];
      const mid = MIDPOINTS[`${prev}-${dot}`];
      if (mid !== undefined && !visited.has(mid)) {
        visited.add(mid);
        pattern.push(mid);
      }
    }

    visited.add(dot);
    pattern.push(dot);
  }

  if (pattern.length < MIN_PATTERN_LENGTH) {
    return {
      valid: false,
      error: `Connect at least ${MIN_PATTERN_LENGTH} dots to form a valid seal.`,
    };
  }
  if (pattern.length > MAX_PATTERN_LENGTH) {
    return { valid: false, error: 'Pattern cannot exceed 9 dots.' };
  }

  return {
    valid: true,
    pattern,
    complexity: evaluatePatternComplexity(pattern),
  };
}

function patternsEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

// Generates tricky human-grade patterns favoring knight moves, diagonals & crossing paths
function generateRandomPattern(minLen = MIN_PATTERN_LENGTH, maxLen = 8) {
  const safeMin = Math.max(MIN_PATTERN_LENGTH, minLen);
  const safeMax = Math.min(MAX_PATTERN_LENGTH, Math.max(safeMin, maxLen));
  const targetLen = safeMin + Math.floor(Math.random() * (safeMax - safeMin + 1));

  const start = Math.floor(Math.random() * 9);
  const visited = new Set([start]);
  const pattern = [start];

  let safety = 0;
  while (pattern.length < targetLen && safety < 60) {
    safety++;
    const current = pattern[pattern.length - 1];
    const pc = dotCoords(current);
    const candidates = [];

    for (let d = 0; d < 9; d++) {
      if (visited.has(d)) continue;
      const pd = dotCoords(d);
      const dr = Math.abs(pc.r - pd.r);
      const dc = Math.abs(pc.c - pd.c);

      let weight = 1;
      // Strongly favor knight moves (dr=2,dc=1 or dr=1,dc=2) & crisp diagonals (dr=1,dc=1)
      if ((dr === 2 && dc === 1) || (dr === 1 && dc === 2)) {
        weight = 6;
      } else if (dr === 1 && dc === 1) {
        weight = 4;
      } else if (dr + dc === 1) {
        weight = 1.6;
      } else {
        weight = 2.5;
      }

      // Bonus weight if this segment crosses an existing segment in the pattern
      for (let j = 1; j < pattern.length - 1; j++) {
        if (segmentsIntersect(pattern[j - 1], pattern[j], current, d)) {
          weight += 4;
          break;
        }
      }

      candidates.push({ d, weight });
    }

    if (candidates.length === 0) break;
    const totalWeight = candidates.reduce((s, c) => s + c.weight, 0);
    let r = Math.random() * totalWeight;
    let pick = candidates[0].d;
    for (const c of candidates) {
      r -= c.weight;
      if (r <= 0) {
        pick = c.d;
        break;
      }
    }

    const mid = MIDPOINTS[`${current}-${pick}`];
    if (mid !== undefined && !visited.has(mid)) {
      visited.add(mid);
      pattern.push(mid);
      if (pattern.length >= targetLen) break;
    }
    visited.add(pick);
    pattern.push(pick);
  }

  return normalizePattern(pattern).pattern;
}

class GameEngine extends EventEmitter {
  constructor(options = {}) {
    super();
    this.dataFile = options.dataFile || null;
    this.botsEnabled = options.botsEnabled !== undefined ? Boolean(options.botsEnabled) : true;
    this.players = new Map();
    this.towers = new Map();
    this.feed = [];
    this.capCooldowns = new Map(); // `${attackerId}:${towerId}` -> { expiresAt, failedAtFlashCount }
    this.processedReceipts = new Set();
    this.allowSandboxPurchases =
      options.allowSandboxPurchases !== undefined
        ? Boolean(options.allowSandboxPurchases)
        : process.env.ALLOW_SANDBOX_PURCHASES !== 'false';
    this.onlinePlayerIds = new Set();
    this._tickInterval = null;
    this._saveTimeout = null;
    this._lastTick = Date.now();
    this._lastBotThink = 0;

    this._loadState();
    this._ensureBotsInitialized();
  }

  start() {
    if (this._tickInterval) return;
    this._lastTick = Date.now();
    this._tickInterval = setInterval(() => this.tick(), 250);
    if (this._tickInterval.unref) this._tickInterval.unref();
  }

  stop() {
    if (this._tickInterval) {
      clearInterval(this._tickInterval);
      this._tickInterval = null;
    }
    if (this._saveTimeout) {
      clearTimeout(this._saveTimeout);
      this._saveTimeout = null;
    }
    this._saveStateSync();
  }

  _loadState() {
    if (!this.dataFile) return;
    try {
      if (!fs.existsSync(this.dataFile)) return;
      const raw = JSON.parse(fs.readFileSync(this.dataFile, 'utf8'));
      if (Array.isArray(raw.players)) {
        for (const p of raw.players) {
          this.players.set(p.id, {
            credits: STARTING_CREDITS,
            uncapsCount: 0,
            ownedTops: ['default'],
            equippedTop: 'default',
            ...p,
            online: false,
          });
        }
      }
      if (Array.isArray(raw.towers)) {
        const now = Date.now();
        for (const t of raw.towers) {
          if (t.status === 'active') {
            // Upgrade any legacy <6-dot active towers to the new hardcore 6-9 dot rules
            if (!Array.isArray(t.pattern) || t.pattern.length < MIN_PATTERN_LENGTH) {
              const upgraded = generateRandomPattern(6, 8);
              const comp = evaluatePatternComplexity(upgraded);
              t.pattern = upgraded;
              t.patternLength = upgraded.length;
              t.complexityTier = comp.tier;
              t.buildMultiplier = comp.buildMultiplier;
              t.flashStepMs = comp.flashStepMs;
            }
            t.nextFlashAt = now + 4000 + Math.floor(Math.random() * 10000);
            t.fragmentCursor = t.fragmentCursor || 0;
          }
          this.towers.set(t.id, t);
        }
      }
      if (Array.isArray(raw.feed)) {
        this.feed = raw.feed.slice(0, MAX_FEED_ITEMS);
      }
      if (typeof raw.botsEnabled === 'boolean') {
        this.botsEnabled = raw.botsEnabled;
      }
      if (Array.isArray(raw.processedReceipts)) {
        for (const token of raw.processedReceipts) {
          this.processedReceipts.add(token);
        }
      }
    } catch {
      // Ignore corrupt save file and start fresh
    }
  }

  _scheduleSave() {
    if (!this.dataFile || this._saveTimeout) return;
    this._saveTimeout = setTimeout(() => {
      this._saveTimeout = null;
      this._saveStateSync();
    }, 2000);
    if (this._saveTimeout.unref) this._saveTimeout.unref();
  }

  _saveStateSync() {
    if (!this.dataFile) return;
    try {
      const dir = path.dirname(this.dataFile);
      fs.mkdirSync(dir, { recursive: true });
      const payload = {
        botsEnabled: this.botsEnabled,
        players: Array.from(this.players.values()),
        towers: Array.from(this.towers.values()),
        feed: this.feed,
        processedReceipts: Array.from(this.processedReceipts).slice(-500),
      };
      fs.writeFileSync(this.dataFile, JSON.stringify(payload, null, 2), 'utf8');
    } catch {
      // Non-fatal persistence error
    }
  }

  _ensureBotsInitialized() {
    const now = Date.now();
    for (const bp of BOT_PROFILES) {
      if (!this.players.has(bp.id)) {
        this.players.set(bp.id, {
          id: bp.id,
          name: bp.name,
          color: bp.color,
          style: bp.style,
          capsCount: 0,
          capScore: 0,
          credits: STARTING_CREDITS,
          uncapsCount: 0,
          ownedTops: ['default'],
          equippedTop: 'default',
          tallestTower: 0,
          towersBuilt: 0,
          isBot: true,
          online: this.botsEnabled,
          lastSeen: now,
        });
      }
    }

    if (this.botsEnabled && this.towers.size === 0) {
      const starters = BOT_PROFILES.slice(0, 5);
      starters.forEach((bp, idx) => {
        const pattern = generateRandomPattern(6, idx < 2 ? 7 : 8);
        const res = this.createTower(bp.id, pattern, {
          initialFloors: 5 + idx * 4,
          silent: true,
        });
        if (res.ok && idx === 4) {
          const tower = this.towers.get(res.tower.id);
          tower.status = 'capped';
          tower.cappedById = BOT_PROFILES[0].id;
          tower.cappedByName = BOT_PROFILES[0].name;
          tower.cappedAt = now - 60000;
          tower.finalFloors = tower.floors;
          const capper = this.players.get(BOT_PROFILES[0].id);
          const bounty = 50 + tower.floors * 15 + (tower.patternLength - 5) * 20;
          capper.capsCount += 1;
          capper.capScore += bounty;
          capper.credits = (capper.credits || 0) + bounty;
        }
      });
      this._pushFeed('system', 'SKYLINE LIVE: Build the tallest tower! Seals NEVER flash — only someone who knows your exact 9-dot pattern can CAP you.');
    }
  }

  _pushFeed(type, text, meta = {}) {
    const item = {
      id: crypto.randomBytes(4).toString('hex'),
      type,
      text,
      time: Date.now(),
      ...meta,
    };
    this.feed.unshift(item);
    if (this.feed.length > MAX_FEED_ITEMS) {
      this.feed.length = MAX_FEED_ITEMS;
    }
    this.emit('feed', item);
    return item;
  }

  _allocatePlotIndex() {
    const used = new Set();
    for (const t of this.towers.values()) {
      used.add(t.plotIndex);
    }
    for (let step = 0; step < 300; step++) {
      if (step === 0) {
        if (!used.has(0)) return 0;
      } else {
        if (!used.has(step)) return step;
        if (!used.has(-step)) return -step;
      }
    }
    return this.towers.size;
  }

  _pruneOldMonumentsIfNeeded() {
    if (this.towers.size < MAX_TOWERS) return;
    const capped = Array.from(this.towers.values())
      .filter((t) => t.status === 'capped')
      .sort((a, b) => b.floors - a.floors);
    if (capped.length > 15) {
      const removable = capped.slice(12).sort((a, b) => a.cappedAt - b.cappedAt);
      if (removable[0]) {
        this.towers.delete(removable[0].id);
      }
    }
  }

  registerPlayer(rawId, rawName, rawColor) {
    const id =
      typeof rawId === 'string' && /^[a-zA-Z0-9_-]{4,40}$/.test(rawId)
        ? rawId
        : `p_${crypto.randomBytes(6).toString('hex')}`;
    const name = sanitizeName(rawName);
    const color = sanitizeColor(rawColor);
    const now = Date.now();

    let player = this.players.get(id);
    if (!player) {
      player = {
        id,
        name,
        color,
        style: TOWER_STYLES[Math.floor(Math.random() * TOWER_STYLES.length)],
        capsCount: 0,
        capScore: 0,
        credits: STARTING_CREDITS,
        uncapsCount: 0,
        ownedTops: ['default'],
        equippedTop: 'default',
        tallestTower: 0,
        towersBuilt: 0,
        isBot: false,
        online: true,
        lastSeen: now,
      };
      this.players.set(id, player);
    } else {
      player.name = name;
      player.color = color;
      if (typeof player.credits !== 'number') player.credits = STARTING_CREDITS;
      if (typeof player.uncapsCount !== 'number') player.uncapsCount = 0;
      if (!Array.isArray(player.ownedTops)) player.ownedTops = ['default'];
      if (!player.equippedTop) player.equippedTop = 'default';
      player.online = true;
      player.lastSeen = now;
      for (const t of this.towers.values()) {
        if (t.ownerId === id && t.status === 'active') {
          t.ownerName = name;
          t.color = color;
        }
      }
    }

    this.onlinePlayerIds.add(id);
    this._scheduleSave();
    return player;
  }

  setPlayerOffline(playerId) {
    this.onlinePlayerIds.delete(playerId);
    const p = this.players.get(playerId);
    if (p) {
      p.online = false;
      p.lastSeen = Date.now();
    }
  }

  getActiveTowerForPlayer(playerId) {
    for (const t of this.towers.values()) {
      if (t.ownerId === playerId && t.status === 'active') {
        return t;
      }
    }
    return null;
  }

  createTower(playerId, rawPattern, opts = {}) {
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: 'Player not registered.' };

    const existing = this.getActiveTowerForPlayer(playerId);
    if (existing) {
      return { ok: false, error: 'You already have an active tower rising on the skyline!' };
    }

    const norm = normalizePattern(rawPattern);
    if (!norm.valid) {
      return { ok: false, error: norm.error };
    }

    this._pruneOldMonumentsIfNeeded();

    const now = Date.now();
    const initialFloors = Math.max(1, Number(opts.initialFloors) || 1);
    const tower = {
      id: `t_${crypto.randomBytes(5).toString('hex')}`,
      plotIndex: this._allocatePlotIndex(),
      ownerId: player.id,
      ownerName: player.name,
      color: player.color,
      style: player.style || TOWER_STYLES[Math.floor(Math.random() * TOWER_STYLES.length)],
      topId: player.equippedTop || 'default',
      floors: initialFloors,
      buildProgress: 0,
      status: 'active',
      pattern: norm.pattern,
      patternLength: norm.pattern.length,
      complexityTier: norm.complexity.tier,
      buildMultiplier: norm.complexity.buildMultiplier,
      flashStepMs: norm.complexity.flashStepMs,
      createdAt: now,
      lastBoostAt: 0,
      boostsSinceFlash: 0,
      lastResealAt: now,
      nextFlashAt: now + randomBeaconDelayMs(),
      fragmentCursor: 0,
      cappedById: null,
      cappedByName: null,
      cappedAt: null,
      finalFloors: null,
      uncapCount: 0,
      failedAttempts: 0,
      flashesEmitted: 0,
      isBot: Boolean(player.isBot),
    };

    this.towers.set(tower.id, tower);
    player.towersBuilt += 1;
    if (tower.floors > player.tallestTower) {
      player.tallestTower = tower.floors;
    }

    if (!opts.silent) {
      this._pushFeed('build', `${player.name} raised a new ${tower.patternLength}-dot tower!`, {
        towerId: tower.id,
      });
    }

    this._scheduleSave();
    this.emit('state_dirty');
    return { ok: true, tower };
  }

  boostTower(playerId) {
    const tower = this.getActiveTowerForPlayer(playerId);
    if (!tower) {
      return { ok: false, error: 'You do not have an active tower to build.' };
    }
    const now = Date.now();
    const elapsed = now - tower.lastBoostAt;
    if (elapsed < BOOST_COOLDOWN_MS) {
      return {
        ok: false,
        error: 'Cooling down',
        cooldownMs: BOOST_COOLDOWN_MS - elapsed,
      };
    }

    tower.lastBoostAt = now;
    tower.floors += 1;
    tower.boostsSinceFlash += 1;

    const owner = this.players.get(playerId);
    if (owner) {
      owner.credits = (owner.credits || 0) + BOOST_FLOOR_CREDITS;
      if (tower.floors > owner.tallestTower) {
        owner.tallestTower = tower.floors;
      }
    }

    this._scheduleSave();
    this.emit('tower_boosted', {
      towerId: tower.id,
      floors: tower.floors,
      ownerId: tower.ownerId,
      flashed: false,
    });
    return { ok: true, floors: tower.floors, flashed: false, nextBoostIn: BOOST_COOLDOWN_MS };
  }

  resealTower(playerId, rawPattern) {
    const tower = this.getActiveTowerForPlayer(playerId);
    if (!tower) {
      return { ok: false, error: 'No active tower to re-seal.' };
    }
    const now = Date.now();
    const elapsed = now - tower.lastResealAt;
    if (elapsed < RESEAL_COOLDOWN_MS) {
      return {
        ok: false,
        error: `Re-seal ready in ${Math.ceil((RESEAL_COOLDOWN_MS - elapsed) / 1000)}s.`,
        cooldownMs: RESEAL_COOLDOWN_MS - elapsed,
      };
    }

    const norm = normalizePattern(rawPattern);
    if (!norm.valid) {
      return { ok: false, error: norm.error };
    }

    tower.pattern = norm.pattern;
    tower.patternLength = norm.pattern.length;
    tower.complexityTier = norm.complexity.tier;
    tower.buildMultiplier = norm.complexity.buildMultiplier;
    tower.flashStepMs = norm.complexity.flashStepMs;
    tower.lastResealAt = now;
    tower.boostsSinceFlash = 0;
    tower.flashesEmitted = 0;
    tower.fragmentCursor = 0;
    tower.nextFlashAt = now + randomBeaconDelayMs();

    this._pushFeed('reseal', `${tower.ownerName} re-sealed their lock (${tower.patternLength} dots) at ${tower.floors}F!`, {
      towerId: tower.id,
    });
    this._scheduleSave();
    this.emit('state_dirty');
    return { ok: true, tower };
  }

  attemptCap(attackerId, towerId, rawPattern) {
    const attacker = this.players.get(attackerId);
    if (!attacker) return { ok: false, error: 'Player not registered.' };

    const tower = this.towers.get(towerId);
    if (!tower) return { ok: false, error: 'Tower not found.' };
    if (tower.status !== 'active') {
      return { ok: false, error: 'This tower is already permanently capped!' };
    }
    if (tower.ownerId === attackerId) {
      return { ok: false, error: 'You cannot cap your own tower!' };
    }

    const now = Date.now();
    const cdKey = `${attackerId}:${towerId}`;
    const cd = this.capCooldowns.get(cdKey);
    if (cd && now < cd.expiresAt) {
      return {
        ok: false,
        error: `Security lockout: ${Math.ceil((cd.expiresAt - now) / 1000)}s remaining.`,
        cooldownMs: cd.expiresAt - now,
      };
    }

    const norm = normalizePattern(rawPattern);
    if (!norm.valid) {
      return { ok: false, error: norm.error };
    }

    if (patternsEqual(norm.pattern, tower.pattern)) {
      tower.status = 'capped';
      tower.cappedById = attacker.id;
      tower.cappedByName = attacker.name;
      tower.cappedAt = now;
      tower.finalFloors = tower.floors;

      const points = 50 + tower.floors * 15 + (tower.patternLength - 5) * 20;
      attacker.capsCount += 1;
      attacker.capScore += points;
      attacker.credits = (attacker.credits || 0) + points;

      this._pushFeed(
        'cap',
        `${attacker.name} CAPPED ${tower.ownerName}'s ${tower.patternLength}-dot tower at ${tower.floors}F! (+${points} CR)`,
        { towerId: tower.id, attackerId: attacker.id, ownerId: tower.ownerId, floors: tower.floors, points }
      );

      this.emit('tower_capped', {
        towerId: tower.id,
        plotIndex: tower.plotIndex,
        ownerId: tower.ownerId,
        ownerName: tower.ownerName,
        cappedById: attacker.id,
        cappedByName: attacker.name,
        floors: tower.floors,
        points,
        pattern: tower.pattern,
      });

      this._scheduleSave();
      this.emit('state_dirty');
      return { ok: true, capped: true, points, floors: tower.floors };
    }

    // FAILED ATTEMPT -> 15s lockout + must wait for next flash + defense credits for owner!
    tower.failedAttempts += 1;
    const owner = this.players.get(tower.ownerId);
    if (owner) {
      owner.credits = (owner.credits || 0) + FAILED_RAID_CREDITS;
    }
    this.capCooldowns.set(cdKey, {
      expiresAt: now + CAP_FAIL_COOLDOWN_MS,
      failedAtFlashCount: tower.flashesEmitted || 0,
    });

    this.emit('cap_failed', {
      towerId: tower.id,
      ownerId: tower.ownerId,
      ownerName: tower.ownerName,
      attackerId: attacker.id,
      attackerName: attacker.name,
      cooldownMs: CAP_FAIL_COOLDOWN_MS,
      defenseCredits: FAILED_RAID_CREDITS,
    });

    return {
      ok: true,
      capped: false,
      error: 'Lock rejected! 6s security lockout.',
      cooldownMs: CAP_FAIL_COOLDOWN_MS,
    };
  }

  uncapTower(playerId, towerId, rawPattern) {
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: 'Player not registered.' };

    const tower = this.towers.get(towerId);
    if (!tower) return { ok: false, error: 'Tower not found.' };
    if (tower.status !== 'capped') {
      return { ok: false, error: 'This tower is not capped!' };
    }
    if (tower.ownerId !== playerId) {
      return { ok: false, error: 'You can only pay Credits to uncap your own capped towers.' };
    }

    const norm = normalizePattern(rawPattern);
    if (!norm.valid) {
      return { ok: false, error: norm.error };
    }

    const uncapCount = tower.uncapCount || 0;
    const cost = computeUncapCost(tower.floors, uncapCount);
    const balance = player.credits || 0;
    if (balance < cost) {
      return {
        ok: false,
        error: `Not enough Credits! Need ${cost} CR (you have ${balance} CR). Cap rival towers or build floors to earn more.`,
        cost,
        balance,
      };
    }

    // If player already started a smaller active tower, cleanly retire it so they keep 1 active tower
    const now = Date.now();
    const otherActive = this.getActiveTowerForPlayer(playerId);
    if (otherActive && otherActive.id !== tower.id) {
      otherActive.status = 'capped';
      otherActive.cappedById = playerId;
      otherActive.cappedByName = 'Retired';
      otherActive.cappedAt = now;
      otherActive.finalFloors = otherActive.floors;
    }

    player.credits = balance - cost;
    player.uncapsCount = (player.uncapsCount || 0) + 1;

    tower.status = 'active';
    tower.uncapCount = uncapCount + 1;
    tower.cappedById = null;
    tower.cappedByName = null;
    tower.cappedAt = null;
    tower.finalFloors = null;
    tower.pattern = norm.pattern;
    tower.patternLength = norm.pattern.length;
    tower.complexityTier = norm.complexity.tier;
    tower.buildMultiplier = norm.complexity.buildMultiplier;
    tower.flashStepMs = norm.complexity.flashStepMs;
    tower.lastResealAt = now;
    tower.boostsSinceFlash = 0;
    tower.flashesEmitted = 0;
    tower.fragmentCursor = 0;
    tower.nextFlashAt = now + randomBeaconDelayMs();

    // Clear old cap cooldowns against this tower since it has a fresh lock
    for (const key of Array.from(this.capCooldowns.keys())) {
      if (key.endsWith(`:${tower.id}`)) {
        this.capCooldowns.delete(key);
      }
    }

    this._pushFeed(
      'uncap',
      `${player.name} paid ${cost} CR and SHATTERED the cap on their ${tower.floors}F tower!`,
      { towerId: tower.id, cost, floors: tower.floors }
    );

    this.emit('tower_uncapped', {
      towerId: tower.id,
      plotIndex: tower.plotIndex,
      ownerId: player.id,
      ownerName: player.name,
      floors: tower.floors,
      cost,
      uncapCount: tower.uncapCount,
    });

    this._scheduleSave();
    this.emit('state_dirty');
    return { ok: true, tower, cost, remainingCredits: player.credits };
  }

  triggerSealFlash() {
    // Seals never flash publicly.
  }

  buyTop(playerId, topId) {
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: 'Player not registered.' };

    const item = TOWER_TOP_MAP.get(topId);
    if (!item) return { ok: false, error: 'Unknown tower top.' };

    if (!Array.isArray(player.ownedTops)) player.ownedTops = ['default'];
    if (player.ownedTops.includes(topId)) {
      return this.equipTop(playerId, topId);
    }

    const balance = player.credits || 0;
    if (balance < item.price) {
      return {
        ok: false,
        error: `Not enough Credits! ${item.name} costs ${item.price} CR (you have ${balance} CR).`,
      };
    }

    player.credits = balance - item.price;
    player.ownedTops.push(topId);
    player.equippedTop = topId;

    const activeTower = this.getActiveTowerForPlayer(playerId);
    if (activeTower) {
      activeTower.topId = topId;
    }

    this._pushFeed('shop', `${player.name} unlocked the ${item.name} tower top!`, {
      towerId: activeTower ? activeTower.id : null,
      topId,
    });

    this.emit('top_equipped', {
      playerId: player.id,
      towerId: activeTower ? activeTower.id : null,
      plotIndex: activeTower ? activeTower.plotIndex : null,
      floors: activeTower ? activeTower.floors : null,
      topId,
      topName: item.name,
      purchased: true,
    });

    this._scheduleSave();
    this.emit('state_dirty');
    return { ok: true, top: item, remainingCredits: player.credits, purchased: true };
  }

  equipTop(playerId, topId) {
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: 'Player not registered.' };

    if (!Array.isArray(player.ownedTops)) player.ownedTops = ['default'];
    if (topId !== 'default' && !player.ownedTops.includes(topId)) {
      return { ok: false, error: 'You do not own this tower top yet.' };
    }

    player.equippedTop = topId;
    const activeTower = this.getActiveTowerForPlayer(playerId);
    if (activeTower) {
      activeTower.topId = topId;
    }

    const item = TOWER_TOP_MAP.get(topId);
    this.emit('top_equipped', {
      playerId: player.id,
      towerId: activeTower ? activeTower.id : null,
      plotIndex: activeTower ? activeTower.plotIndex : null,
      floors: activeTower ? activeTower.floors : null,
      topId,
      topName: item ? item.name : 'Default Spire',
      purchased: false,
    });

    this._scheduleSave();
    this.emit('state_dirty');
    return { ok: true, topId, purchased: false };
  }

  fulfillCreditPurchase(playerId, { sku, provider = 'sandbox', purchaseToken = '' } = {}) {
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: 'Player not registered.' };

    const pack = CREDIT_PACK_MAP.get(sku);
    if (!pack) return { ok: false, error: 'Unknown credit pack SKU.' };

    const cleanProvider = String(provider || 'sandbox').toLowerCase();
    if (cleanProvider === 'sandbox' && !this.allowSandboxPurchases) {
      return {
        ok: false,
        error: 'Sandbox purchases are disabled in production. Use Google Play Billing.',
      };
    }

    // In production, replace this with Google Play Developer API purchases.products.get verification
    const token =
      typeof purchaseToken === 'string' && purchaseToken.trim().length >= 8
        ? purchaseToken.trim().slice(0, 128)
        : `rcpt_${crypto.randomBytes(8).toString('hex')}`;

    if (this.processedReceipts.has(token)) {
      return { ok: false, error: 'This purchase receipt has already been redeemed.' };
    }

    this.processedReceipts.add(token);
    player.credits = (player.credits || 0) + pack.credits;

    this.emit('credits_purchased', {
      playerId: player.id,
      sku: pack.sku,
      packName: pack.name,
      creditsAdded: pack.credits,
      newBalance: player.credits,
      provider: cleanProvider,
      receiptId: token,
    });

    this._scheduleSave();
    this.emit('state_dirty');
    return {
      ok: true,
      sku: pack.sku,
      packName: pack.name,
      creditsAdded: pack.credits,
      newBalance: player.credits,
      provider: cleanProvider,
      receiptId: token,
    };
  }

  setBotsEnabled(enabled) {
    this.botsEnabled = Boolean(enabled);
    for (const bp of BOT_PROFILES) {
      const p = this.players.get(bp.id);
      if (p) p.online = this.botsEnabled;
    }
    this._pushFeed('system', this.botsEnabled ? 'Skyline bots activated.' : 'Skyline bots paused (human-only mode).');
    this._scheduleSave();
    this.emit('state_dirty');
    return this.botsEnabled;
  }

  tick(now = Date.now()) {
    const dtSec = Math.min(2, Math.max(0, (now - this._lastTick) / 1000));
    this._lastTick = now;

    let changed = false;

    for (const tower of this.towers.values()) {
      if (tower.status !== 'active') continue;
      if (tower.isBot && !this.botsEnabled) continue;

      const growthPerSec = (1 / BASE_FLOOR_GROWTH_SEC) * (tower.buildMultiplier || 1);
      tower.buildProgress += dtSec * growthPerSec;
      if (tower.buildProgress >= 1) {
        const gained = Math.floor(tower.buildProgress);
        tower.buildProgress -= gained;
        tower.floors += gained;
        const owner = this.players.get(tower.ownerId);
        if (owner) {
          owner.credits = (owner.credits || 0) + gained * AUTO_FLOOR_CREDITS;
          if (tower.floors > owner.tallestTower) {
            owner.tallestTower = tower.floors;
          }
        }
        changed = true;
      }
    }

    if (this.botsEnabled && now - this._lastBotThink >= 2400) {
      this._lastBotThink = now;
      this._runBotStep(now);
      changed = true;
    }

    if (this.capCooldowns.size > 150) {
      for (const [k, cd] of this.capCooldowns.entries()) {
        if (now >= cd.expiresAt + 60000) this.capCooldowns.delete(k);
      }
    }

    if (changed) {
      this.emit('tick_update');
    }
  }

  _runBotStep() {
    const activeBotTowers = Array.from(this.towers.values()).filter(
      (t) => t.status === 'active' && t.isBot
    );

    if (activeBotTowers.length < 4) {
      const idleBots = BOT_PROFILES.filter((bp) => !this.getActiveTowerForPlayer(bp.id));
      if (idleBots.length > 0) {
        const bot = idleBots[Math.floor(Math.random() * idleBots.length)];
        const botPlayer = this.players.get(bot.id);
        // Check if this bot has a tall capped monument it can afford to uncap!
        const myCapped = Array.from(this.towers.values())
          .filter((t) => t.ownerId === bot.id && t.status === 'capped' && t.floors >= 12)
          .sort((a, b) => b.floors - a.floors);
        const maxLen = Math.random() < 0.35 ? 6 : Math.random() < 0.7 ? 7 : 9;
        const pattern = generateRandomPattern(6, maxLen);

        if (
          myCapped[0] &&
          botPlayer &&
          (botPlayer.credits || 0) >= computeUncapCost(myCapped[0].floors, myCapped[0].uncapCount || 0) &&
          Math.random() < 0.55
        ) {
          this.uncapTower(bot.id, myCapped[0].id, pattern);
        } else {
          this.createTower(bot.id, pattern);
        }
      }
    }

    if (activeBotTowers.length > 0 && Math.random() < 0.5) {
      const t = activeBotTowers[Math.floor(Math.random() * activeBotTowers.length)];
      this.boostTower(t.ownerId);
    }

    // Bots occasionally buy a fancy tower top when they have spare credits!
    if (activeBotTowers.length > 0 && Math.random() < 0.12) {
      const t = activeBotTowers[Math.floor(Math.random() * activeBotTowers.length)];
      const bp = this.players.get(t.ownerId);
      if (bp) {
        const owned = Array.isArray(bp.ownedTops) ? bp.ownedTops : ['default'];
        const affordable = TOWER_TOPS.filter((top) => !owned.includes(top.id) && (bp.credits || 0) >= top.price + 60);
        if (affordable.length > 0) {
          const pick = affordable[Math.floor(Math.random() * affordable.length)];
          this.buyTop(bp.id, pick.id);
        }
      }
    }

    if (Math.random() < 0.2) {
      const activeAll = Array.from(this.towers.values()).filter((t) => t.status === 'active');
      if (activeAll.length >= 2) {
        const bot = BOT_PROFILES[Math.floor(Math.random() * BOT_PROFILES.length)];
        const targets = activeAll.filter((t) => t.ownerId !== bot.id && t.floors >= 10);
        if (targets.length > 0) {
          targets.sort((a, b) => b.floors - a.floors);
          const target = targets[Math.random() < 0.65 ? 0 : Math.floor(Math.random() * targets.length)];
          // Rare lucky crack against tall towers (bots never magically know seals right away)
          const baseChance = target.patternLength <= 6 ? 0.04 : target.patternLength === 7 ? 0.02 : 0.01;
          const crackChance = target.floors >= 18 ? (target.isBot ? baseChance * 1.5 : baseChance * 0.45) : 0;
          const guess =
            Math.random() < crackChance ? [...target.pattern] : generateRandomPattern(6, target.patternLength);
          this.attemptCap(bot.id, target.id, guess);
        }
      }
    }
  }

  getPublicTower(tower, viewerId) {
    const isOwner = tower.ownerId === viewerId;
    const cd = viewerId ? this.capCooldowns.get(`${viewerId}:${tower.id}`) : null;
    const now = Date.now();
    const lockoutRemainingMs = cd ? Math.max(0, cd.expiresAt - now) : 0;

    return {
      id: tower.id,
      plotIndex: tower.plotIndex,
      ownerId: tower.ownerId,
      ownerName: tower.ownerName,
      color: tower.color,
      style: tower.style,
      topId: tower.topId || 'default',
      floors: tower.floors,
      buildProgress: Number(tower.buildProgress.toFixed(3)),
      status: tower.status,
      patternLength: tower.patternLength,
      complexityTier: tower.complexityTier,
      buildMultiplier: tower.buildMultiplier,
      flashStepMs: tower.flashStepMs,
      createdAt: tower.createdAt,
      boostsSinceFlash: isOwner ? tower.boostsSinceFlash : null,
      boostsPerFlash: BOOSTS_PER_FLASH,
      // Never expose predictable flash timer to rivals!
      resealReadyAt: isOwner ? tower.lastResealAt + RESEAL_COOLDOWN_MS : null,
      cappedById: tower.cappedById,
      cappedByName: tower.cappedByName,
      cappedAt: tower.cappedAt,
      finalFloors: tower.finalFloors,
      uncapCount: tower.uncapCount || 0,
      uncapCost: computeUncapCost(tower.floors, tower.uncapCount || 0),
      failedAttempts: tower.failedAttempts,
      flashesEmitted: tower.flashesEmitted || 0,
      lockoutRemainingMs,
      isBot: tower.isBot,
      pattern: isOwner || tower.status === 'capped' ? tower.pattern : null,
    };
  }

  getSnapshotFor(viewerId) {
    const towers = Array.from(this.towers.values())
      .sort((a, b) => a.plotIndex - b.plotIndex)
      .map((t) => this.getPublicTower(t, viewerId));

    const tallestTowers = Array.from(this.towers.values())
      .sort((a, b) => b.floors - a.floors)
      .slice(0, 10)
      .map((t) => ({
        id: t.id,
        ownerName: t.ownerName,
        color: t.color,
        floors: t.floors,
        status: t.status,
        cappedByName: t.cappedByName,
        patternLength: t.patternLength,
      }));

    const topCappers = Array.from(this.players.values())
      .filter((p) => p.capsCount > 0 || p.capScore > 0)
      .sort((a, b) => b.capScore - a.capScore || b.capsCount - a.capsCount)
      .slice(0, 10)
      .map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        capsCount: p.capsCount,
        capScore: p.capScore,
        isBot: p.isBot,
      }));

    const onlineHumans = this.onlinePlayerIds.size;
    const onlineBots = this.botsEnabled ? BOT_PROFILES.length : 0;

    return {
      serverTime: Date.now(),
      botsEnabled: this.botsEnabled,
      onlineCount: onlineHumans + onlineBots,
      onlineHumans,
      towers,
      towerTops: TOWER_TOPS,
      creditPacks: CREDIT_PACKS,
      allowSandboxPurchases: this.allowSandboxPurchases,
      leaderboard: {
        tallestTowers,
        topCappers,
      },
      feed: this.feed.slice(0, 18),
      me: viewerId ? this.players.get(viewerId) || null : null,
    };
  }
}

module.exports = {
  GameEngine,
  normalizePattern,
  patternsEqual,
  evaluatePatternComplexity,
  generateRandomPattern,
  MIN_PATTERN_LENGTH,
  CAP_FAIL_COOLDOWN_MS,
  STARTING_CREDITS,
  TOWER_TOPS,
  CREDIT_PACKS,
  computeUncapCost,
  MIDPOINTS,
  PALETTE,
};
