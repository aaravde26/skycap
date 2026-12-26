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

const MIN_PATTERN_LENGTH = 6;
const MAX_PATTERN_LENGTH = 9;
const DEFAULT_GRID_SIZE = 3;
const BIG_GRID_SIZE = 4;
const BIG_GRID_COST = 500;
const BIG_GRID_BOUNTY_BONUS = 150;
const CAP_TURBO_COST = 120;
const CAP_TURBO_DURATION_MS = 60000;
const BASE_FLOOR_GROWTH_SEC = 3.6;
const BOOST_COOLDOWN_MS = 850;
const BOOSTS_PER_FLASH = 4;
const RESEAL_COOLDOWN_MS = 12000;
const CAP_FAIL_COOLDOWN_MS = 6000;
const BEACON_MIN_INTERVAL_MS = 11000;
const BEACON_MAX_INTERVAL_MS = 22000;
const STARTING_CREDITS = 150;
const AUTO_FLOOR_CREDITS = 0;
const BOOST_FLOOR_CREDITS = 0;
const FAILED_RAID_CREDITS = 0;
const MAX_FEED_ITEMS = 30;
const MAX_TOWERS = 80;
const MAX_ACTIVE_TOWERS_PER_PLAYER = 5;

// Rival Pattern-Hunter Bots that build towers, probe player seals, and cap towers once decoded!
const BOT_PROFILES = [
  { id: 'bot_nova', name: 'NOVA', color: '#f472b6', style: 'cyber', topId: 'prism', initialFloors: 14 },
  { id: 'bot_kairo', name: 'KAIRO', color: '#38bdf8', style: 'glass', topId: 'observatory', initialFloors: 21 },
  { id: 'bot_vex', name: 'VEX', color: '#a78bfa', style: 'spire', topId: 'tesla', initialFloors: 11 },
  { id: 'bot_sora', name: 'SORA', color: '#34d399', style: 'deco', topId: 'garden', initialFloors: 17 },
];
const BOT_MIN_TARGET_FLOORS = 12;
const BOT_NEW_TOWER_GRACE_MS = 60000; // 60s grace after raising/re-sealing before bots probe
const BOT_TOWER_GRACE_MS = 35000; // At most 1 bot probe every 35s on the same tower (no dogpiling!)
const BOT_RAID_MIN_MS = 45000;
const BOT_RAID_MAX_MS = 90000;
const BOT_BOOST_MIN_MS = 10000;
const BOT_BOOST_MAX_MS = 22000;
const BOT_REBUILD_DELAY_MS = 30000;
const BOT_DECODE_HIT_CHANCE = 0.65; // 35% of bot probes completely miss and learn nothing

function computeBotProbesNeeded(tower) {
  const len = Math.max(MIN_PATTERN_LENGTH, Number(tower.patternLength) || MIN_PATTERN_LENGTH);
  let base = 10;
  if (len === 7) base = 15;
  else if (len === 8) base = 22;
  else if (len >= 9) base = 30;
  return sanitizeGridSize(tower.gridSize) === BIG_GRID_SIZE ? Math.round(base * 2.5) : base;
}

function generateWrongPatternFor(tower) {
  const gs = sanitizeGridSize(tower.gridSize);
  const maxDots = gs * gs;
  for (let tries = 0; tries < 10; tries++) {
    const start = Math.floor(Math.random() * maxDots);
    const visited = new Set([start]);
    const pat = [start];
    let safety = 0;
    while (pat.length < MIN_PATTERN_LENGTH && safety < 40) {
      safety++;
      const d = Math.floor(Math.random() * maxDots);
      if (visited.has(d)) continue;
      const mids = getIntermediateDots(pat[pat.length - 1], d, gs);
      for (const m of mids) {
        if (!visited.has(m)) {
          visited.add(m);
          pat.push(m);
        }
      }
      visited.add(d);
      pat.push(d);
    }
    const norm = normalizePattern(pat, gs);
    if (norm.valid && !patternsEqual(norm.pattern, tower.pattern)) {
      return norm.pattern;
    }
  }
  const fallback = gs === BIG_GRID_SIZE ? [0, 1, 2, 3, 7, 11] : [0, 1, 2, 5, 8, 7];
  if (!patternsEqual(fallback, tower.pattern)) return fallback;
  return gs === BIG_GRID_SIZE ? [15, 14, 13, 12, 8, 4] : [8, 7, 6, 3, 0, 1];
}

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
// Every larger pack strictly increases credits-per-dollar value!
const CREDIT_PACKS = [
  {
    sku: 'skycap_credits_250',
    name: 'Starter Pack',
    credits: 250,
    bonus: 0,
    priceUsd: '$0.99',
    priceValue: 0.99,
    valueTag: 'Standard rate',
    badge: null,
  },
  {
    sku: 'skycap_credits_750',
    name: 'Builder Pack',
    credits: 900,
    bonus: 150,
    priceUsd: '$2.99',
    priceValue: 2.99,
    valueTag: '+20% extra value',
    badge: 'POPULAR',
  },
  {
    sku: 'skycap_credits_2000',
    name: 'Skyline Pack',
    credits: 2400,
    bonus: 650,
    priceUsd: '$6.99',
    priceValue: 6.99,
    valueTag: '+36% extra value',
    badge: null,
  },
  {
    sku: 'skycap_credits_5000',
    name: 'Architect Vault',
    credits: 6000,
    bonus: 2250,
    priceUsd: '$14.99',
    priceValue: 14.99,
    valueTag: '+58% extra value',
    badge: 'BEST VALUE',
  },
];

const CREDIT_PACK_MAP = new Map(CREDIT_PACKS.map((p) => [p.sku, p]));

const UNCAP_FLAT_COST = 50;

function computeUncapCost() {
  return UNCAP_FLAT_COST;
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

function sanitizeGridSize(raw) {
  return Number(raw) === BIG_GRID_SIZE ? BIG_GRID_SIZE : DEFAULT_GRID_SIZE;
}

function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function dotCoords(d, gridSize = DEFAULT_GRID_SIZE) {
  return { r: Math.floor(d / gridSize), c: d % gridSize };
}

function getIntermediateDots(a, b, gridSize = DEFAULT_GRID_SIZE) {
  const pa = dotCoords(a, gridSize);
  const pb = dotCoords(b, gridSize);
  const dr = pb.r - pa.r;
  const dc = pb.c - pa.c;
  const steps = gcd(dr, dc);
  if (steps <= 1) return [];
  const mids = [];
  for (let k = 1; k < steps; k++) {
    const r = pa.r + (dr / steps) * k;
    const c = pa.c + (dc / steps) * k;
    mids.push(r * gridSize + c);
  }
  return mids;
}

function segmentsIntersect(a1, a2, b1, b2, gridSize = DEFAULT_GRID_SIZE) {
  if (a1 === b1 || a1 === b2 || a2 === b1 || a2 === b2) return false;
  const p1 = dotCoords(a1, gridSize);
  const p2 = dotCoords(a2, gridSize);
  const p3 = dotCoords(b1, gridSize);
  const p4 = dotCoords(b2, gridSize);
  const cross = (o, a, b) => (a.c - o.c) * (b.r - o.r) - (a.r - o.r) * (b.c - o.c);
  const d1 = cross(p3, p4, p1);
  const d2 = cross(p3, p4, p2);
  const d3 = cross(p1, p2, p3);
  const d4 = cross(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function evaluatePatternComplexity(pattern, gridSize = DEFAULT_GRID_SIZE) {
  const gs = sanitizeGridSize(gridSize);
  const len = pattern.length;
  let knightMoves = 0;
  let crossings = 0;

  for (let i = 1; i < len; i++) {
    const a = pattern[i - 1];
    const b = pattern[i];
    const pa = dotCoords(a, gs);
    const pb = dotCoords(b, gs);
    const dr = Math.abs(pa.r - pb.r);
    const dc = Math.abs(pa.c - pb.c);
    if ((dr === 2 && dc === 1) || (dr === 1 && dc === 2)) {
      knightMoves += 1;
    }
    for (let j = 1; j < i - 1; j++) {
      if (segmentsIntersect(pattern[j - 1], pattern[j], a, b, gs)) {
        crossings += 1;
      }
    }
  }

  if (gs === BIG_GRID_SIZE) {
    if (len <= 6) {
      return {
        tier: 'Mega Swift',
        buildMultiplier: 1.18,
        flashStepMs: 135,
        knightMoves,
        crossings,
        difficultyScore: len + 4 + knightMoves * 1.5 + crossings,
      };
    }
    if (len <= 8) {
      return {
        tier: 'Mega Standard',
        buildMultiplier: 1.04,
        flashStepMs: 120,
        knightMoves,
        crossings,
        difficultyScore: len + 5 + knightMoves * 1.5 + crossings,
      };
    }
    return {
      tier: 'Mega Fortress',
      buildMultiplier: 0.92,
      flashStepMs: 105,
      knightMoves,
      crossings,
      difficultyScore: len + 6 + knightMoves * 2 + crossings * 1.5,
    };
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

function normalizePattern(rawDots, gridSize = DEFAULT_GRID_SIZE) {
  const gs = sanitizeGridSize(gridSize);
  const maxDots = gs * gs;

  if (!Array.isArray(rawDots)) {
    return { valid: false, error: 'Pattern must be a sequence of dots.' };
  }

  const visited = new Set();
  const pattern = [];

  for (const val of rawDots) {
    const dot = Number(val);
    if (!Number.isInteger(dot) || dot < 0 || dot >= maxDots) {
      return { valid: false, error: 'Invalid dot index in pattern.' };
    }
    if (visited.has(dot)) {
      continue;
    }

    if (pattern.length > 0) {
      const prev = pattern[pattern.length - 1];
      const mids = getIntermediateDots(prev, dot, gs);
      for (const mid of mids) {
        if (!visited.has(mid)) {
          visited.add(mid);
          pattern.push(mid);
        }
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
  if (pattern.length > maxDots) {
    return { valid: false, error: `Pattern cannot exceed ${maxDots} dots.` };
  }

  return {
    valid: true,
    pattern,
    gridSize: gs,
    complexity: evaluatePatternComplexity(pattern, gs),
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
    this.redisUrl =
      options.redisUrl !== undefined
        ? options.redisUrl
        : (process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
    this.redisToken =
      options.redisToken !== undefined
        ? options.redisToken
        : (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
    this.redisKey = options.redisKey || process.env.SKYCAP_REDIS_KEY || 'skycap:world:v1';
    this.useRedis = Boolean(this.redisUrl && this.redisToken);

    this.players = new Map();
    this.towers = new Map();
    this.feed = [];
    this.capCooldowns = new Map(); // `${attackerId}:${towerId}` -> { expiresAt, failedAtFlashCount }
    this._defenseCreditCooldowns = new Map(); // `${attackerId}:${towerId}` -> nextAwardAt
    this.processedReceipts = new Set();
    this.appliedMigrations = new Set(['reset_passive_cr_v1']);
    this._needsMigrationFlush = false;
    this.botsEnabled =
      options.botsEnabled !== undefined
        ? Boolean(options.botsEnabled)
        : process.env.DISABLE_BOTS !== 'true';
    this._botSchedules = new Map();
    this.allowSandboxPurchases =
      options.allowSandboxPurchases !== undefined
        ? Boolean(options.allowSandboxPurchases)
        : process.env.ALLOW_SANDBOX_PURCHASES !== 'false';
    this.onlinePlayerIds = new Set();
    this._tickInterval = null;
    this._saveTimeout = null;
    this._cloudSavePromise = null;
    this._saveAgain = false;
    this._lastTick = Date.now();

    if (!this.useRedis) {
      this._loadStateFromFile();
      this._seedBots();
      this._ensureWelcomeFeed();
    }
  }

  getStorageMode() {
    if (this.useRedis) return 'upstash-redis';
    if (this.dataFile) return 'local-file';
    return 'memory';
  }

  async init() {
    if (this.useRedis) {
      await this._loadStateFromRedis();
    }
    if (this._needsMigrationFlush) {
      this._needsMigrationFlush = false;
      this._saveStateFileSync();
      if (this.useRedis) {
        await this._saveStateToRedis();
      }
    }
    this._seedBots();
    this._ensureWelcomeFeed();
  }

  _seedBots(now = Date.now()) {
    if (!this.botsEnabled) return;
    for (let i = 0; i < BOT_PROFILES.length; i++) {
      const prof = BOT_PROFILES[i];
      let bot = this.players.get(prof.id);
      if (!bot) {
        bot = {
          id: prof.id,
          name: prof.name,
          color: prof.color,
          style: prof.style,
          capsCount: 0,
          capScore: 0,
          credits: 400,
          uncapsCount: 0,
          ownedTops: ['default', prof.topId],
          equippedTop: prof.topId,
          hasBigGrid: false,
          capTurboUntil: 0,
          tallestTower: prof.initialFloors,
          towersBuilt: 0,
          isBot: true,
          online: true,
          lastSeen: now,
        };
        this.players.set(bot.id, bot);
      }
      if (!this.getActiveTowerForPlayer(bot.id)) {
        const pat = generateRandomPattern(6, 7);
        this.createTower(bot.id, pat, { initialFloors: prof.initialFloors, silent: true });
      }
      if (!this._botSchedules.has(bot.id)) {
        this._botSchedules.set(bot.id, {
          nextRaidAt: now + 30000 + i * 15000 + Math.floor(Math.random() * 15000),
          nextBoostAt: now + 7000 + Math.floor(Math.random() * 10000),
          nextRebuildAt: 0,
        });
      }
    }
  }

  _ensureWelcomeFeed() {
    if (this.feed.length === 0) {
      this._pushFeed('system', 'SKYLINE LIVE: Build the tallest tower! Watch out — rival Pattern-Hunter BOTS probe active towers and CAP them if you do not Re-Seal!');
    }
  }

  start() {
    if (this._tickInterval) return;
    this._lastTick = Date.now();
    this._tickInterval = setInterval(() => this.tick(), 250);
    if (this._tickInterval.unref) this._tickInterval.unref();
  }

  async stop() {
    if (this._tickInterval) {
      clearInterval(this._tickInterval);
      this._tickInterval = null;
    }
    if (this._saveTimeout) {
      clearTimeout(this._saveTimeout);
      this._saveTimeout = null;
    }
    this._saveStateFileSync();
    if (this.useRedis) {
      await this._saveStateToRedis();
    }
  }

  _serializeState() {
    return {
      players: Array.from(this.players.values()).filter((p) => !p.isBot),
      towers: Array.from(this.towers.values()).filter((t) => !t.isBot),
      feed: this.feed,
      processedReceipts: Array.from(this.processedReceipts).slice(-500),
      migrations: Array.from(this.appliedMigrations),
    };
  }

  _hydrateState(raw) {
    if (!raw || typeof raw !== 'object') return;
    this.appliedMigrations = new Set(Array.isArray(raw.migrations) ? raw.migrations : []);
    if (Array.isArray(raw.players)) {
      for (const p of raw.players) {
        if (p.isBot) continue;
        this.players.set(p.id, {
          credits: STARTING_CREDITS,
          uncapsCount: 0,
          ownedTops: ['default'],
          equippedTop: 'default',
          hasBigGrid: false,
          capTurboUntil: 0,
          purchaseHistory: [],
          ...p,
          online: false,
        });
      }
    }
    if (Array.isArray(raw.towers)) {
      for (const t of raw.towers) {
        if (t.isBot) continue;
        t.gridSize = sanitizeGridSize(t.gridSize);
        if (t.status === 'active') {
          if (!Array.isArray(t.pattern) || t.pattern.length < MIN_PATTERN_LENGTH) {
            const upgraded = generateRandomPattern(6, 8);
            const comp = evaluatePatternComplexity(upgraded, DEFAULT_GRID_SIZE);
            t.gridSize = DEFAULT_GRID_SIZE;
            t.pattern = upgraded;
            t.patternLength = upgraded.length;
            t.complexityTier = comp.tier;
            t.buildMultiplier = comp.buildMultiplier;
            t.flashStepMs = comp.flashStepMs;
          }
        }
        this.towers.set(t.id, t);
      }
    }
    if (Array.isArray(raw.feed)) {
      this.feed = raw.feed.slice(0, MAX_FEED_ITEMS);
    }
    if (Array.isArray(raw.processedReceipts)) {
      for (const token of raw.processedReceipts) {
        this.processedReceipts.add(token);
      }
    }

    // One-time economy cleanup: reset inflated passive CR balances back to standard 150 CR
    // while preserving every player's towers, Tower Tops, 4x4 grid unlocks & purchase receipts!
    if (!this.appliedMigrations.has('reset_passive_cr_v1')) {
      for (const p of this.players.values()) {
        if (!p.isBot) {
          p.credits = STARTING_CREDITS;
        }
      }
      this.appliedMigrations.add('reset_passive_cr_v1');
      this._needsMigrationFlush = true;
    }
  }

  _loadStateFromFile() {
    if (!this.dataFile) return;
    try {
      if (!fs.existsSync(this.dataFile)) return;
      const raw = JSON.parse(fs.readFileSync(this.dataFile, 'utf8'));
      this._hydrateState(raw);
    } catch {
      // Ignore corrupt save file and start fresh
    }
  }

  async _loadStateFromRedis() {
    if (!this.useRedis) return;
    try {
      const res = await fetch(this.redisUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.redisToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(['GET', this.redisKey]),
      });
      if (!res.ok) return;
      const body = await res.json();
      if (body && typeof body.result === 'string' && body.result.length > 0) {
        const raw = JSON.parse(body.result);
        this._hydrateState(raw);
      }
    } catch (err) {
      console.error('Upstash Redis load failed (falling back to empty/local state):', err.message || err);
    }
  }

  _saveStateToRedis() {
    if (!this.useRedis) return Promise.resolve();
    if (this._cloudSavePromise) {
      this._saveAgain = true;
      return this._cloudSavePromise;
    }
    this._cloudSavePromise = (async () => {
      do {
        this._saveAgain = false;
        try {
          const serialized = JSON.stringify(this._serializeState());
          const res = await fetch(this.redisUrl, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${this.redisToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(['SET', this.redisKey, serialized]),
          });
          if (!res.ok) {
            console.error('Upstash Redis save returned HTTP', res.status);
          }
        } catch (err) {
          console.error('Upstash Redis save failed:', err.message || err);
        }
      } while (this._saveAgain);
    })().finally(() => {
      this._cloudSavePromise = null;
    });
    return this._cloudSavePromise;
  }

  _scheduleSave(immediate = false) {
    if (!this.dataFile && !this.useRedis) return;
    if (immediate) {
      if (this._saveTimeout) {
        clearTimeout(this._saveTimeout);
        this._saveTimeout = null;
      }
      this._saveStateFileSync();
      if (this.useRedis) this._saveStateToRedis();
      return;
    }
    if (this._saveTimeout) return;
    this._saveTimeout = setTimeout(() => {
      this._saveTimeout = null;
      this._saveStateFileSync();
      if (this.useRedis) this._saveStateToRedis();
    }, 1800);
    if (this._saveTimeout.unref) this._saveTimeout.unref();
  }

  _saveStateFileSync() {
    if (!this.dataFile) return;
    try {
      const dir = path.dirname(this.dataFile);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.dataFile, JSON.stringify(this._serializeState(), null, 2), 'utf8');
    } catch {
      // Non-fatal persistence error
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
        hasBigGrid: false,
        capTurboUntil: 0,
        purchaseHistory: [],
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
      if (typeof player.hasBigGrid !== 'boolean') player.hasBigGrid = false;
      if (typeof player.capTurboUntil !== 'number') player.capTurboUntil = 0;
      if (!Array.isArray(player.purchaseHistory)) player.purchaseHistory = [];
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

  getActiveTowersForPlayer(playerId) {
    const out = [];
    for (const t of this.towers.values()) {
      if (t.ownerId === playerId && t.status === 'active') {
        out.push(t);
      }
    }
    return out.sort((a, b) => b.floors - a.floors || a.createdAt - b.createdAt);
  }

  getActiveTowerForPlayer(playerId, towerId = null) {
    if (towerId) {
      const exact = this.towers.get(towerId);
      if (exact && exact.ownerId === playerId && exact.status === 'active') {
        return exact;
      }
    }
    const list = this.getActiveTowersForPlayer(playerId);
    return list[0] || null;
  }

  createTower(playerId, rawPattern, opts = {}) {
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: 'Player not registered.' };

    const activeTowers = this.getActiveTowersForPlayer(playerId);
    const limit = player.isBot ? 1 : MAX_ACTIVE_TOWERS_PER_PLAYER;
    if (activeTowers.length >= limit) {
      return {
        ok: false,
        error: `Max ${limit} active tower${limit === 1 ? '' : 's'} reached! Focus your existing towers or wait for one to be capped.`,
      };
    }

    const requestedGrid = sanitizeGridSize(opts.gridSize);
    if (requestedGrid === BIG_GRID_SIZE && !player.hasBigGrid) {
      return {
        ok: false,
        error: `Unlock the 4×4 (16-dot) Mega Grid for ${BIG_GRID_COST} CR first!`,
      };
    }

    const norm = normalizePattern(rawPattern, requestedGrid);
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
      gridSize: norm.gridSize,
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
      botDecodeProgress: 0,
      flashesEmitted: 0,
      isBot: Boolean(player.isBot),
    };

    this.towers.set(tower.id, tower);
    player.towersBuilt += 1;
    if (tower.floors > player.tallestTower) {
      player.tallestTower = tower.floors;
    }

    if (!opts.silent) {
      const gridLabel = tower.gridSize === BIG_GRID_SIZE ? '4×4 Mega' : '3×3';
      this._pushFeed('build', `${player.name} raised a new ${tower.patternLength}-dot (${gridLabel}) tower!`, {
        towerId: tower.id,
      });
    }

    this._scheduleSave();
    this.emit('state_dirty');
    return { ok: true, tower };
  }

  boostTower(playerId, towerId = null) {
    const tower = this.getActiveTowerForPlayer(playerId, towerId);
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

  resealTower(playerId, rawPattern, requestedGridSize, towerId = null) {
    const player = this.players.get(playerId);
    const tower = this.getActiveTowerForPlayer(playerId, towerId);
    if (!player || !tower) {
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

    const targetGrid =
      requestedGridSize !== undefined
        ? sanitizeGridSize(requestedGridSize)
        : sanitizeGridSize(tower.gridSize);
    if (targetGrid === BIG_GRID_SIZE && !player.hasBigGrid) {
      return {
        ok: false,
        error: `Unlock the 4×4 (16-dot) Mega Grid for ${BIG_GRID_COST} CR first!`,
      };
    }

    const norm = normalizePattern(rawPattern, targetGrid);
    if (!norm.valid) {
      return { ok: false, error: norm.error };
    }

    tower.gridSize = norm.gridSize;
    tower.pattern = norm.pattern;
    tower.patternLength = norm.pattern.length;
    tower.complexityTier = norm.complexity.tier;
    tower.buildMultiplier = norm.complexity.buildMultiplier;
    tower.flashStepMs = norm.complexity.flashStepMs;
    tower.lastResealAt = now;
    tower.boostsSinceFlash = 0;
    tower.botDecodeProgress = 0;
    tower.flashesEmitted = 0;
    tower.fragmentCursor = 0;
    tower.nextFlashAt = now + randomBeaconDelayMs();

    const gridTag = tower.gridSize === BIG_GRID_SIZE ? '4×4 Mega ' : '';
    this._pushFeed('reseal', `${tower.ownerName} re-sealed their ${gridTag}lock (${tower.patternLength} dots) at ${tower.floors}F!`, {
      towerId: tower.id,
    });
    this._scheduleSave();
    this.emit('state_dirty');
    return { ok: true, tower };
  }

  attemptCap(attackerId, towerId, rawPattern, now = Date.now()) {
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

    const turboActive = now < (attacker.capTurboUntil || 0);
    const cdKey = `${attackerId}:${towerId}`;
    const cd = this.capCooldowns.get(cdKey);
    if (!turboActive && cd && now < cd.expiresAt) {
      return {
        ok: false,
        error: `Security lockout: ${Math.ceil((cd.expiresAt - now) / 1000)}s remaining.`,
        cooldownMs: cd.expiresAt - now,
      };
    }

    const towerGrid = sanitizeGridSize(tower.gridSize);
    const norm = normalizePattern(rawPattern, towerGrid);
    if (!norm.valid) {
      return { ok: false, error: norm.error };
    }

    if (patternsEqual(norm.pattern, tower.pattern)) {
      tower.status = 'capped';
      tower.cappedById = attacker.id;
      tower.cappedByName = attacker.name;
      tower.cappedAt = now;
      tower.finalFloors = tower.floors;

      const gridBonus = towerGrid === BIG_GRID_SIZE ? BIG_GRID_BOUNTY_BONUS : 0;
      const points = 50 + tower.floors * 15 + (tower.patternLength - 5) * 20 + gridBonus;
      attacker.capsCount += 1;
      attacker.capScore += points;
      attacker.credits = (attacker.credits || 0) + points;

      this._pushFeed(
        'cap',
        `${attacker.name} CAPPED ${tower.ownerName}'s ${tower.patternLength}-dot${towerGrid === BIG_GRID_SIZE ? ' 4×4' : ''} tower at ${tower.floors}F! (+${points} CR)`,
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
        gridSize: towerGrid,
        pattern: tower.pattern,
      });

      this._scheduleSave();
      this.emit('state_dirty');
      return { ok: true, capped: true, points, floors: tower.floors };
    }

    // FAILED ATTEMPT -> 6s lockout normally, or 0s instant retry during 1-min Cap Turbo!
    tower.failedAttempts += 1;
    const owner = this.players.get(tower.ownerId);
    const nextDefAward = this._defenseCreditCooldowns.get(cdKey) || 0;
    let defenseCredits = 0;
    if (owner && now >= nextDefAward) {
      owner.credits = (owner.credits || 0) + FAILED_RAID_CREDITS;
      defenseCredits = FAILED_RAID_CREDITS;
      this._defenseCreditCooldowns.set(cdKey, now + CAP_FAIL_COOLDOWN_MS);
    }

    const cooldownMs = turboActive ? 0 : CAP_FAIL_COOLDOWN_MS;
    if (!turboActive) {
      this.capCooldowns.set(cdKey, {
        expiresAt: now + CAP_FAIL_COOLDOWN_MS,
        failedAtFlashCount: tower.flashesEmitted || 0,
      });
    } else {
      this.capCooldowns.delete(cdKey);
    }

    const botProbesNeeded = computeBotProbesNeeded(tower);
    const decodePct = attacker.isBot
      ? Math.min(99, Math.round(((tower.botDecodeProgress || 0) / botProbesNeeded) * 100))
      : null;

    this.emit('cap_failed', {
      towerId: tower.id,
      ownerId: tower.ownerId,
      ownerName: tower.ownerName,
      attackerId: attacker.id,
      attackerName: attacker.name,
      attackerIsBot: Boolean(attacker.isBot),
      decodePct,
      cooldownMs,
      turboActive,
      defenseCredits,
    });

    return {
      ok: true,
      capped: false,
      turboActive,
      error: turboActive
        ? 'Lock rejected! TURBO active — retry instantly!'
        : 'Lock rejected! 6s security lockout.',
      cooldownMs,
    };
  }

  activateCapTurbo(playerId) {
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: 'Player not registered.' };

    const now = Date.now();
    const existingRem = Math.max(0, (player.capTurboUntil || 0) - now);
    if (existingRem > 0) {
      return {
        ok: false,
        error: `Cap Turbo is already active (${Math.ceil(existingRem / 1000)}s left)!`,
        turboRemainingMs: existingRem,
      };
    }

    const balance = player.credits || 0;
    if (balance < CAP_TURBO_COST) {
      return {
        ok: false,
        error: `Not enough Credits! 1-Min Cap Turbo costs ${CAP_TURBO_COST} CR (you have ${balance} CR).`,
        cost: CAP_TURBO_COST,
        balance,
      };
    }

    player.credits = balance - CAP_TURBO_COST;
    player.capTurboUntil = now + CAP_TURBO_DURATION_MS;

    // Immediately clear any active 6s lockouts for this player
    const prefix = `${playerId}:`;
    for (const key of Array.from(this.capCooldowns.keys())) {
      if (key.startsWith(prefix)) {
        this.capCooldowns.delete(key);
      }
    }

    this._pushFeed('turbo', `${player.name} activated 1-MIN CAP TURBO! (0s lockout)`, {
      playerId: player.id,
    });

    this.emit('cap_turbo_activated', {
      playerId: player.id,
      playerName: player.name,
      cost: CAP_TURBO_COST,
      durationMs: CAP_TURBO_DURATION_MS,
      capTurboUntil: player.capTurboUntil,
    });

    this._scheduleSave(true);
    this.emit('state_dirty');
    return {
      ok: true,
      cost: CAP_TURBO_COST,
      durationMs: CAP_TURBO_DURATION_MS,
      capTurboUntil: player.capTurboUntil,
      remainingCredits: player.credits,
    };
  }

  unlockBigGrid(playerId) {
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: 'Player not registered.' };

    if (player.hasBigGrid) {
      return { ok: true, alreadyOwned: true, hasBigGrid: true, remainingCredits: player.credits };
    }

    const balance = player.credits || 0;
    if (balance < BIG_GRID_COST) {
      return {
        ok: false,
        error: `Not enough Credits! 4×4 Mega Grid costs ${BIG_GRID_COST} CR (you have ${balance} CR).`,
        cost: BIG_GRID_COST,
        balance,
      };
    }

    player.credits = balance - BIG_GRID_COST;
    player.hasBigGrid = true;

    // Let owners with active towers re-seal onto the 4x4 grid right away
    const activeTowers = this.getActiveTowersForPlayer(playerId);
    for (const t of activeTowers) {
      t.lastResealAt = 0;
    }
    const activeTower = activeTowers[0] || null;

    this._pushFeed('upgrade', `${player.name} unlocked the 4×4 MEGA GRID (16 dots) for ${BIG_GRID_COST} CR!`, {
      playerId: player.id,
      towerId: activeTower ? activeTower.id : null,
    });

    this.emit('big_grid_unlocked', {
      playerId: player.id,
      playerName: player.name,
      cost: BIG_GRID_COST,
      towerId: activeTower ? activeTower.id : null,
      plotIndex: activeTower ? activeTower.plotIndex : null,
      floors: activeTower ? activeTower.floors : null,
    });

    this._scheduleSave(true);
    this.emit('state_dirty');
    return {
      ok: true,
      cost: BIG_GRID_COST,
      hasBigGrid: true,
      remainingCredits: player.credits,
    };
  }

  uncapTower(playerId, towerId, rawPattern, requestedGridSize) {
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

    const targetGrid =
      requestedGridSize !== undefined
        ? sanitizeGridSize(requestedGridSize)
        : sanitizeGridSize(tower.gridSize);
    if (targetGrid === BIG_GRID_SIZE && !player.hasBigGrid) {
      return {
        ok: false,
        error: `Unlock the 4×4 (16-dot) Mega Grid for ${BIG_GRID_COST} CR first!`,
      };
    }

    const norm = normalizePattern(rawPattern, targetGrid);
    if (!norm.valid) {
      return { ok: false, error: norm.error };
    }

    const uncapCount = tower.uncapCount || 0;
    const cost = computeUncapCost(tower.floors, uncapCount);
    const balance = player.credits || 0;
    if (balance < cost) {
      return {
        ok: false,
        error: `Not enough Credits! Need ${cost} CR (you have ${balance} CR). Cap rival towers or purchase Credits to earn more.`,
        cost,
        balance,
      };
    }

    // Multi-tower enabled: uncapping an old tower keeps ALL your other active towers rising too!
    const now = Date.now();

    player.credits = balance - cost;
    player.uncapsCount = (player.uncapsCount || 0) + 1;

    tower.status = 'active';
    tower.uncapCount = uncapCount + 1;
    tower.cappedById = null;
    tower.cappedByName = null;
    tower.cappedAt = null;
    tower.finalFloors = null;
    tower.gridSize = norm.gridSize;
    tower.pattern = norm.pattern;
    tower.patternLength = norm.pattern.length;
    tower.complexityTier = norm.complexity.tier;
    tower.buildMultiplier = norm.complexity.buildMultiplier;
    tower.flashStepMs = norm.complexity.flashStepMs;
    tower.lastResealAt = now;
    tower.boostsSinceFlash = 0;
    tower.botDecodeProgress = 0;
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

    const activeTowers = this.getActiveTowersForPlayer(playerId);
    for (const t of activeTowers) {
      t.topId = topId;
    }
    const activeTower = activeTowers[0] || null;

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
    const activeTowers = this.getActiveTowersForPlayer(playerId);
    for (const t of activeTowers) {
      t.topId = topId;
    }
    const activeTower = activeTowers[0] || null;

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

  fulfillCreditPurchase(playerId, { sku, provider = 'sandbox', purchaseToken = '', quantity = 1 } = {}) {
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

    const qty = Math.max(1, Math.min(99, Math.floor(Number(quantity) || 1)));

    // In production, replace this with Google Play Developer API purchases.products.get verification
    const token =
      typeof purchaseToken === 'string' && purchaseToken.trim().length >= 8
        ? purchaseToken.trim().slice(0, 128)
        : `rcpt_${crypto.randomBytes(8).toString('hex')}`;

    if (this.processedReceipts.has(token)) {
      return { ok: false, error: 'This purchase receipt has already been redeemed.' };
    }

    const creditsAdded = pack.credits * qty;
    this.processedReceipts.add(token);
    player.credits = (player.credits || 0) + creditsAdded;

    if (!Array.isArray(player.purchaseHistory)) player.purchaseHistory = [];
    const receiptEntry = {
      receiptId: token,
      sku: pack.sku,
      packName: pack.name,
      quantity: qty,
      creditsAdded,
      newBalance: player.credits,
      provider: cleanProvider,
      time: Date.now(),
    };
    player.purchaseHistory.unshift(receiptEntry);
    if (player.purchaseHistory.length > 10) {
      player.purchaseHistory.length = 10;
    }

    this.emit('credits_purchased', {
      playerId: player.id,
      sku: pack.sku,
      packName: pack.name,
      quantity: qty,
      creditsAdded,
      newBalance: player.credits,
      provider: cleanProvider,
      receiptId: token,
    });

    this._scheduleSave(true);
    this.emit('state_dirty');
    return {
      ok: true,
      sku: pack.sku,
      packName: pack.name,
      quantity: qty,
      creditsAdded,
      newBalance: player.credits,
      provider: cleanProvider,
      receiptId: token,
      receipt: receiptEntry,
      purchaseHistory: player.purchaseHistory,
    };
  }

  runBotCycle(now = Date.now(), opts = {}) {
    if (!this.botsEnabled) return false;
    if (!opts.force && this.onlinePlayerIds.size === 0) return false;

    let anyBotAction = false;
    const tallestHumanFloors = Array.from(this.towers.values())
      .filter((t) => !t.isBot && t.status === 'active')
      .reduce((m, t) => Math.max(m, t.floors), 0);
    const botBoostCap = Math.max(45, tallestHumanFloors + 14);

    for (const prof of BOT_PROFILES) {
      const bot = this.players.get(prof.id);
      if (!bot) continue;
      let sched = this._botSchedules.get(bot.id);
      if (!sched) {
        sched = { nextRaidAt: now + 10000, nextBoostAt: now + 6000, nextRebuildAt: 0 };
        this._botSchedules.set(bot.id, sched);
      }

      // 1. Rebuild if bot's tower was capped
      const myTower = this.getActiveTowerForPlayer(bot.id);
      if (!myTower) {
        if (!sched.nextRebuildAt) {
          sched.nextRebuildAt = now + BOT_REBUILD_DELAY_MS;
        } else if (now >= sched.nextRebuildAt) {
          sched.nextRebuildAt = 0;
          const pat = generateRandomPattern(6, 7);
          const created = this.createTower(bot.id, pat, { initialFloors: 1 });
          if (created.ok) anyBotAction = true;
        }
      } else {
        sched.nextRebuildAt = 0;
        // 2. Occasional bot boost to keep skyline race lively
        if (now >= sched.nextBoostAt) {
          sched.nextBoostAt = now + BOT_BOOST_MIN_MS + Math.floor(Math.random() * (BOT_BOOST_MAX_MS - BOT_BOOST_MIN_MS));
          if (myTower.floors < botBoostCap) {
            const boosted = this.boostTower(bot.id);
            if (boosted.ok) anyBotAction = true;
          }
        }
      }

      // 3. Pattern-Hunting Raid: probe active towers -> crack exact pattern & CAP!
      if (now >= sched.nextRaidAt || opts.forceRaid) {
        sched.nextRaidAt = now + BOT_RAID_MIN_MS + Math.floor(Math.random() * (BOT_RAID_MAX_MS - BOT_RAID_MIN_MS));

        const target = this._pickBotRaidTarget(bot.id, now, opts);
        if (!target) continue;

        target.lastBotProbeAt = now;
        const needed = computeBotProbesNeeded(target);
        const learned = opts.guaranteedHit || Math.random() < BOT_DECODE_HIT_CHANCE;
        const nextProgress = (target.botDecodeProgress || 0) + (learned ? 1 : 0);
        target.botDecodeProgress = nextProgress;

        if (nextProgress >= needed) {
          // Bot finally cracked the exact pattern after many probes -> CAP the tower!
          const res = this.attemptCap(bot.id, target.id, target.pattern, now);
          if (res.ok && res.capped) anyBotAction = true;
        } else {
          // Bot probes with a wrong guess -> alerts owner (+15 CR defense bonus)
          const wrongPat = generateWrongPatternFor(target);
          const res = this.attemptCap(bot.id, target.id, wrongPat, now);
          if (res.ok) anyBotAction = true;
        }
      }
    }

    return anyBotAction;
  }

  _pickBotRaidTarget(botId, now, opts = {}) {
    const active = Array.from(this.towers.values()).filter((t) => {
      if (t.status !== 'active' || t.ownerId === botId) return false;
      const cd = this.capCooldowns.get(`${botId}:${t.id}`);
      if (cd && now < cd.expiresAt) return false;
      if (!opts.ignoreGrace) {
        // Give brand-new or freshly re-sealed towers a 60s grace window
        const freshAnchor = Math.max(t.createdAt || 0, t.lastResealAt || 0);
        if (now - freshAnchor < BOT_NEW_TOWER_GRACE_MS) return false;
        // Anti-dogpile: at most 1 bot probe every 35s per tower across ALL bots
        if (t.lastBotProbeAt && now - t.lastBotProbeAt < BOT_TOWER_GRACE_MS) return false;
      }
      return true;
    });

    // Priority 1: Online human players' active towers >= BOT_MIN_TARGET_FLOORS
    const onlineHumanTargets = active.filter(
      (t) => !t.isBot && t.floors >= BOT_MIN_TARGET_FLOORS && this.onlinePlayerIds.has(t.ownerId)
    );
    if (onlineHumanTargets.length > 0) {
      onlineHumanTargets.sort((a, b) => (b.botDecodeProgress || 0) - (a.botDecodeProgress || 0) || b.floors - a.floors);
      return onlineHumanTargets[Math.random() < 0.7 ? 0 : Math.floor(Math.random() * onlineHumanTargets.length)];
    }

    // Priority 2: Any human active tower >= BOT_MIN_TARGET_FLOORS
    const anyHumanTargets = active.filter((t) => !t.isBot && t.floors >= BOT_MIN_TARGET_FLOORS);
    if (anyHumanTargets.length > 0) {
      return anyHumanTargets[Math.floor(Math.random() * anyHumanTargets.length)];
    }

    // Priority 3: Tall rival bot towers (>= 26F) so the skyline still shows occasional bot-vs-bot caps
    const tallBotTargets = active.filter((t) => t.isBot && t.floors >= 26);
    if (tallBotTargets.length > 0 && Math.random() < 0.35) {
      return tallBotTargets[Math.floor(Math.random() * tallBotTargets.length)];
    }
    return null;
  }

  tick(now = Date.now()) {
    const dtSec = Math.min(2, Math.max(0, (now - this._lastTick) / 1000));
    this._lastTick = now;

    let changed = false;
    let humanChanged = false;

    for (const tower of this.towers.values()) {
      if (tower.status !== 'active') continue;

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
        if (!tower.isBot) humanChanged = true;
      }
    }

    if (this.botsEnabled) {
      this.runBotCycle(now);
    }

    if (this.capCooldowns.size > 150) {
      for (const [k, cd] of this.capCooldowns.entries()) {
        if (now >= cd.expiresAt + 60000) this.capCooldowns.delete(k);
      }
    }

    if (changed) {
      if (humanChanged) this._scheduleSave();
      this.emit('tick_update');
    }
  }

  getPublicTower(tower, viewerId) {
    const isOwner = tower.ownerId === viewerId;
    const viewer = viewerId ? this.players.get(viewerId) : null;
    const cd = viewerId ? this.capCooldowns.get(`${viewerId}:${tower.id}`) : null;
    const now = Date.now();
    const viewerTurboActive = Boolean(viewer && now < (viewer.capTurboUntil || 0));
    const lockoutRemainingMs = !viewerTurboActive && cd ? Math.max(0, cd.expiresAt - now) : 0;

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
      gridSize: sanitizeGridSize(tower.gridSize),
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
      botDecodePct: isOwner
        ? Math.min(99, Math.round(((tower.botDecodeProgress || 0) / computeBotProbesNeeded(tower)) * 100))
        : 0,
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
        gridSize: sanitizeGridSize(t.gridSize),
        patternLength: t.patternLength,
        isBot: Boolean(t.isBot),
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
    const botCount = this.botsEnabled ? BOT_PROFILES.length : 0;
    const now = Date.now();
    const meRaw = viewerId ? this.players.get(viewerId) || null : null;
    const me = meRaw
      ? {
          ...meRaw,
          capTurboRemainingMs: Math.max(0, (meRaw.capTurboUntil || 0) - now),
        }
      : null;

    return {
      serverTime: now,
      onlineCount: onlineHumans + botCount,
      onlineHumans,
      botCount,
      towers,
      towerTops: TOWER_TOPS,
      creditPacks: CREDIT_PACKS,
      features: {
        capTurboCost: CAP_TURBO_COST,
        capTurboDurationMs: CAP_TURBO_DURATION_MS,
        bigGridCost: BIG_GRID_COST,
        bigGridBountyBonus: BIG_GRID_BOUNTY_BONUS,
        maxActiveTowers: MAX_ACTIVE_TOWERS_PER_PLAYER,
      },
      allowSandboxPurchases: this.allowSandboxPurchases,
      leaderboard: {
        tallestTowers,
        topCappers,
      },
      feed: this.feed.slice(0, 18),
      me,
    };
  }
}

module.exports = {
  GameEngine,
  normalizePattern,
  patternsEqual,
  evaluatePatternComplexity,
  generateRandomPattern,
  getIntermediateDots,
  MIN_PATTERN_LENGTH,
  DEFAULT_GRID_SIZE,
  BIG_GRID_SIZE,
  BIG_GRID_COST,
  BIG_GRID_BOUNTY_BONUS,
  CAP_TURBO_COST,
  CAP_TURBO_DURATION_MS,
  CAP_FAIL_COOLDOWN_MS,
  STARTING_CREDITS,
  TOWER_TOPS,
  CREDIT_PACKS,
  BOT_PROFILES,
  BOT_MIN_TARGET_FLOORS,
  computeBotProbesNeeded,
  UNCAP_FLAT_COST,
  MAX_ACTIVE_TOWERS_PER_PLAYER,
  computeUncapCost,
  MIDPOINTS,
  PALETTE,
};
