(() => {
  'use strict';

  const MIN_DOTS = 6;

  const PALETTE = [
    '#38bdf8', '#f472b6', '#a78bfa', '#34d399',
    '#fbbf24', '#fb7185', '#22d3ee', '#f97316',
  ];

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

  // =========================================================
  // Web Audio Synth Sound Effects (Zero external assets)
  // =========================================================
  class SoundFX {
    constructor() {
      this.enabled = true;
      this.ctx = null;
      this.notes = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98];
    }

    _ensureCtx() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    _tone(freq, duration, type = 'sine', gainPeak = 0.08, delay = 0) {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    dot(stepIdx, soft = false) {
      const freq = this.notes[stepIdx % this.notes.length];
      this._tone(freq, 0.13, 'triangle', soft ? 0.045 : 0.08);
    }

    build() {
      this._tone(196, 0.09, 'triangle', 0.09, 0);
      this._tone(392, 0.12, 'sine', 0.06, 0.03);
    }

    towerCreated() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        this._tone(f, 0.22, 'triangle', 0.07, i * 0.06);
      });
    }

    capSuccess() {
      this._tone(110, 0.35, 'sawtooth', 0.11, 0);
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
        this._tone(f, 0.45, 'triangle', 0.085, 0.04 + i * 0.05);
      });
    }

    capFail() {
      this._tone(180, 0.16, 'sawtooth', 0.08, 0);
      this._tone(135, 0.22, 'sawtooth', 0.07, 0.1);
    }

    intrusion() {
      this._tone(880, 0.1, 'square', 0.045, 0);
      this._tone(660, 0.14, 'square', 0.045, 0.12);
    }

    uncapShatter() {
      this._tone(160, 0.2, 'sawtooth', 0.08, 0);
      [440, 554.37, 659.25, 880, 1108.73].forEach((f, i) => {
        this._tone(f, 0.32, 'triangle', 0.08, 0.03 + i * 0.045);
      });
    }
  }

  const sfx = new SoundFX();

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

  function getIntermediateDots(a, b, gridSize = 3) {
    const r1 = Math.floor(a / gridSize);
    const c1 = a % gridSize;
    const r2 = Math.floor(b / gridSize);
    const c2 = b % gridSize;
    const dr = r2 - r1;
    const dc = c2 - c1;
    const steps = gcd(dr, dc);
    if (steps <= 1) return [];
    const out = [];
    for (let k = 1; k < steps; k++) {
      const r = r1 + (dr / steps) * k;
      const c = c1 + (dc / steps) * k;
      out.push(r * gridSize + c);
    }
    return out;
  }

  // =========================================================
  // Pattern Helper & Interactive 3x3 / 4x4 Dot Pad Component
  // =========================================================
  function getDotPositions(size, padRatio = 0.2, gridSize = 3) {
    const gs = gridSize === 4 ? 4 : 3;
    const effPadRatio = gs === 4 ? Math.min(padRatio, 0.145) : padRatio;
    const pad = size * effPadRatio;
    const step = (size - pad * 2) / (gs - 1);
    const pts = [];
    const total = gs * gs;
    for (let i = 0; i < total; i++) {
      pts.push({
        x: pad + (i % gs) * step,
        y: pad + Math.floor(i / gs) * step,
      });
    }
    return pts;
  }

  function renderPatternStatic(canvas, pattern, color = '#38bdf8', showNumbers = true, gridSize = 3) {
    if (!canvas) return;
    const gs = gridSize === 4 ? 4 : 3;
    const totalDots = gs * gs;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (!canvas.dataset.logicalSize) {
      const attrSize = Number(canvas.getAttribute('width')) || 180;
      canvas.dataset.logicalSize = String(Math.min(260, Math.max(120, attrSize)));
    }
    const cssSize = Number(canvas.dataset.logicalSize);
    canvas.style.width = `${cssSize}px`;
    canvas.style.height = `${cssSize}px`;
    const targetPx = Math.round(cssSize * dpr);
    if (canvas.width !== targetPx || canvas.height !== targetPx) {
      canvas.width = targetPx;
      canvas.height = targetPx;
    }
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssSize, cssSize);

    const pts = getDotPositions(cssSize, 0.22, gs);
    const r = gs === 4 ? Math.max(6.5, cssSize * 0.05) : Math.max(8, cssSize * 0.068);

    // Draw connecting lines
    if (Array.isArray(pattern) && pattern.length > 1) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2.5, cssSize * (gs === 4 ? 0.02 : 0.025));
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      pattern.forEach((d, i) => {
        const p = pts[d];
        if (!p) return;
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    // Draw dots
    const indexMap = new Map();
    if (Array.isArray(pattern)) {
      pattern.forEach((d, idx) => indexMap.set(d, idx));
    }

    for (let i = 0; i < totalDots; i++) {
      const p = pts[i];
      const seq = indexMap.get(i);
      const active = seq !== undefined;

      ctx.beginPath();
      ctx.arc(p.x, p.y, active ? r : r * 0.52, 0, Math.PI * 2);
      ctx.fillStyle = active ? (seq === 0 ? '#fbbf24' : color) : 'rgba(148, 163, 184, 0.28)';
      ctx.fill();

      if (active) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 1.35, 0, Math.PI * 2);
        ctx.strokeStyle = seq === 0 ? 'rgba(251, 191, 36, 0.55)' : `${color}66`;
        ctx.lineWidth = 2;
        ctx.stroke();

        if (showNumbers) {
          ctx.fillStyle = '#070b18';
          ctx.font = `800 ${Math.round(r * (seq >= 9 ? 0.95 : 1.12))}px Inter, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(seq + 1), p.x, p.y + 0.5);
        }
      }
    }
    ctx.restore();
  }

  class PatternPad {
    constructor(canvas, options = {}) {
      this.canvas = canvas;
      this.color = options.color || '#38bdf8';
      this.gridSize = options.gridSize === 4 ? 4 : 3;
      this.submitOnRelease = Boolean(options.submitOnRelease);
      this.showNumbers = options.showNumbers !== false;
      this.showGuide = Boolean(options.showGuide);
      this.onChange = options.onChange || (() => {});
      this.onSubmit = options.onSubmit || (() => {});

      const attrSize = Number(canvas.getAttribute('width')) || 240;
      this.logicalSize = Math.min(250, Math.max(180, attrSize));
      this.canvas.style.width = `${this.logicalSize}px`;
      this.canvas.style.height = `${this.logicalSize}px`;

      this.pattern = [];
      this.isDrawing = false;
      this.pointerPos = null;
      this.disabled = false;
      this.flashColor = null;
      this.flashUntil = 0;

      this._bindEvents();
      this.draw();
    }

    setColor(c) {
      this.color = c;
      this.draw();
    }

    setGridSize(gs) {
      const next = gs === 4 ? 4 : 3;
      if (this.gridSize !== next) {
        this.gridSize = next;
        this.pattern = [];
        this.isDrawing = false;
        this.pointerPos = null;
        this.onChange(this.pattern);
      }
      this.draw();
    }

    setDisabled(val) {
      this.disabled = Boolean(val);
      if (this.disabled) {
        this.isDrawing = false;
        this.pointerPos = null;
      }
      this.draw();
    }

    clear() {
      this.pattern = [];
      this.isDrawing = false;
      this.pointerPos = null;
      this.onChange(this.pattern);
      this.draw();
    }

    flashFeedback(type) {
      this.flashColor = type === 'error' ? '#fb7185' : '#34d399';
      this.flashUntil = performance.now() + 550;
      this.draw();
      setTimeout(() => {
        if (this.submitOnRelease) {
          this.pattern = [];
          this.onChange(this.pattern);
        }
        this.draw();
      }, 560);
    }

    _getLocalPos(e) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        size: rect.width,
      };
    }

    _hitDot(x, y, size) {
      const pts = getDotPositions(size, 0.2, this.gridSize);
      const hitRadius = size * (this.gridSize === 4 ? 0.085 : 0.115);
      for (let i = 0; i < pts.length; i++) {
        const dx = x - pts[i].x;
        const dy = y - pts[i].y;
        if (dx * dx + dy * dy <= hitRadius * hitRadius) {
          return i;
        }
      }
      return -1;
    }

    _addDot(dot) {
      if (this.pattern.includes(dot)) return false;
      if (this.pattern.length > 0) {
        const prev = this.pattern[this.pattern.length - 1];
        const mids = getIntermediateDots(prev, dot, this.gridSize);
        for (const mid of mids) {
          if (!this.pattern.includes(mid)) {
            this.pattern.push(mid);
            sfx.dot(this.pattern.length - 1);
          }
        }
      }
      this.pattern.push(dot);
      sfx.dot(this.pattern.length - 1);
      this.onChange(this.pattern);
      return true;
    }

    _bindEvents() {
      this.canvas.addEventListener('pointerdown', (e) => {
        if (this.disabled) return;
        e.preventDefault();
        this.canvas.setPointerCapture(e.pointerId);
        const pos = this._getLocalPos(e);
        this.pattern = [];
        this.isDrawing = true;
        this.pointerPos = { x: pos.x, y: pos.y };
        const dot = this._hitDot(pos.x, pos.y, pos.size);
        if (dot !== -1) this._addDot(dot);
        else this.onChange(this.pattern);
        this.draw();
      });

      this.canvas.addEventListener('pointermove', (e) => {
        if (!this.isDrawing || this.disabled) return;
        e.preventDefault();
        const pos = this._getLocalPos(e);
        this.pointerPos = { x: pos.x, y: pos.y };
        const dot = this._hitDot(pos.x, pos.y, pos.size);
        if (dot !== -1) this._addDot(dot);
        this.draw();
      });

      const finish = () => {
        if (!this.isDrawing) return;
        this.isDrawing = false;
        this.pointerPos = null;
        this.draw();
        if (this.submitOnRelease && this.pattern.length >= MIN_DOTS) {
          this.onSubmit([...this.pattern]);
        } else if (this.submitOnRelease && this.pattern.length > 0) {
          this.flashFeedback('error');
        }
      };

      this.canvas.addEventListener('pointerup', finish);
      this.canvas.addEventListener('pointercancel', finish);
    }

    draw() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const cssSize = this.logicalSize;
      const targetPx = Math.round(cssSize * dpr);
      if (this.canvas.width !== targetPx || this.canvas.height !== targetPx) {
        this.canvas.width = targetPx;
        this.canvas.height = targetPx;
      }

      const ctx = this.canvas.getContext('2d');
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssSize, cssSize);

      const gs = this.gridSize;
      const now = performance.now();
      const strokeColor = now < this.flashUntil && this.flashColor ? this.flashColor : this.color;
      const pts = getDotPositions(cssSize, 0.2, gs);
      const r = gs === 4 ? Math.max(7.5, cssSize * 0.044) : Math.max(9, cssSize * 0.056);

      // Subtle guided swipe sample on empty Create Pad for new players
      if (this.showGuide && this.pattern.length === 0 && !this.isDrawing && !this.disabled) {
        const sample = gs === 4 ? [0, 1, 5, 10, 11, 15] : [0, 1, 4, 7, 8, 5];
        ctx.save();
        ctx.strokeStyle = gs === 4 ? 'rgba(167, 139, 250, 0.28)' : 'rgba(56, 189, 248, 0.22)';
        ctx.lineWidth = 3;
        ctx.setLineDash([6, 6]);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        sample.forEach((d, idx) => {
          const p = pts[d];
          if (idx === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
        ctx.font = '700 10.5px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          gs === 4 ? 'Swipe across 6–16 dots in one stroke' : 'Swipe across 6–9 dots in one stroke',
          cssSize / 2,
          cssSize - 9
        );
        ctx.restore();
      }

      // Draw active lines
      if (this.pattern.length > 0) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = Math.max(3.5, cssSize * (gs === 4 ? 0.018 : 0.022));
        ctx.shadowColor = strokeColor;
        ctx.shadowBlur = 14;

        ctx.beginPath();
        this.pattern.forEach((d, idx) => {
          const p = pts[d];
          if (!p) return;
          if (idx === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        if (this.isDrawing && this.pointerPos) {
          ctx.lineTo(this.pointerPos.x, this.pointerPos.y);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      // Draw dots (9 for 3x3, 16 for 4x4)
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const seq = this.pattern.indexOf(i);
        const selected = seq !== -1;

        // Subtle outer socket
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 1.46, 0, Math.PI * 2);
        ctx.fillStyle = selected ? `${strokeColor}22` : 'rgba(148, 163, 184, 0.06)';
        ctx.fill();
        ctx.strokeStyle = selected ? `${strokeColor}99` : 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = selected ? 2 : 1.2;
        ctx.stroke();

        // Inner node
        ctx.beginPath();
        ctx.arc(p.x, p.y, selected ? r : r * 0.48, 0, Math.PI * 2);
        ctx.fillStyle = selected ? (seq === 0 && this.showNumbers ? '#fbbf24' : strokeColor) : '#94a3b8';
        ctx.fill();

        if (selected && this.showNumbers) {
          ctx.fillStyle = '#070b18';
          ctx.font = `800 ${Math.round(r * (seq >= 9 ? 0.92 : 1.05))}px Inter, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(seq + 1), p.x, p.y + 0.5);
        }
      }

      if (this.disabled) {
        ctx.fillStyle = 'rgba(7, 11, 24, 0.58)';
        ctx.fillRect(0, 0, cssSize, cssSize);
      }

      ctx.restore();
    }
  }

  // =========================================================
  // Live Fast Fading Comet Trail Seal Animation (No Start Hint!)
  // =========================================================
  function drawLiveSealAnimation(ctx, x, y, size, flash, nowMs) {
    const elapsed = nowMs - flash.localStartMs;
    if (elapsed < 0) return false;

    const pattern = flash.pattern;
    const stepMs = flash.stepMs || 125;
    const segCount = Math.max(1, pattern.length - 1);
    const tailSteps = 1.55; // Earlier segments vanish while later segments draw!
    const totalVisibleMs = (segCount + tailSteps + 0.35) * stepMs;
    if (elapsed > totalVisibleMs) return false;

    ctx.save();
    ctx.translate(x, y);

    const pts = getDotPositions(size, 0.2);
    const r = Math.max(3.2, size * 0.056);
    const color = flash.color || '#38bdf8';

    // Subtle 9-dot reference matrix (no start marker!)
    for (let i = 0; i < 9; i++) {
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, r * 0.48, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(148, 163, 184, 0.36)';
      ctx.fill();
    }

    // Current comet head position in segment-space [0 .. segCount]
    const headT = elapsed / stepMs;

    // Draw each segment with independent decaying comet alpha
    ctx.lineCap = 'round';
    for (let i = 0; i < segCount; i++) {
      if (headT < i) break; // Not reached yet
      const segProgress = Math.min(1, headT - i);
      const ageAfterFinish = Math.max(0, headT - (i + 1));
      const alpha = Math.max(0, 1 - ageAfterFinish / tailSteps);
      if (alpha <= 0.02) continue;

      const from = pts[pattern[i]];
      const to = pts[pattern[i + 1]];
      const tipX = from.x + (to.x - from.x) * segProgress;
      const tipY = from.y + (to.y - from.y) * segProgress;

      // Tail erodes from the start of the segment too so it truly streams like a comet
      const tailStartFrac = Math.max(0, Math.min(0.92, (headT - tailSteps - i)));
      const sx = from.x + (to.x - from.x) * tailStartFrac;
      const sy = from.y + (to.y - from.y) * tailStartFrac;
      if (tailStartFrac >= segProgress) continue;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2.6, size * 0.036);
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      // White-hot inner core on freshest part of the comet
      if (alpha > 0.45) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.2, size * 0.015);
        ctx.shadowBlur = 4;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Draw transient glowing flare on each dot ONLY while comet passes & decays (NO gold START dot!)
    for (let i = 0; i < pattern.length; i++) {
      const age = headT - i;
      if (age < 0 || age > tailSteps) continue;
      const alpha = Math.max(0, 1 - age / tailSteps);
      const p = pts[pattern[i]];

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * (1.25 - age * 0.15), 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = color;
      ctx.shadowBlur = 10;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(p.x, p.y, r * (1.75 + age * 0.35), 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }

    // Bright comet spark right at the moving tip
    if (headT >= 0 && headT <= segCount) {
      const segIdx = Math.min(segCount - 1, Math.floor(headT));
      const frac = headT - segIdx;
      const from = pts[pattern[segIdx]];
      const to = pts[pattern[segIdx + 1]];
      const cx = from.x + (to.x - from.x) * frac;
      const cy = from.y + (to.y - from.y) * frac;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.05, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = color;
      ctx.shadowBlur = 14;
      ctx.fill();
    }

    ctx.restore();
    return true;
  }

  // =========================================================
  // Main Game Client State
  // =========================================================
  const state = {
    ws: null,
    connected: false,
    joined: false,
    me: null,
    playerId: localStorage.getItem('skycap_id') || '',
    playerName: localStorage.getItem('skycap_name') || '',
    playerColor: localStorage.getItem('skycap_color') || PALETTE[0],
    serverOffsetMs: 0,

    onlineCount: 0,
    knownBuildVersion: null,
    reloadScheduled: false,
    towers: [],
    towerMap: new Map(),
    towerTops: [],
    creditPacks: [],
    features: {
      capTurboCost: 120,
      capTurboDurationMs: 60000,
      bigGridCost: 500,
      bigGridBountyBonus: 150,
      maxActiveTowers: 5,
    },
    capTurboLocalUntil: 0,
    createGridSize: 3,
    resealGridSize: 3,
    uncapGridSize: 3,
    selectedMyTowerId: null,
    mineCreatingNew: false,
    purchaseBusy: false,
    leaderboard: { tallestTowers: [], topCappers: [] },
    feed: [],

    selectedTowerId: null,
    activeTab: 'mine', // 'mine' | 'inspect'
    hideMySeal: false,
    resealOpen: false,

    // Active live seal flashes: towerId -> flash
    activeFlashes: new Map(),
    // Visual effects: cap slams & sparks
    particles: [],
    capSlams: new Map(), // towerId -> { startedAt }
    failedSparks: new Map(), // towerId -> { until }
    // Local cap lockout per towerId
    capLockouts: new Map(), // towerId -> expiresAtMs
    boostCooldownUntil: 0,
    intrusionMsg: '',
    intrusionUntil: 0,

    // Camera & input (2D horizontal + vertical elevator camera)
    camX: 0,
    targetCamX: 0,
    camY: 0,
    targetCamY: 0,
    followTowerId: null,
    pixelsPerFloor: 14,
    isDraggingSkyline: false,
    dragStartX: 0,
    dragStartY: 0,
    dragCamStartX: 0,
    dragCamStartY: 0,
    dragMoved: false,
    hoveredTowerId: null,
    towerHitBoxes: [],
    stars: Array.from({ length: 85 }, () => ({
      x: Math.random(),
      y: Math.random() * 0.65,
      r: 0.6 + Math.random() * 1.4,
      twinkle: Math.random() * Math.PI * 2,
    })),
  };

  // DOM References
  const dom = {
    skylineCanvas: document.getElementById('skyline-canvas'),
    skylineBanner: document.getElementById('skyline-banner'),
    btnBuyCredits: document.getElementById('btn-buy-credits'),
    creditsCount: document.getElementById('credits-count'),
    onlineCount: document.getElementById('online-count'),
    btnSound: document.getElementById('btn-sound'),
    btnProfile: document.getElementById('btn-profile'),
    profileDot: document.getElementById('profile-dot'),
    profileName: document.getElementById('profile-name'),

    btnFocusMine: document.getElementById('btn-focus-mine'),
    btnFocusTallestActive: document.getElementById('btn-focus-tallest-active'),
    btnFocusTallest: document.getElementById('btn-focus-tallest'),
    btnShop: document.getElementById('btn-shop'),
    btnLeaderboard: document.getElementById('btn-leaderboard'),
    btnPanLeft: document.getElementById('btn-pan-left'),
    btnPanRight: document.getElementById('btn-pan-right'),
    btnGround: document.getElementById('btn-ground'),
    altBadge: document.getElementById('alt-badge'),
    feedList: document.getElementById('feed-list'),

    tabMine: document.getElementById('tab-mine'),
    tabInspect: document.getElementById('tab-inspect'),
    viewMine: document.getElementById('view-mine'),
    viewInspect: document.getElementById('view-inspect'),

    // My Tower - Multi-Tower Switcher & Create
    mineSwitcher: document.getElementById('mine-switcher'),
    mineTowerCount: document.getElementById('mine-tower-count'),
    btnMineNewTower: document.getElementById('btn-mine-new-tower'),
    mineSwitcherRow: document.getElementById('mine-switcher-row'),
    mineCreate: document.getElementById('mine-create'),
    btnCancelNewTower: document.getElementById('btn-cancel-new-tower'),
    mineUncapQuick: document.getElementById('mine-uncap-quick'),
    mineCappedList: document.getElementById('mine-capped-list'),
    createGridBadge: document.getElementById('create-grid-badge'),
    btnCreateGrid3: document.getElementById('btn-create-grid-3'),
    btnCreateGrid4: document.getElementById('btn-create-grid-4'),
    createGridHint: document.getElementById('create-grid-hint'),
    createGridPerks: document.getElementById('create-grid-perks'),
    btnCreateGridBuyCredits: document.getElementById('btn-create-grid-buy-credits'),
    createGridError: document.getElementById('create-grid-error'),
    createPadLabel: document.getElementById('create-pad-label'),
    createPadCanvas: document.getElementById('create-pad'),
    createComplexity: document.getElementById('create-complexity'),
    btnCreateClear: document.getElementById('btn-create-clear'),
    btnCreateSubmit: document.getElementById('btn-create-submit'),
    createError: document.getElementById('create-error'),

    // My Tower - Active
    mineActive: document.getElementById('mine-active'),
    mineFloors: document.getElementById('mine-floors'),
    mineRank: document.getElementById('mine-rank'),
    mineTier: document.getElementById('mine-tier'),
    mineSpeed: document.getElementById('mine-speed'),
    mineGrowthBar: document.getElementById('mine-growth-bar'),
    btnBoost: document.getElementById('btn-boost'),
    boostSub: document.getElementById('boost-sub'),
    boostCdBar: document.getElementById('boost-cd-bar'),
    mineIntrusionBox: document.getElementById('mine-intrusion-box'),
    mineIntrusionText: document.getElementById('mine-intrusion-text'),
    mineDotsCount: document.getElementById('mine-dots-count'),
    mineGridLabel: document.getElementById('mine-grid-label'),
    btnToggleMySeal: document.getElementById('btn-toggle-my-seal'),
    btnOpenReseal: document.getElementById('btn-open-reseal'),
    mineSealPreview: document.getElementById('mine-seal-preview'),
    mineSealHidden: document.getElementById('mine-seal-hidden'),
    mineBigGridCta: document.getElementById('mine-biggrid-cta'),
    btnMineUnlockBigGrid: document.getElementById('btn-mine-unlock-biggrid'),
    mineBigGridError: document.getElementById('mine-biggrid-error'),
    resealDrawer: document.getElementById('reseal-drawer'),
    resealNote: document.getElementById('reseal-note'),
    resealGridToggle: document.getElementById('reseal-grid-toggle'),
    btnResealGrid3: document.getElementById('btn-reseal-grid-3'),
    btnResealGrid4: document.getElementById('btn-reseal-grid-4'),
    resealPadCanvas: document.getElementById('reseal-pad'),
    btnResealCancel: document.getElementById('btn-reseal-cancel'),
    btnResealSubmit: document.getElementById('btn-reseal-submit'),
    resealError: document.getElementById('reseal-error'),
    mineFailedRaids: document.getElementById('mine-failed-raids'),
    mineMyCaps: document.getElementById('mine-my-caps'),
    mineCapScore: document.getElementById('mine-cap-score'),
    btnOpenShopInline: document.getElementById('btn-open-shop-inline'),
    mineEquippedTopName: document.getElementById('mine-equipped-top-name'),

    // Inspect / Cap
    inspectEmpty: document.getElementById('inspect-empty'),
    inspectActive: document.getElementById('inspect-active'),
    targetOwner: document.getElementById('target-owner'),
    targetFloors: document.getElementById('target-floors'),
    targetGrid: document.getElementById('target-grid'),
    targetDots: document.getElementById('target-dots'),
    targetTier: document.getElementById('target-tier'),
    targetBounty: document.getElementById('target-bounty'),
    targetRaidsBadge: document.getElementById('target-raids-badge'),
    targetIntelCopy: document.getElementById('target-intel-copy'),
    turboCard: document.getElementById('turbo-card'),
    turboStatusBadge: document.getElementById('turbo-status-badge'),
    turboDesc: document.getElementById('turbo-desc'),
    turboMeterWrap: document.getElementById('turbo-meter-wrap'),
    turboProgressBar: document.getElementById('turbo-progress-bar'),
    btnActivateTurbo: document.getElementById('btn-activate-turbo'),
    btnTurboBuyCredits: document.getElementById('btn-turbo-buy-credits'),
    turboError: document.getElementById('turbo-error'),
    capPadLabel: document.getElementById('cap-pad-label'),
    capLockoutBadge: document.getElementById('cap-lockout-badge'),
    capPadCanvas: document.getElementById('cap-pad'),
    capFeedback: document.getElementById('cap-feedback'),
    capPadHint: document.getElementById('cap-pad-hint'),

    inspectCapped: document.getElementById('inspect-capped'),
    monCrownBadge: document.getElementById('mon-crown-badge'),
    monOwner: document.getElementById('mon-owner'),
    monFloors: document.getElementById('mon-floors'),
    monCapper: document.getElementById('mon-capper'),
    monPadLabel: document.getElementById('mon-pad-label'),
    monDots: document.getElementById('mon-dots'),
    monumentSealCanvas: document.getElementById('monument-seal-canvas'),
    uncapCard: document.getElementById('uncap-card'),
    uncapCostBadge: document.getElementById('uncap-cost-badge'),
    uncapNote: document.getElementById('uncap-note'),
    uncapGridToggle: document.getElementById('uncap-grid-toggle'),
    btnUncapGrid3: document.getElementById('btn-uncap-grid-3'),
    btnUncapGrid4: document.getElementById('btn-uncap-grid-4'),
    uncapPadCanvas: document.getElementById('uncap-pad'),
    btnUncapClear: document.getElementById('btn-uncap-clear'),
    btnUncapSubmit: document.getElementById('btn-uncap-submit'),
    btnUncapBuyCredits: document.getElementById('btn-uncap-buy-credits'),
    uncapError: document.getElementById('uncap-error'),

    // Modals
    joinModal: document.getElementById('join-modal'),
    joinForm: document.getElementById('join-form'),
    inputName: document.getElementById('input-name'),
    colorPicker: document.getElementById('color-picker'),

    lbModal: document.getElementById('lb-modal'),
    btnLbClose: document.getElementById('btn-lb-close'),
    lbTabTowers: document.getElementById('lb-tab-towers'),
    lbTabCappers: document.getElementById('lb-tab-cappers'),
    lbListTowers: document.getElementById('lb-list-towers'),
    lbListCappers: document.getElementById('lb-list-cappers'),

    shopModal: document.getElementById('shop-modal'),
    btnShopBuyCredits: document.getElementById('btn-shop-buy-credits'),
    shopCredits: document.getElementById('shop-credits'),
    shopError: document.getElementById('shop-error'),
    shopGrid: document.getElementById('shop-grid'),
    btnShopReset: document.getElementById('btn-shop-reset'),
    btnShopClose: document.getElementById('btn-shop-close'),

    creditsModal: document.getElementById('credits-modal'),
    creditsModalBalance: document.getElementById('credits-modal-balance'),
    billingProviderBadge: document.getElementById('billing-provider-badge'),
    btnRestorePurchases: document.getElementById('btn-restore-purchases'),
    creditsMsg: document.getElementById('credits-msg'),
    creditsPackGrid: document.getElementById('credits-pack-grid'),
    creditsReceiptsWrap: document.getElementById('credits-receipts-wrap'),
    creditsReceiptsCount: document.getElementById('credits-receipts-count'),
    creditsReceiptsList: document.getElementById('credits-receipts-list'),
    btnCreditsClose: document.getElementById('btn-credits-close'),
  };

  // =========================================================
  // Initialize 9-Dot Interactive Pads
  // =========================================================
  const createPad = new PatternPad(dom.createPadCanvas, {
    color: state.playerColor,
    submitOnRelease: false,
    showNumbers: true,
    showGuide: true,
    onChange: (pat) => {
      dom.createError.classList.add('hidden');
      if (pat.length < MIN_DOTS) {
        dom.createComplexity.textContent = pat.length === 0 ? 'Connect 6+ dots' : `${pat.length}/${MIN_DOTS} dots min`;
        dom.createComplexity.className = 'badge muted';
        dom.btnCreateSubmit.disabled = true;
      } else {
        const isMega = createPad.gridSize === 4;
        const tier = isMega
          ? (pat.length <= 6 ? 'Mega Swift (+18%)' : pat.length <= 8 ? 'Mega Standard' : 'Mega Fortress')
          : (pat.length <= 6 ? 'Swift (+24% spd)' : pat.length === 7 ? 'Standard (+6% spd)' : 'Fortress');
        dom.createComplexity.textContent = `${pat.length} dots • ${tier}`;
        dom.createComplexity.className = pat.length <= 6 ? 'badge accent' : pat.length <= 7 ? 'badge' : 'badge gold';
        dom.btnCreateSubmit.disabled = false;
      }
    },
  });

  const resealPad = new PatternPad(dom.resealPadCanvas, {
    color: '#f97316',
    submitOnRelease: false,
    showNumbers: true,
    onChange: (pat) => {
      dom.resealError.classList.add('hidden');
      dom.btnResealSubmit.disabled = pat.length < MIN_DOTS;
    },
  });

  const uncapPad = new PatternPad(dom.uncapPadCanvas, {
    color: '#fbbf24',
    submitOnRelease: false,
    showNumbers: true,
    onChange: () => {
      dom.uncapError.classList.add('hidden');
      updateUncapButtonState();
    },
  });

  function updateUncapButtonState() {
    const target = state.selectedTowerId ? state.towerMap.get(state.selectedTowerId) : null;
    if (!target || target.status !== 'capped' || !state.me || target.ownerId !== state.me.id) {
      dom.btnUncapSubmit.disabled = true;
      return;
    }
    const cost = target.uncapCost || 0;
    const balance = state.me.credits || 0;
    const canAfford = balance >= cost;
    dom.btnUncapSubmit.textContent = canAfford
      ? `Pay ${cost} CR & Uncap`
      : `Need ${cost - balance} More CR`;
    dom.btnUncapSubmit.disabled = !canAfford || uncapPad.pattern.length < MIN_DOTS;
  }

  const capPad = new PatternPad(dom.capPadCanvas, {
    color: '#fbbf24',
    submitOnRelease: true,
    showNumbers: false,
    onSubmit: (pat) => {
      if (!state.selectedTowerId) return;
      sendWS({
        type: 'attempt_cap',
        towerId: state.selectedTowerId,
        pattern: pat,
      });
    },
  });

  // =========================================================
  // Banner & Particles Helpers
  // =========================================================
  let bannerTimer = null;
  function showBanner(text, variant = 'gold', duration = 3600) {
    dom.skylineBanner.textContent = text;
    dom.skylineBanner.className = `skyline-banner ${variant === 'gold' ? '' : variant}`;
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => {
      dom.skylineBanner.classList.add('hidden');
    }, duration);
  }

  function spawnParticles(worldX, altitudePx, color, count = 28) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.5 + Math.random() * 5.2;
      state.particles.push({
        wx: worldX,
        wy: altitudePx,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed + 2.2, // positive vy rises upward in altitude
        life: 1,
        decay: 0.015 + Math.random() * 0.02,
        size: 2.5 + Math.random() * 4,
        color,
      });
    }
  }

  // =========================================================
  // WebSocket Connection
  // =========================================================
  function sendWS(payload) {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify(payload));
    }
  }

  function connectWS() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}`);
    state.ws = ws;

    ws.addEventListener('open', () => {
      state.connected = true;
      sendWS({ type: 'ping_sync', clientTime: Date.now() });
      if (state.joined && state.playerName) {
        sendWS({
          type: 'join',
          id: state.playerId || undefined,
          name: state.playerName,
          color: state.playerColor,
        });
      }
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      handleServerMessage(msg);
    });

    ws.addEventListener('close', () => {
      state.connected = false;
      setTimeout(connectWS, 1500);
    });
  }

  function handleServerMessage(msg) {
    switch (msg.type) {
      case 'pong_sync': {
        const rtt = Date.now() - (msg.clientTime || Date.now());
        state.serverOffsetMs = msg.serverTime - (Date.now() - rtt / 2);
        break;
      }

      case 'welcome': {
        state.me = msg.player;
        state.playerId = msg.player.id;
        state.playerName = msg.player.name;
        state.playerColor = msg.player.color;
        localStorage.setItem('skycap_id', state.playerId);
        localStorage.setItem('skycap_name', state.playerName);
        localStorage.setItem('skycap_color', state.playerColor);
        createPad.setColor(state.playerColor);
        updateProfileBadge();
        applySnapshot(msg.data);
        break;
      }

      case 'snapshot': {
        applySnapshot(msg.data);
        break;
      }

      case 'force_reload': {
        scheduleClientReload(msg.buildVersion || 'refresh', msg.reason || 'SKYCAP UPDATED — Refreshing...');
        break;
      }

      case 'seal_flash': {
        const flash = msg.data;
        const localNow = performance.now();
        state.activeFlashes.set(flash.towerId, {
          ...flash,
          localStartMs: localNow,
          lastChimedStep: -1,
        });
        // Clear "waiting for next flash" locally when the targeted tower flashes on skyline
        const t = state.towerMap.get(flash.towerId);
        if (t) t.waitingForFlash = false;
        break;
      }

      case 'tower_boosted': {
        const info = msg.data;
        const t = state.towerMap.get(info.towerId);
        if (t) t.floors = info.floors;
        if (state.me && info.ownerId === state.me.id) {
          sfx.build();
        }
        break;
      }

      case 'tower_capped': {
        const info = msg.data;
        state.capSlams.set(info.towerId, { startedAt: performance.now() });
        state.activeFlashes.delete(info.towerId);
        sfx.capSuccess();
        const isMeCapper = state.me && info.cappedById === state.me.id;
        const isMyTower = state.me && info.ownerId === state.me.id;
        if (isMeCapper) {
          showBanner(`CAPPED ${info.ownerName} AT ${info.floors}F! +${info.points} PTS`, 'gold', 4200);
        } else if (isMyTower) {
          showBanner(`YOUR TOWER WAS CAPPED BY ${info.cappedByName} AT ${info.floors}F!`, 'danger', 4500);
        } else {
          showBanner(`${info.cappedByName} CAPPED ${info.ownerName} AT ${info.floors}F`, 'gold', 3200);
        }

        // Spawn cap slam burst on skyline
        const wx = info.plotIndex * PLOT_SPACING;
        const alt = info.floors * state.pixelsPerFloor;
        spawnParticles(wx, alt, '#fbbf24', 36);
        spawnParticles(wx, alt, '#38bdf8', 20);
        break;
      }

      case 'tower_uncapped': {
        const info = msg.data;
        sfx.uncapShatter();
        const isMine = state.me && info.ownerId === state.me.id;
        showBanner(
          isMine
            ? `CAP SHATTERED FOR ${info.cost} CR! BACK IN ACTION AT ${info.floors}F!`
            : `${info.ownerName} PAID ${info.cost} CR & UNCAPPED THEIR ${info.floors}F TOWER!`,
          'info',
          4000
        );
        const wx = info.plotIndex * PLOT_SPACING;
        const alt = info.floors * state.pixelsPerFloor;
        spawnParticles(wx, alt, '#34d399', 30);
        spawnParticles(wx, alt, '#fbbf24', 28);
        break;
      }

      case 'top_equipped': {
        const info = msg.data;
        if (info.plotIndex !== null && info.floors !== null) {
          const alt = info.floors * state.pixelsPerFloor + 18;
          spawnParticles(info.plotIndex * PLOT_SPACING, alt, '#fbbf24', 22);
          spawnParticles(info.plotIndex * PLOT_SPACING, alt, '#a78bfa', 14);
        }
        if (state.me && info.playerId === state.me.id) {
          sfx.towerCreated();
          showBanner(
            info.purchased ? `UNLOCKED & EQUIPPED: ${info.topName.toUpperCase()}!` : `EQUIPPED: ${info.topName.toUpperCase()}`,
            'info',
            2600
          );
        }
        break;
      }

      case 'cap_turbo_activated': {
        const info = msg.data;
        if (state.me && info.playerId === state.me.id) {
          sfx.uncapShatter();
          state.capTurboLocalUntil = Date.now() + (info.durationMs || 60000);
          state.capLockouts.clear();
          showBanner('⚡ 1-MINUTE CAP TURBO ACTIVE! 0s LOCKOUT!', 'info', 3400);
        }
        break;
      }

      case 'big_grid_unlocked': {
        const info = msg.data;
        if (info.plotIndex !== null && info.floors !== null) {
          const alt = info.floors * state.pixelsPerFloor + 18;
          spawnParticles(info.plotIndex * PLOT_SPACING, alt, '#a78bfa', 28);
          spawnParticles(info.plotIndex * PLOT_SPACING, alt, '#fbbf24', 20);
        }
        if (state.me && info.playerId === state.me.id) {
          sfx.capSuccess();
          showBanner('4×4 MEGA GRID (16 DOTS) UNLOCKED PERMANENTLY!', 'gold', 3800);
        }
        break;
      }

      case 'cap_failed': {
        const info = msg.data;
        state.failedSparks.set(info.towerId, { until: performance.now() + 900 });
        const t = state.towerMap.get(info.towerId);
        if (t) {
          spawnParticles(t.plotIndex * PLOT_SPACING, t.floors * state.pixelsPerFloor, '#fb7185', 14);
        }
        if (info.isYourTower) {
          sfx.intrusion();
          const botTag = info.attackerIsBot ? ' [BOT]' : '';
          const crTag = info.defenseCredits ? ` (+${info.defenseCredits} CR)` : '';
          if (info.attackerIsBot && typeof info.decodePct === 'number') {
            state.intrusionMsg = `${info.attackerName}${botTag} probed your seal (${info.decodePct}% decoded)${crTag}! Re-Seal to reset their crack progress.`;
            showBanner(`ALERT: ${info.attackerName} [BOT] is cracking your seal (${info.decodePct}%)!`, 'danger', 3800);
          } else {
            state.intrusionMsg = `${info.attackerName} tried to crack your seal${crTag}! Consider Re-Sealing.`;
            showBanner(`ALERT: ${info.attackerName} tried to CAP your tower!`, 'danger', 3400);
          }
          state.intrusionUntil = Date.now() + 14000;
        }
        break;
      }

      case 'action_result': {
        if (msg.action === 'create_tower') {
          if (msg.ok) {
            sfx.towerCreated();
            createPad.clear();
            state.mineCreatingNew = false;
            if (msg.towerId) {
              state.selectedMyTowerId = msg.towerId;
            }
            showBanner('TOWER RAISED! Your secret seal is locked.', 'info', 3000);
            setTimeout(() => {
              if (msg.towerId && state.towerMap.has(msg.towerId)) {
                selectTower(msg.towerId, true);
              } else {
                focusMyTower();
              }
            }, 140);
          } else {
            dom.createError.textContent = msg.error || 'Could not create tower.';
            dom.createError.classList.remove('hidden');
          }
        } else if (msg.action === 'boost') {
          if (msg.ok) {
            state.boostCooldownUntil = performance.now() + (msg.nextBoostIn || 850);
          } else if (msg.cooldownMs) {
            state.boostCooldownUntil = performance.now() + msg.cooldownMs;
          }
        } else if (msg.action === 'reseal') {
          if (msg.ok) {
            sfx.towerCreated();
            resealPad.clear();
            state.resealOpen = false;
            dom.resealDrawer.classList.add('hidden');
            showBanner('NEW 9-DOT SEAL APPLIED!', 'info', 2800);
          } else {
            dom.resealError.textContent = msg.error || 'Cannot re-seal right now.';
            dom.resealError.classList.remove('hidden');
          }
        } else if (msg.action === 'uncap_tower') {
          if (msg.ok) {
            uncapPad.clear();
            dom.uncapError.classList.add('hidden');
            state.mineCreatingNew = false;
            if (msg.towerId) {
              state.selectedMyTowerId = msg.towerId;
            }
            switchTab('mine');
            setTimeout(() => {
              const t = msg.towerId ? state.towerMap.get(msg.towerId) : null;
              if (t) focusCameraOnTowerTop(t);
            }, 120);
          } else {
            dom.uncapError.textContent = msg.error || 'Could not uncap tower.';
            dom.uncapError.classList.remove('hidden');
          }
        } else if (msg.action === 'buy_top' || msg.action === 'equip_top') {
          if (!msg.ok) {
            dom.shopError.textContent = msg.error || 'Purchase failed.';
            dom.shopError.classList.remove('hidden');
          } else {
            dom.shopError.classList.add('hidden');
          }
        } else if (msg.action === 'activate_turbo') {
          if (msg.ok) {
            dom.turboError.classList.add('hidden');
            state.capTurboLocalUntil = Date.now() + (msg.durationMs || state.features.capTurboDurationMs || 60000);
            state.capLockouts.clear();
            updateSidePanel();
          } else {
            sfx.capFail();
            dom.turboError.textContent = msg.error || 'Could not activate Cap Turbo.';
            dom.turboError.classList.remove('hidden');
          }
        } else if (msg.action === 'unlock_big_grid') {
          if (msg.ok) {
            dom.createGridError.classList.add('hidden');
            dom.mineBigGridError.classList.add('hidden');
            state.createGridSize = 4;
            createPad.setGridSize(4);
            state.resealGridSize = 4;
            resealPad.setGridSize(4);
            state.uncapGridSize = 4;
            uncapPad.setGridSize(4);
            // If player already has an active tower, open the Re-Seal drawer ready in 4x4 mode!
            if (getMyActiveTower()) {
              state.resealOpen = true;
              dom.resealDrawer.classList.remove('hidden');
              resealPad.clear();
            }
            updateSidePanel();
          } else {
            sfx.capFail();
            const errMsg = msg.error || 'Not enough Credits to unlock the 4×4 Mega Grid.';
            dom.createGridError.textContent = errMsg;
            dom.createGridError.classList.remove('hidden');
            dom.mineBigGridError.textContent = errMsg;
            dom.mineBigGridError.classList.remove('hidden');
          }
        } else if (msg.action === 'purchase_credits') {
          state.purchaseBusy = false;
          if (msg.ok) {
            sfx.capSuccess();
            const qtyLabel = msg.quantity && msg.quantity > 1 ? `${msg.quantity}× ${msg.packName}` : msg.packName;
            const balLabel = typeof msg.newBalance === 'number' ? msg.newBalance.toLocaleString() : (state.me ? (state.me.credits || 0).toLocaleString() : '0');
            if (state.me && Array.isArray(msg.purchaseHistory)) {
              state.me.purchaseHistory = msg.purchaseHistory;
            }
            dom.creditsMsg.textContent = `Receipt: ${qtyLabel} (+${msg.creditsAdded.toLocaleString()} CR) • New balance: ${balLabel} CR`;
            dom.creditsMsg.className = 'form-msg success';
            showBanner(`+${msg.creditsAdded.toLocaleString()} CR ADDED!`, 'gold', 3000);
          } else {
            sfx.capFail();
            dom.creditsMsg.textContent = msg.error || 'Could not complete purchase.';
            dom.creditsMsg.className = 'form-msg error';
          }
          renderCreditsStore();
        } else if (msg.action === 'restore_purchases') {
          state.purchaseBusy = false;
          if (msg.ok) {
            const bal = Number(msg.credits || 0).toLocaleString();
            const count = Number(msg.purchaseCount || 0);
            const pendingRestored = state._lastRestoredCount || 0;
            state._lastRestoredCount = 0;
            if (pendingRestored > 0) {
              dom.creditsMsg.textContent = `Restored ${pendingRestored} uncredited purchase${pendingRestored === 1 ? '' : 's'}! Balance: ${bal} CR`;
            } else {
              dom.creditsMsg.textContent = count > 0
                ? `Account synced — all ${count} purchase${count === 1 ? '' : 's'} credited. Balance: ${bal} CR`
                : `Checked Google Play & server — no uncredited purchases found. Balance: ${bal} CR`;
            }
            dom.creditsMsg.className = 'form-msg success';
          } else {
            dom.creditsMsg.textContent = msg.error || 'Could not restore purchases right now.';
            dom.creditsMsg.className = 'form-msg error';
          }
          renderCreditsStore();
        }
        break;
      }

      case 'cap_result': {
        if (msg.ok && msg.capped) {
          capPad.flashFeedback('success');
          dom.capFeedback.textContent = `CAPPED at ${msg.floors}F! +${msg.points} Cap Points!`;
          dom.capFeedback.className = 'form-msg success';
        } else {
          sfx.capFail();
          capPad.flashFeedback('error');
          if (msg.turboActive || !msg.cooldownMs) {
            if (msg.towerId) state.capLockouts.delete(msg.towerId);
          } else if (msg.cooldownMs && msg.towerId) {
            state.capLockouts.set(msg.towerId, Date.now() + msg.cooldownMs);
          }
          dom.capFeedback.textContent = msg.error || 'Pattern mismatch! Try again after lockout.';
          dom.capFeedback.className = 'form-msg error';
        }
        break;
      }
    }
  }

  function scheduleClientReload(nextVersion, reason) {
    if (state.reloadScheduled) return;
    const guardKey = 'skycap_last_reload_ver';
    try {
      const prev = sessionStorage.getItem(guardKey);
      if (prev && prev === String(nextVersion)) return;
      sessionStorage.setItem(guardKey, String(nextVersion));
    } catch {
      // Ignore storage restrictions
    }
    state.reloadScheduled = true;
    showBanner(reason || 'SKYCAP UPDATED — Refreshing...', 'info', 3000);
    setTimeout(() => {
      location.reload();
    }, 850);
  }

  function applySnapshot(data) {
    if (!data) return;
    if (data.buildVersion) {
      if (!state.knownBuildVersion) {
        state.knownBuildVersion = data.buildVersion;
      } else if (state.knownBuildVersion !== data.buildVersion) {
        scheduleClientReload(data.buildVersion, 'NEW SKYCAP UPDATE LIVE — Refreshing...');
        return;
      }
    }
    state.onlineCount = data.onlineCount || 0;
    state.towers = data.towers || [];
    state.towerMap = new Map(state.towers.map((t) => [t.id, t]));
    if (Array.isArray(data.towerTops)) {
      state.towerTops = data.towerTops;
    }
    if (Array.isArray(data.creditPacks)) {
      state.creditPacks = data.creditPacks;
    }
    if (data.features && typeof data.features === 'object') {
      state.features = { ...state.features, ...data.features };
    }
    state.leaderboard = data.leaderboard || { tallestTowers: [], topCappers: [] };
    state.feed = data.feed || [];
    if (data.me) {
      state.me = data.me;
      const rem = Number(data.me.capTurboRemainingMs) || 0;
      state.capTurboLocalUntil = rem > 0 ? Date.now() + rem : 0;
    }

    dom.onlineCount.textContent = String(state.onlineCount);
    dom.creditsCount.textContent = String(state.me ? (state.me.credits || 0) : 0);

    renderFeed();
    updateSidePanel();
    if (!dom.lbModal.classList.contains('hidden')) {
      renderLeaderboard();
    }
    if (!dom.shopModal.classList.contains('hidden')) {
      renderShop();
    }
    if (!dom.creditsModal.classList.contains('hidden')) {
      renderCreditsStore();
    }
  }

  // =========================================================
  // UI Panels, Feed & Leaderboard Rendering
  // =========================================================
  function getMyActiveTowers() {
    if (!state.me) return [];
    return state.towers
      .filter((t) => t.ownerId === state.me.id && t.status === 'active')
      .sort((a, b) => b.floors - a.floors || a.createdAt - b.createdAt);
  }

  function getMyActiveTower() {
    const list = getMyActiveTowers();
    if (list.length === 0) return null;
    if (state.selectedMyTowerId) {
      const exact = list.find((t) => t.id === state.selectedMyTowerId);
      if (exact) return exact;
    }
    return list[0];
  }

  function updateProfileBadge() {
    dom.profileName.textContent = state.playerName || 'Guest';
    dom.profileDot.style.background = state.playerColor;
    dom.profileDot.style.color = state.playerColor;
  }

  function switchTab(tab) {
    state.activeTab = tab;
    dom.tabMine.classList.toggle('active', tab === 'mine');
    dom.tabInspect.classList.toggle('active', tab === 'inspect');
    dom.viewMine.classList.toggle('hidden', tab !== 'mine');
    dom.viewInspect.classList.toggle('hidden', tab !== 'inspect');
    updateSidePanel();
  }

  function computeTowerTopCamY(tower) {
    const h = dom.skylineCanvas.clientHeight || 600;
    const smoothFloors = tower.floors + (tower.status === 'capped' ? 0 : (tower.buildProgress || 0));
    const desiredTopScreenY = Math.max(145, h * 0.36);
    const neededCamY = smoothFloors * state.pixelsPerFloor - (h - GROUND_HEIGHT - desiredTopScreenY);
    return Math.max(0, neededCamY);
  }

  function focusCameraOnTowerTop(tower) {
    if (!tower) return;
    state.targetCamX = tower.plotIndex * PLOT_SPACING;
    state.targetCamY = computeTowerTopCamY(tower);
    state.followTowerId = tower.id;
  }

  function selectTower(towerId, flyToTop = true) {
    state.selectedTowerId = towerId;
    const t = state.towerMap.get(towerId);
    if (!t) return;
    if (flyToTop) {
      focusCameraOnTowerTop(t);
    }
    if (state.me && t.ownerId === state.me.id && t.status === 'active') {
      state.selectedMyTowerId = t.id;
      state.mineCreatingNew = false;
      switchTab('mine');
    } else {
      dom.capFeedback.classList.add('hidden');
      dom.uncapError.classList.add('hidden');
      capPad.clear();
      uncapPad.clear();
      switchTab('inspect');
    }
  }

  function updateSidePanel() {
    const myActiveTowers = getMyActiveTowers();
    const myTower = getMyActiveTower();
    if (myTower && state.selectedMyTowerId !== myTower.id) {
      state.selectedMyTowerId = myTower.id;
    }
    if (myActiveTowers.length === 0) {
      state.mineCreatingNew = false;
    }
    const maxTowers = state.features.maxActiveTowers || 5;
    const hasBigGrid = Boolean(state.me && state.me.hasBigGrid);
    const balance = state.me ? (state.me.credits || 0) : 0;
    const bigGridCost = state.features.bigGridCost || 500;

    // --- MULTI-TOWER SWITCHER & ALWAYS-VISIBLE CAPPED QUICK-UNCAP ---
    if (myActiveTowers.length > 0) {
      dom.mineSwitcher.classList.remove('hidden');
      dom.mineTowerCount.textContent = String(myActiveTowers.length);
      dom.btnMineNewTower.disabled = myActiveTowers.length >= maxTowers;
      dom.btnMineNewTower.textContent = myActiveTowers.length >= maxTowers
        ? `Max (${maxTowers}/${maxTowers})`
        : '+ New Tower';

      dom.mineSwitcherRow.innerHTML = '';
      myActiveTowers.forEach((t, idx) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        const isCurrent = !state.mineCreatingNew && myTower && t.id === myTower.id;
        chip.className = `tower-chip ${isCurrent ? 'active' : ''}`;
        const gridTag = t.gridSize === 4 ? ' • 4×4' : '';
        chip.textContent = `#${idx + 1} • ${t.floors}F${gridTag}`;
        chip.addEventListener('click', () => {
          state.selectedMyTowerId = t.id;
          state.mineCreatingNew = false;
          state.resealOpen = false;
          dom.resealDrawer.classList.add('hidden');
          selectTower(t.id, true);
        });
        dom.mineSwitcherRow.appendChild(chip);
      });
    } else {
      dom.mineSwitcher.classList.add('hidden');
    }

    // Always show quick-uncap buttons for ANY of your capped towers (even while you have active towers!)
    const myCapped = state.me
      ? state.towers
          .filter((t) => t.ownerId === state.me.id && t.status === 'capped')
          .sort((a, b) => b.floors - a.floors)
      : [];
    if (myCapped.length > 0) {
      dom.mineUncapQuick.classList.remove('hidden');
      dom.mineCappedList.innerHTML = '';
      myCapped.slice(0, 5).forEach((ct) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'capped-quick-btn';
        btn.innerHTML = `<span>Uncap ${ct.floors}F Tower</span><span class="capped-quick-cost">${ct.uncapCost} CR</span>`;
        btn.addEventListener('click', () => selectTower(ct.id, true));
        dom.mineCappedList.appendChild(btn);
      });
    } else {
      dom.mineUncapQuick.classList.add('hidden');
    }

    // --- MY TOWER TAB ---
    const showCreateForm = !myTower || state.mineCreatingNew;
    if (showCreateForm) {
      dom.mineCreate.classList.remove('hidden');
      dom.mineActive.classList.add('hidden');
      dom.btnCancelNewTower.classList.toggle('hidden', myActiveTowers.length === 0);

      if (!hasBigGrid && state.createGridSize === 4) {
        state.createGridSize = 3;
      }
      createPad.setGridSize(state.createGridSize);

      dom.btnCreateGrid3.classList.toggle('active', state.createGridSize === 3);
      dom.btnCreateGrid4.classList.toggle('active', hasBigGrid && state.createGridSize === 4);
      dom.btnCreateGrid4.classList.toggle('locked-upgrade', !hasBigGrid);

      if (hasBigGrid) {
        dom.btnCreateGrid4.textContent = '4×4 (16 Dots) ★';
        dom.createGridBadge.textContent = state.createGridSize === 4 ? '4×4 MEGA UNLOCKED' : '3×3 Standard';
        dom.createGridBadge.className = state.createGridSize === 4 ? 'badge gold' : 'badge muted';
        dom.createGridHint.innerHTML = state.createGridSize === 4
          ? 'Drawing on the <strong>4×4 Mega Grid (16 dots)</strong> — 2.5× harder for bots to crack (+150 CR bounty).'
          : 'You own the <strong>4×4 Mega Grid</strong>! Tap <strong>4×4 (16 Dots)</strong> anytime.';
        dom.createGridPerks.classList.add('hidden');
        dom.btnCreateGridBuyCredits.classList.add('hidden');
      } else {
        dom.btnCreateGrid4.textContent = `4×4 (16 Dots) • ${bigGridCost} CR`;
        dom.createGridBadge.textContent = '3×3 Standard';
        dom.createGridBadge.className = 'badge muted';
        dom.createGridHint.innerHTML = balance >= bigGridCost
          ? `What <strong>${bigGridCost} CR</strong> unlocks permanently:`
          : `What <strong>${bigGridCost} CR</strong> unlocks (need ${bigGridCost - balance} more CR):`;
        dom.createGridPerks.classList.remove('hidden');
        dom.btnCreateGridBuyCredits.classList.toggle('hidden', balance >= bigGridCost);
      }
      dom.createPadLabel.textContent = state.createGridSize === 4 ? 'Draw Your 16-Dot Mega Seal' : 'Draw Your 9-Dot Seal';

      createPad.draw();
    } else {
      dom.mineCreate.classList.add('hidden');
      dom.mineActive.classList.remove('hidden');

      const myGrid = myTower.gridSize === 4 ? 4 : 3;
      dom.mineFloors.textContent = String(myTower.floors);
      const activeSorted = state.towers
        .filter((t) => t.status === 'active')
        .sort((a, b) => b.floors - a.floors);
      const rank = activeSorted.findIndex((t) => t.id === myTower.id) + 1;
      dom.mineRank.textContent = rank > 0 ? `#${rank} Active` : 'Active';
      dom.mineTier.textContent = `${myTower.patternLength}-dot ${myTower.complexityTier}`;
      dom.mineSpeed.textContent = `${myTower.buildMultiplier.toFixed(2)}x auto-speed`;
      dom.mineGrowthBar.style.width = `${Math.round((myTower.buildProgress || 0) * 100)}%`;
      const isTouch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      dom.boostSub.textContent = isTouch ? 'Tap to climb faster' : 'Spacebar • Climb faster';

      dom.mineDotsCount.textContent = String(myTower.patternLength);
      dom.mineGridLabel.textContent = myGrid === 4 ? '4×4 MEGA' : '3×3';
      dom.mineFailedRaids.textContent = String(myTower.failedAttempts || 0);
      dom.mineMyCaps.textContent = String(state.me ? state.me.capsCount : 0);
      dom.mineCapScore.textContent = String(state.me ? state.me.capScore : 0);
      const eqId = (state.me && state.me.equippedTop) || myTower.topId || 'default';
      const eqItem = state.towerTops.find((x) => x.id === eqId);
      dom.mineEquippedTopName.textContent = eqItem ? eqItem.name : 'Default Spire';

      dom.mineSealHidden.classList.toggle('hidden', !state.hideMySeal);
      dom.btnToggleMySeal.textContent = state.hideMySeal ? 'Show' : 'Hide';
      if (!state.hideMySeal && myTower.pattern) {
        renderPatternStatic(dom.mineSealPreview, myTower.pattern, myTower.color, true, myGrid);
      }

      // Show 500 CR 4x4 Mega Grid upgrade banner if not unlocked yet
      if (!hasBigGrid) {
        dom.mineBigGridCta.classList.remove('hidden');
        dom.btnMineUnlockBigGrid.textContent = balance >= bigGridCost
          ? `Unlock • ${bigGridCost} CR`
          : `Need ${bigGridCost - balance} CR`;
      } else {
        dom.mineBigGridCta.classList.add('hidden');
      }

      // Re-Seal grid switcher (only shown once 4x4 is unlocked)
      dom.resealGridToggle.classList.toggle('hidden', !hasBigGrid);
      if (!hasBigGrid && state.resealGridSize === 4) state.resealGridSize = 3;
      dom.btnResealGrid3.classList.toggle('active', state.resealGridSize === 3);
      dom.btnResealGrid4.classList.toggle('active', state.resealGridSize === 4);
      dom.resealNote.innerHTML = state.resealGridSize === 4
        ? 'Draw a new secret <strong>6–16 dot (4×4)</strong> seal to upgrade your lock.'
        : 'Draw a new secret <strong>6–9 dot (3×3)</strong> seal to rotate your passcode.';
      resealPad.setGridSize(state.resealGridSize);

      if (Date.now() < state.intrusionUntil && state.intrusionMsg) {
        dom.mineIntrusionBox.classList.remove('hidden');
        dom.mineIntrusionText.textContent = state.intrusionMsg;
      } else if (myTower.botDecodePct > 0) {
        dom.mineIntrusionBox.classList.remove('hidden');
        dom.mineIntrusionText.textContent = `Rival bots have decoded ${myTower.botDecodePct}% of your current seal. Re-Seal to reset to 0%!`;
      } else {
        dom.mineIntrusionBox.classList.add('hidden');
      }
    }

    // --- INSPECT / CAP TAB ---
    const target = state.selectedTowerId ? state.towerMap.get(state.selectedTowerId) : null;
    if (!target || (state.me && target.ownerId === state.me.id && target.status === 'active')) {
      dom.inspectEmpty.classList.remove('hidden');
      dom.inspectActive.classList.add('hidden');
      dom.inspectCapped.classList.add('hidden');
    } else if (target.status === 'active') {
      dom.inspectEmpty.classList.add('hidden');
      dom.inspectActive.classList.remove('hidden');
      dom.inspectCapped.classList.add('hidden');

      const tGrid = target.gridSize === 4 ? 4 : 3;
      const gridBonus = tGrid === 4 ? (state.features.bigGridBountyBonus || 150) : 0;
      dom.targetOwner.textContent = target.isBot ? `${target.ownerName} [BOT]` : target.ownerName;
      dom.targetOwner.style.color = target.color;
      dom.targetFloors.textContent = String(target.floors);
      dom.targetGrid.textContent = tGrid === 4 ? '4×4 Mega (16 Dots)' : '3×3 (9 Dots)';
      dom.targetGrid.className = tGrid === 4 ? 'badge gold' : 'badge accent';
      dom.targetDots.textContent = `${target.patternLength}-dot Seal`;
      dom.targetTier.textContent = target.complexityTier;
      dom.targetBounty.textContent = `Bounty: +${50 + target.floors * 15 + (target.patternLength - 5) * 20 + gridBonus} CR`;
      dom.targetRaidsBadge.textContent = `${target.failedAttempts || 0} failed raid${target.failedAttempts === 1 ? '' : 's'}`;
      dom.targetIntelCopy.innerHTML = tGrid === 4
        ? 'This tower uses a <strong>4×4 (16-dot) Mega Seal</strong> and never flashes. Enter the exact stroke order below to <strong>CAP</strong> it anytime.'
        : 'This tower\'s 9-dot passcode is <strong>completely hidden</strong> and never flashes. Enter the exact stroke order below to <strong>CAP</strong> it anytime.';
      dom.capPadLabel.textContent = tGrid === 4
        ? 'Trace 4×4 Seal (6+ dots)'
        : 'Trace Exact Order (6+ dots)';

      if (target.lockoutRemainingMs > 0 && Date.now() >= state.capTurboLocalUntil) {
        const serverExpiry = Date.now() + target.lockoutRemainingMs;
        const cur = state.capLockouts.get(target.id) || 0;
        if (serverExpiry > cur) state.capLockouts.set(target.id, serverExpiry);
      }
      capPad.setGridSize(tGrid);
    } else {
      dom.inspectEmpty.classList.add('hidden');
      dom.inspectActive.classList.add('hidden');
      dom.inspectCapped.classList.remove('hidden');

      const tGrid = target.gridSize === 4 ? 4 : 3;
      dom.monOwner.textContent = target.ownerName;
      dom.monOwner.style.color = target.color;
      dom.monFloors.textContent = String(target.floors);
      dom.monCapper.textContent = target.cappedByName || 'Unknown';
      dom.monPadLabel.textContent = tGrid === 4 ? 'Cracked 16-Dot Pattern (4×4)' : 'Cracked 9-Dot Pattern';
      dom.monDots.textContent = `${target.patternLength} dots`;
      const isMyMonument = Boolean(state.me && target.ownerId === state.me.id);
      dom.monCrownBadge.textContent = isMyMonument ? 'YOUR CAPPED TOWER' : 'CAPPED MONUMENT';

      if (isMyMonument) {
        dom.uncapCard.classList.remove('hidden');
        dom.uncapCostBadge.textContent = `${target.uncapCost} CR`;
        dom.uncapGridToggle.classList.toggle('hidden', !hasBigGrid);
        if (!hasBigGrid && state.uncapGridSize === 4) state.uncapGridSize = 3;
        dom.btnUncapGrid3.classList.toggle('active', state.uncapGridSize === 3);
        dom.btnUncapGrid4.classList.toggle('active', state.uncapGridSize === 4);
        uncapPad.setGridSize(state.uncapGridSize);

        const gridDesc = state.uncapGridSize === 4 ? '6–16 dot (4×4)' : '6–9 dot';
        dom.uncapNote.innerHTML = `Shatter this cap for <strong>${target.uncapCost} CR</strong> and resume climbing from <strong>${target.floors}F</strong> with a fresh <strong>${gridDesc} seal</strong> — your other active towers stay rising too!`;
        updateUncapButtonState();
        uncapPad.draw();
      } else {
        dom.uncapCard.classList.add('hidden');
      }

      if (target.pattern) {
        renderPatternStatic(dom.monumentSealCanvas, target.pattern, '#fbbf24', true, tGrid);
      }
    }
  }

  function renderFeed() {
    dom.feedList.innerHTML = '';
    for (const item of state.feed.slice(0, 8)) {
      const li = document.createElement('li');
      li.className = `feed-item ${item.type || ''}`;
      li.textContent = item.text;
      if (item.towerId) {
        li.addEventListener('click', () => selectTower(item.towerId, true));
      }
      dom.feedList.appendChild(li);
    }
  }

  function renderLeaderboard() {
    dom.lbListTowers.innerHTML = '';
    const towers = state.leaderboard.tallestTowers || [];
    if (towers.length === 0) {
      dom.lbListTowers.innerHTML = '<div class="small-note center">No towers built yet.</div>';
    } else {
      towers.forEach((t, idx) => {
        const row = document.createElement('div');
        row.className = 'lb-row';
        const rankCls = idx === 0 ? 'top1' : idx === 1 ? 'top2' : idx === 2 ? 'top3' : '';
        row.innerHTML = `
          <div class="lb-left">
            <span class="lb-rank ${rankCls}">#${idx + 1}</span>
            <div>
              <div class="lb-name" style="color:${t.color}">${escapeHtml(t.ownerName)}${t.isBot ? ' [BOT]' : ''}</div>
              <div class="lb-sub">${t.status === 'capped' ? `Capped by ${escapeHtml(t.cappedByName)}` : `Active • ${t.patternLength}-dot seal`}</div>
            </div>
          </div>
          <div class="lb-val ${t.status === 'capped' ? 'gold' : ''}">${t.floors}F</div>
        `;
        row.addEventListener('click', () => {
          dom.lbModal.classList.add('hidden');
          selectTower(t.id, true);
        });
        dom.lbListTowers.appendChild(row);
      });
    }

    dom.lbListCappers.innerHTML = '';
    const cappers = state.leaderboard.topCappers || [];
    if (cappers.length === 0) {
      dom.lbListCappers.innerHTML = '<div class="small-note center">No towers capped yet. Be the first!</div>';
    } else {
      cappers.forEach((p, idx) => {
        const row = document.createElement('div');
        row.className = 'lb-row';
        const rankCls = idx === 0 ? 'top1' : idx === 1 ? 'top2' : idx === 2 ? 'top3' : '';
        row.innerHTML = `
          <div class="lb-left">
            <span class="lb-rank ${rankCls}">#${idx + 1}</span>
            <div>
              <div class="lb-name" style="color:${p.color}">${escapeHtml(p.name)}${p.isBot ? ' [BOT]' : ''}</div>
              <div class="lb-sub">${p.capsCount} tower${p.capsCount === 1 ? '' : 's'} capped</div>
            </div>
          </div>
          <div class="lb-val gold">${p.capScore} pts</div>
        `;
        dom.lbListCappers.appendChild(row);
      });
    }
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // =========================================================
  // 10 Fancy Architectural Tower Tops Renderer (Shared by Skyline + Shop)
  // =========================================================
  function drawTowerTop(ctx, topId, sx, topY, towerW, color, nowPerf, seed = 0) {
    const leftX = sx - towerW / 2;
    const t = nowPerf * 0.003;

    ctx.save();
    // Base glowing roof trim
    ctx.fillStyle = color;
    ctx.fillRect(leftX - 2, topY - 3, towerW + 4, 4);

    switch (topId) {
      case 'prism': {
        // 1. Neon Prism: glowing faceted crystal pyramid hovering slightly
        const hover = Math.sin(t + seed) * 2.2;
        const baseY = topY - 4 + hover;
        ctx.fillStyle = `${color}38`;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.8;
        ctx.shadowColor = color;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.moveTo(sx, baseY - 30);
        ctx.lineTo(sx + 24, baseY);
        ctx.lineTo(sx - 24, baseY);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Inner prism facets
        ctx.beginPath();
        ctx.moveTo(sx, baseY - 30);
        ctx.lineTo(sx, baseY);
        ctx.moveTo(sx - 12, baseY - 14);
        ctx.lineTo(sx + 12, baseY - 14);
        ctx.strokeStyle = '#ffffffaa';
        ctx.lineWidth = 1;
        ctx.stroke();
        break;
      }

      case 'helipad': {
        // 2. Sky Helipad: cantilevered steel landing pad with glowing H + blinking corner lights
        ctx.fillStyle = '#334155';
        ctx.fillRect(sx - 6, topY - 11, 12, 8);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(leftX - 10, topY - 15, towerW + 20, 6);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(leftX - 10, topY - 15, towerW + 20, 6);

        // Glowing H emblem above pad
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(sx, topY - 26, 9, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#fbbf24';
        ctx.font = '900 10px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('H', sx, topY - 22.5);

        // Blinking corner beacons
        const blink = Math.sin(t * 2.2 + seed) > 0;
        ctx.fillStyle = blink ? '#fb7185' : '#fbbf24';
        ctx.beginPath();
        ctx.arc(leftX - 8, topY - 16, 2.5, 0, Math.PI * 2);
        ctx.arc(leftX + towerW + 8, topY - 16, 2.5, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'artdeco': {
        // 3. Art Deco Crown: Chrysler-style stepped gold & steel arches + tall spire
        const tiers = [
          { w: 54, h: 10 },
          { w: 38, h: 10 },
          { w: 22, h: 9 },
        ];
        let cy = topY - 3;
        tiers.forEach((tier, i) => {
          ctx.fillStyle = i % 2 === 0 ? '#334155' : '#1e293b';
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(sx, cy, tier.w / 2, Math.PI, 0);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          // Sunburst window ribs
          ctx.fillStyle = '#fde68a';
          for (let k = -2; k <= 2; k++) {
            ctx.fillRect(sx + k * (tier.w / 7) - 1.2, cy - tier.h * 0.55, 2.4, 3.5);
          }
          cy -= tier.h * 0.85;
        });
        ctx.strokeStyle = '#fde68a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx, cy);
        ctx.lineTo(sx, cy - 18);
        ctx.stroke();
        break;
      }

      case 'garden': {
        // 4. Sky Garden: glass conservatory biodome with glowing emerald canopy
        ctx.fillStyle = 'rgba(52, 211, 153, 0.22)';
        ctx.strokeStyle = '#6ee7b7';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(sx, topY - 3, 28, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Lush glowing trees inside dome
        const trees = [
          { dx: -12, r: 7, c: '#10b981' },
          { dx: 11, r: 6.5, c: '#059669' },
          { dx: 0, r: 9.5, c: '#34d399' },
        ];
        for (const tr of trees) {
          ctx.fillStyle = tr.c;
          ctx.beginPath();
          ctx.arc(sx + tr.dx, topY - 10, tr.r, 0, Math.PI * 2);
          ctx.fill();
        }
        // Twinkling fireflies
        ctx.fillStyle = '#fde68a';
        for (let i = 0; i < 4; i++) {
          const fx = sx - 14 + i * 9 + Math.sin(t + i * 2) * 2;
          const fy = topY - 12 - (i % 2) * 7 + Math.cos(t * 1.4 + i) * 2;
          ctx.fillRect(fx, fy, 2, 2);
        }
        break;
      }

      case 'observatory': {
        // 5. Star Observatory: metallic dome with animated sweeping star-laser beam!
        const angle = -Math.PI / 2 + Math.sin(t * 0.65 + seed) * 0.45;
        // Laser beam into the night sky
        const beamLen = 58;
        const bx = sx + Math.cos(angle) * beamLen;
        const by = topY - 18 + Math.sin(angle) * beamLen;
        const grad = ctx.createLinearGradient(sx, topY - 18, bx, by);
        grad.addColorStop(0, `${color}dd`);
        grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(sx, topY - 18);
        ctx.lineTo(bx, by);
        ctx.stroke();

        // Dome housing
        ctx.fillStyle = '#1e293b';
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(sx, topY - 3, 25, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Telescope lens slit
        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(sx, topY - 15);
        ctx.lineTo(sx + Math.cos(angle) * 18, topY - 15 + Math.sin(angle) * 18);
        ctx.stroke();
        break;
      }

      case 'pagoda': {
        // 6. Neon Pagoda: twin curved cyber-pagoda roofs + glowing lanterns
        const drawEave = (ey, w) => {
          ctx.fillStyle = '#1e1b4b';
          ctx.strokeStyle = '#fb7185';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(sx - w / 2 - 6, ey - 3);
          ctx.quadraticCurveTo(sx - w / 3, ey + 2, sx, ey - 11);
          ctx.quadraticCurveTo(sx + w / 3, ey + 2, sx + w / 2 + 6, ey - 3);
          ctx.lineTo(sx + w / 2, ey + 2);
          ctx.lineTo(sx - w / 2, ey + 2);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Glowing dangling corner lanterns
          const glow = 0.7 + 0.3 * Math.sin(t * 2 + ey);
          ctx.fillStyle = `rgba(251, 191, 36, ${glow})`;
          ctx.beginPath();
          ctx.arc(sx - w / 2 - 4, ey + 2, 2.5, 0, Math.PI * 2);
          ctx.arc(sx + w / 2 + 4, ey + 2, 2.5, 0, Math.PI * 2);
          ctx.fill();
        };
        ctx.fillStyle = '#312e81';
        ctx.fillRect(sx - 20, topY - 14, 40, 11);
        drawEave(topY - 13, 56);
        ctx.fillStyle = '#312e81';
        ctx.fillRect(sx - 13, topY - 26, 26, 10);
        drawEave(topY - 25, 38);
        // Finial
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx, topY - 35);
        ctx.lineTo(sx, topY - 44);
        ctx.stroke();
        break;
      }

      case 'tesla': {
        // 7. Tesla Coil: transformer rings + crackling animated lightning arcs!
        ctx.fillStyle = '#334155';
        ctx.fillRect(sx - 5, topY - 28, 10, 25);
        // Copper transformer rings
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 2.5;
        [-10, -16, -22].forEach((dy, idx) => {
          const rw = 18 - idx * 3;
          ctx.beginPath();
          ctx.moveTo(sx - rw, topY + dy);
          ctx.lineTo(sx + rw, topY + dy);
          ctx.stroke();
        });
        // Top toroid sphere
        ctx.fillStyle = '#e2e8f0';
        ctx.shadowColor = '#38bdf8';
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(sx, topY - 31, 7, 0, Math.PI * 2);
        ctx.fill();

        // Animated jagged lightning arcs
        ctx.strokeStyle = '#7dd3fc';
        ctx.lineWidth = 1.6;
        const frame = Math.floor(nowPerf / 90);
        for (let a = 0; a < 3; a++) {
          const ang = ((frame * 1.7 + a * 2.1 + seed) % (Math.PI * 2));
          const len = 18 + ((frame + a * 7) % 10);
          const mx = sx + Math.cos(ang + 0.25) * (len * 0.5);
          const my = topY - 31 + Math.sin(ang + 0.25) * (len * 0.5);
          const ex = sx + Math.cos(ang) * len;
          const ey = topY - 31 + Math.sin(ang) * len;
          ctx.beginPath();
          ctx.moveTo(sx, topY - 31);
          ctx.lineTo(mx, my);
          ctx.lineTo(ex, ey);
          ctx.stroke();
        }
        break;
      }

      case 'crown': {
        // 8. Sovereign Crown: massive jeweled gold royal crown!
        ctx.fillStyle = '#f59e0b';
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 1.6;
        ctx.shadowColor = '#fbbf24';
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.moveTo(sx - 28, topY - 4);
        ctx.lineTo(sx - 32, topY - 26);
        ctx.lineTo(sx - 16, topY - 14);
        ctx.lineTo(sx, topY - 33);
        ctx.lineTo(sx + 16, topY - 14);
        ctx.lineTo(sx + 32, topY - 26);
        ctx.lineTo(sx + 28, topY - 4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Glowing crown jewels
        const jewels = [
          { x: sx, y: topY - 14, c: '#38bdf8' },
          { x: sx - 16, y: topY - 9, c: '#fb7185' },
          { x: sx + 16, y: topY - 9, c: '#34d399' },
        ];
        jewels.forEach((j) => {
          ctx.fillStyle = j.c;
          ctx.beginPath();
          ctx.arc(j.x, j.y, 3.2, 0, Math.PI * 2);
          ctx.fill();
        });
        // Peak orb
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(sx, topY - 35, 3, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'orbital': {
        // 9. Orbital Rings: levitating core + dual tilted animated energy rings!
        const cy = topY - 25 + Math.sin(t + seed) * 2.5;
        // Pedestal emitters
        ctx.fillStyle = '#334155';
        ctx.fillRect(sx - 18, topY - 8, 36, 5);

        // Ring 1
        ctx.save();
        ctx.translate(sx, cy);
        ctx.rotate(t * 0.9 + seed);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.shadowColor = color;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.ellipse(0, 0, 26, 8, 0.35, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // Ring 2 (counter-rotating gold)
        ctx.save();
        ctx.translate(sx, cy);
        ctx.rotate(-t * 1.15 + seed);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.8;
        ctx.shadowColor = '#fbbf24';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.ellipse(0, 0, 22, 7, -0.55, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // Glowing central plasma core
        ctx.fillStyle = '#ffffff';
        ctx.shadowColor = color;
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(sx, cy, 6.5, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'celestial': {
        // 10. Celestial Halo: legendary radiant sun-spire + luminous halo ring!
        const cy = topY - 30;
        // Rotating starlight rays
        ctx.save();
        ctx.translate(sx, cy);
        ctx.rotate(t * 0.45);
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.65)';
        ctx.lineWidth = 1.6;
        for (let i = 0; i < 8; i++) {
          const ang = (i * Math.PI) / 4;
          const r1 = 10;
          const r2 = i % 2 === 0 ? 25 : 17;
          ctx.beginPath();
          ctx.moveTo(Math.cos(ang) * r1, Math.sin(ang) * r1);
          ctx.lineTo(Math.cos(ang) * r2, Math.sin(ang) * r2);
          ctx.stroke();
        }
        ctx.restore();

        // Golden spire pedestal
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.moveTo(sx - 14, topY - 3);
        ctx.lineTo(sx, topY - 26);
        ctx.lineTo(sx + 14, topY - 3);
        ctx.closePath();
        ctx.fill();

        // Floating celestial halo above spire
        const haloY = cy - 12 + Math.sin(t * 1.5 + seed) * 2;
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 2.6;
        ctx.shadowColor = '#fbbf24';
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.ellipse(sx, haloY, 22, 5.5, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Radiant star core
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(sx, cy, 6, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      default: {
        // Default Spire
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx, topY - 3);
        ctx.lineTo(sx, topY - 18);
        ctx.stroke();

        const pulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(nowPerf * 0.005 + seed));
        ctx.beginPath();
        ctx.arc(sx, topY - 20, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.globalAlpha = pulse;
        ctx.fill();
        break;
      }
    }

    ctx.restore();
  }

  // =========================================================
  // Tower Tops Shop Modal & Live Animated Previews
  // =========================================================
  const shopPreviewCanvases = [];

  function openShop() {
    dom.shopError.classList.add('hidden');
    renderShop();
    dom.shopModal.classList.remove('hidden');
  }

  function renderShop() {
    const balance = state.me ? (state.me.credits || 0) : 0;
    const owned = (state.me && Array.isArray(state.me.ownedTops)) ? state.me.ownedTops : ['default'];
    const equipped = (state.me && state.me.equippedTop) || 'default';

    dom.shopCredits.textContent = String(balance);
    dom.btnShopReset.disabled = equipped === 'default';

    dom.shopGrid.innerHTML = '';
    shopPreviewCanvases.length = 0;

    for (const item of state.towerTops) {
      const isOwned = owned.includes(item.id);
      const isEquipped = equipped === item.id;
      const canAfford = balance >= item.price;

      const card = document.createElement('div');
      card.className = `shop-item ${isOwned ? 'owned' : ''} ${isEquipped ? 'equipped' : ''}`;

      const canvas = document.createElement('canvas');
      canvas.className = 'shop-preview';
      canvas.width = 78;
      canvas.height = 78;
      shopPreviewCanvases.push({ canvas, topId: item.id });

      const info = document.createElement('div');
      info.className = 'shop-info';
      info.innerHTML = `
        <div class="shop-name-row">
          <span class="shop-name">${escapeHtml(item.name)}</span>
          <span class="shop-price">${isOwned ? 'OWNED' : `${item.price} CR`}</span>
        </div>
        <div class="shop-desc">${escapeHtml(item.desc)}</div>
      `;

      const btn = document.createElement('button');
      btn.type = 'button';
      if (isEquipped) {
        btn.className = 'shop-action-btn equipped';
        btn.textContent = 'Equipped ✓';
        btn.disabled = true;
      } else if (isOwned) {
        btn.className = 'shop-action-btn equip';
        btn.textContent = 'Equip';
        btn.addEventListener('click', () => sendWS({ type: 'equip_top', topId: item.id }));
      } else {
        btn.className = 'shop-action-btn buy';
        btn.textContent = canAfford ? `Buy (${item.price} CR)` : `Need ${item.price - balance} CR`;
        btn.disabled = !canAfford;
        btn.addEventListener('click', () => sendWS({ type: 'buy_top', topId: item.id }));
      }

      info.appendChild(btn);
      card.appendChild(canvas);
      card.appendChild(info);
      dom.shopGrid.appendChild(card);
    }
  }

  function animateShopPreviews(nowPerf) {
    if (dom.shopModal.classList.contains('hidden')) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const color = state.playerColor || '#38bdf8';

    for (let i = 0; i < shopPreviewCanvases.length; i++) {
      const { canvas, topId } = shopPreviewCanvases[i];
      const size = 78;
      if (canvas.width !== Math.round(size * dpr)) {
        canvas.width = Math.round(size * dpr);
        canvas.height = Math.round(size * dpr);
      }
      const ctx = canvas.getContext('2d');
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);

      // Miniature building body at bottom of preview
      const roofY = 58;
      const bw = 44;
      ctx.fillStyle = '#19274c';
      ctx.fillRect((size - bw) / 2, roofY, bw, 22);
      ctx.fillStyle = `${color}88`;
      ctx.fillRect((size - bw) / 2, roofY, 2.5, 22);
      ctx.fillRect((size + bw) / 2 - 2.5, roofY, 2.5, 22);

      // Draw scaled fancy tower top!
      ctx.save();
      ctx.translate(size / 2, roofY);
      ctx.scale(0.76, 0.76);
      drawTowerTop(ctx, topId, 0, 0, 58, color, nowPerf, i);
      ctx.restore();

      ctx.restore();
    }
  }

  // =========================================================
  // Purchase Credits Store (Google Play Billing Ready)
  // =========================================================
  async function openCreditsStore() {
    dom.creditsMsg.classList.add('hidden');
    if (window.SkycapBilling) {
      await window.SkycapBilling.ready();
      const skus = state.creditPacks.map((p) => p.sku);
      await window.SkycapBilling.loadLocalizedPrices(skus);
      dom.billingProviderBadge.textContent = window.SkycapBilling.getProviderLabel();
    }
    renderCreditsStore();
    dom.creditsModal.classList.remove('hidden');
  }

  async function handleBuyCreditPack(pack) {
    if (state.purchaseBusy || !window.SkycapBilling) return;
    state.purchaseBusy = true;
    dom.creditsMsg.textContent = `Processing ${pack.name}...`;
    dom.creditsMsg.className = 'form-msg';
    renderCreditsStore();

    const result = await window.SkycapBilling.purchasePack(pack);
    if (!result.ok) {
      state.purchaseBusy = false;
      dom.creditsMsg.textContent = result.error || 'Purchase cancelled.';
      dom.creditsMsg.className = 'form-msg error';
      renderCreditsStore();
      return;
    }

    sendWS({
      type: 'purchase_credits',
      sku: result.sku,
      provider: result.provider,
      purchaseToken: result.purchaseToken,
      quantity: result.quantity || 1,
    });
  }

  async function handleRestorePurchases() {
    if (state.purchaseBusy) return;
    state.purchaseBusy = true;
    state._lastRestoredCount = 0;
    dom.creditsMsg.textContent = 'Checking for uncredited purchases...';
    dom.creditsMsg.className = 'form-msg';
    renderCreditsStore();

    try {
      if (window.SkycapBilling && typeof window.SkycapBilling.restorePurchases === 'function') {
        const res = await window.SkycapBilling.restorePurchases();
        if (!res.ok) {
          state.purchaseBusy = false;
          dom.creditsMsg.textContent = res.error || 'Could not restore purchases.';
          dom.creditsMsg.className = 'form-msg error';
          renderCreditsStore();
          return;
        }
        const restored = Array.isArray(res.restored) ? res.restored : [];
        state._lastRestoredCount = restored.length;
        for (const item of restored) {
          sendWS({
            type: 'purchase_credits',
            sku: item.sku,
            provider: item.provider || 'google_play',
            purchaseToken: item.purchaseToken,
            quantity: item.quantity || 1,
          });
        }
      }
      sendWS({ type: 'restore_purchases' });
    } catch {
      state.purchaseBusy = false;
      dom.creditsMsg.textContent = 'Could not restore purchases right now.';
      dom.creditsMsg.className = 'form-msg error';
      renderCreditsStore();
    }
  }

  function renderCreditsStore() {
    const balance = state.me ? (state.me.credits || 0) : 0;
    dom.creditsModalBalance.textContent = balance.toLocaleString();
    dom.btnRestorePurchases.disabled = state.purchaseBusy;
    dom.creditsPackGrid.innerHTML = '';

    for (const pack of state.creditPacks) {
      const card = document.createElement('div');
      card.className = `credit-pack-card ${pack.badge ? 'featured' : ''}`;
      const priceLabel = window.SkycapBilling ? window.SkycapBilling.getDisplayPrice(pack) : pack.priceUsd;
      const numericPrice = Number(pack.priceValue) || parseFloat(String(pack.priceUsd || '0.99').replace(/[^0-9.]/g, '')) || 0.99;
      const crPerDollar = Math.round(pack.credits / numericPrice);
      const valueLine = pack.valueTag
        ? `~${crPerDollar} CR/$ • ${pack.valueTag}`
        : `~${crPerDollar} CR/$`;
      card.innerHTML = `
        ${pack.badge ? `<span class="pack-ribbon">${escapeHtml(pack.badge)}</span>` : ''}
        <div>
          <div class="pack-name">${escapeHtml(pack.name)}</div>
          <div class="pack-amount">&#9670; ${pack.credits.toLocaleString()} CR</div>
          <div class="pack-bonus">${pack.bonus > 0 ? `+${pack.bonus.toLocaleString()} bonus included` : 'Instant delivery'}</div>
          <div class="pack-value-line">${escapeHtml(valueLine)}</div>
        </div>
      `;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn gold-btn';
      btn.textContent = state.purchaseBusy ? 'Processing...' : `Buy ${priceLabel}`;
      btn.disabled = state.purchaseBusy;
      btn.addEventListener('click', () => handleBuyCreditPack(pack));

      card.appendChild(btn);
      dom.creditsPackGrid.appendChild(card);
    }

    // S-01: Render persistent purchase receipts so players can review past packs & balances anytime
    const history = (state.me && Array.isArray(state.me.purchaseHistory)) ? state.me.purchaseHistory : [];
    if (history.length > 0) {
      dom.creditsReceiptsWrap.classList.remove('hidden');
      dom.creditsReceiptsCount.textContent = String(history.length);
      dom.creditsReceiptsList.innerHTML = '';
      for (const r of history) {
        const li = document.createElement('li');
        li.className = 'receipt-line';
        const qtyPrefix = r.quantity && r.quantity > 1 ? `${r.quantity}× ` : '';
        const when = r.time
          ? new Date(r.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
          : '';
        li.innerHTML = `
          <span class="receipt-line-main">&#10003; ${escapeHtml(qtyPrefix + r.packName)} (+${Number(r.creditsAdded || 0).toLocaleString()} CR)</span>
          <span class="receipt-line-meta">Bal: ${Number(r.newBalance || 0).toLocaleString()} CR${when ? ` • ${escapeHtml(when)}` : ''}</span>
        `;
        dom.creditsReceiptsList.appendChild(li);
      }
    } else {
      dom.creditsReceiptsWrap.classList.add('hidden');
    }
  }

  // =========================================================
  // Skyline Canvas Renderer (60fps 2D Elevator Camera)
  // =========================================================
  const PLOT_SPACING = 112;
  const TOWER_WIDTH = 72;
  const GROUND_HEIGHT = 108;

  function getMaxCamY() {
    const h = dom.skylineCanvas.clientHeight || 600;
    const maxFloors = state.towers.reduce((m, t) => Math.max(m, t.floors), 20);
    return Math.max(0, (maxFloors + 12) * state.pixelsPerFloor - h * 0.45);
  }

  function clampTargetCamY(val) {
    return Math.max(0, Math.min(getMaxCamY(), val));
  }

  function drawSkyline(nowPerf) {
    const canvas = dom.skylineCanvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = canvas.clientWidth || 800;
    const h = canvas.clientHeight || 600;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(dpr, dpr);

    // If following a clicked/selected tower, gently glide upward with its rising roof!
    if (state.followTowerId && !state.isDraggingSkyline) {
      const ft = state.towerMap.get(state.followTowerId);
      if (ft) {
        state.targetCamY = computeTowerTopCamY(ft);
      }
    }

    // Smooth 2D camera easing (fixed crisp architectural scale!)
    state.pixelsPerFloor = 14;
    state.camX += (state.targetCamX - state.camX) * 0.14;
    state.camY += (state.targetCamY - state.camY) * 0.14;

    const groundY = h - GROUND_HEIGHT + state.camY;
    const centerX = w / 2;

    // Update live altitude badge
    const altFloors = Math.max(0, Math.round(state.camY / state.pixelsPerFloor));
    if (dom.altBadge) {
      dom.altBadge.textContent = altFloors > 0 ? `ALT ${altFloors}F` : 'STREET';
    }

    // 1. Dynamic Atmosphere Gradient (deepens into starry space at high altitude)
    const spaceMix = Math.min(1, state.camY / 1400);
    const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
    skyGrad.addColorStop(0, '#02050d');
    skyGrad.addColorStop(0.5, spaceMix > 0.5 ? '#060c1f' : '#0b1530');
    skyGrad.addColorStop(1, spaceMix > 0.65 ? '#0e1736' : '#262146');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle warm horizon glow anchored to ground level
    if (groundY < h + 450) {
      const horizonGlow = ctx.createRadialGradient(centerX, groundY, 20, centerX, groundY, w * 0.65);
      horizonGlow.addColorStop(0, 'rgba(249, 115, 22, 0.14)');
      horizonGlow.addColorStop(0.5, 'rgba(56, 189, 248, 0.06)');
      horizonGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = horizonGlow;
      ctx.fillRect(0, 0, w, h);
    }

    // 2. Twinkling 2D Parallax Stars
    for (const s of state.stars) {
      const alpha = (0.28 + 0.55 * (0.5 + 0.5 * Math.sin(nowPerf * 0.0018 + s.twinkle))) * (0.7 + 0.3 * spaceMix);
      ctx.fillStyle = `rgba(226, 232, 240, ${Math.min(1, alpha).toFixed(2)})`;
      const sxStar = ((s.x * w - state.camX * 0.04) % w + w) % w;
      const syStar = ((s.y * h + state.camY * 0.08) % h + h) % h;
      ctx.beginPath();
      ctx.arc(sxStar, syStar, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Distant Parallax City Silhouette (moves down smoothly as you ascend!)
    if (groundY < h + 180) {
      ctx.fillStyle = 'rgba(12, 18, 38, 0.72)';
      const silOffset = ((-state.camX * 0.18) % 240 + 240) % 240;
      for (let sx = -240 + silOffset; sx < w + 240; sx += 48) {
        const seed = Math.abs(Math.sin(sx * 0.13 + 7));
        const bh = 38 + seed * 95;
        ctx.fillRect(sx, groundY - bh, 42, bh);
      }
    }

    // 4. Visible-Range Altitude Guide Lines (works smoothly at 20F or 2000F!)
    const stepFloors = 10;
    const minVisFloor = Math.max(stepFloors, Math.floor((groundY - h) / state.pixelsPerFloor / stepFloors) * stepFloors);
    const maxVisFloor = Math.ceil((groundY + 40) / state.pixelsPerFloor / stepFloors) * stepFloors;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.42)';
    ctx.font = '700 10px Inter, sans-serif';
    ctx.textAlign = 'left';
    for (let f = minVisFloor; f <= maxVisFloor; f += stepFloors) {
      const gy = groundY - f * state.pixelsPerFloor;
      if (gy < 12 || gy > h) continue;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
      ctx.fillText(`${f}F`, 10, gy - 4);
    }

    // 5. Draw Towers (or empty-skyline welcome message)
    state.towerHitBoxes = [];
    if (state.towers.length === 0) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = '800 16px Inter, sans-serif';
      ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
      ctx.fillText('THE SKYLINE IS WIDE OPEN', centerX, Math.min(groundY - 90, h * 0.45));
      ctx.font = '600 12.5px Inter, sans-serif';
      ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
      const dirHint = window.innerWidth <= 900 ? 'below' : 'on the right';
      ctx.fillText(`Draw a secret 6–9 dot seal ${dirHint} to raise the first skyscraper!`, centerX, Math.min(groundY - 64, h * 0.45 + 26));
      ctx.restore();
    }

    for (const tower of state.towers) {
      const worldX = tower.plotIndex * PLOT_SPACING;
      const sx = centerX + (worldX - state.camX);
      if (sx < -140 || sx > w + 140) continue;

      const isSelected = tower.id === state.selectedTowerId;
      const isHovered = tower.id === state.hoveredTowerId;
      const isMine = state.me && tower.ownerId === state.me.id;
      const isCapped = tower.status === 'capped';

      const smoothFloors = tower.floors + (isCapped ? 0 : (tower.buildProgress || 0));
      const towerH = Math.max(18, smoothFloors * state.pixelsPerFloor);
      const topY = groundY - towerH;
      const leftX = sx - TOWER_WIDTH / 2;

      // Skip tower completely if its roof is far below the bottom of the screen
      if (topY > h + 90) continue;

      // Visible slice of building body for crisp & ultra-fast drawing
      const visTop = Math.max(-20, topY);
      const visBottom = Math.min(h + 20, groundY);
      const visH = Math.max(0, visBottom - visTop);

      // Save full clickable hitbox (from crown down to visible bottom)
      state.towerHitBoxes.push({
        towerId: tower.id,
        x: leftX - 10,
        y: Math.max(0, topY - 65),
        w: TOWER_WIDTH + 20,
        h: Math.max(40, Math.min(h, groundY + 55) - Math.max(0, topY - 65)),
      });

      if (visH > 0) {
        // Selection / Hover Back-Glow
        if (isSelected || isHovered) {
          ctx.save();
          ctx.shadowColor = isCapped ? '#fbbf24' : tower.color;
          ctx.shadowBlur = isSelected ? 26 : 14;
          ctx.strokeStyle = isCapped ? '#fbbf24' : tower.color;
          ctx.lineWidth = isSelected ? 2.4 : 1.3;
          ctx.strokeRect(leftX - 4, topY - 4, TOWER_WIDTH + 8, towerH + 4);
          ctx.restore();
        }

        // Main Building Body
        const bodyGrad = ctx.createLinearGradient(leftX, 0, leftX + TOWER_WIDTH, 0);
        bodyGrad.addColorStop(0, '#101933');
        bodyGrad.addColorStop(0.5, '#19274c');
        bodyGrad.addColorStop(1, '#0c1328');
        ctx.fillStyle = bodyGrad;
        ctx.fillRect(leftX, visTop, TOWER_WIDTH, visH);

        // Colored architectural edge trim
        ctx.fillStyle = isCapped ? 'rgba(251, 191, 36, 0.55)' : `${tower.color}aa`;
        ctx.fillRect(leftX, visTop, 3, visH);
        ctx.fillRect(leftX + TOWER_WIDTH - 3, visTop, 3, visH);

        // Illuminated Windows Grid (only visible floors rendered!)
        const cols = tower.style === 'brutalist' ? 3 : 4;
        const winPadX = 10;
        const colGap = (TOWER_WIDTH - winPadX * 2) / cols;
        const rowStep = state.pixelsPerFloor;
        const winH = 6;
        const winW = Math.max(5, colGap * 0.55);

        const startFloorIdx = Math.max(1, Math.floor((groundY - visBottom) / rowStep));
        const endFloorIdx = Math.min(Math.floor(towerH / rowStep), Math.ceil((groundY - visTop) / rowStep));
        for (let floorIdx = startFloorIdx; floorIdx <= endFloorIdx; floorIdx++) {
          const wy = groundY - floorIdx * rowStep + 4;
          if (wy < topY + 6 || wy > visBottom) continue;
          for (let c = 0; c < cols; c++) {
            const hash = ((tower.plotIndex * 31 + floorIdx * 17 + c * 13) & 7);
            if (hash === 0 || hash === 3) continue;
            ctx.fillStyle = isCapped
              ? 'rgba(251, 191, 36, 0.24)'
              : hash === 5
                ? `${tower.color}cc`
                : 'rgba(226, 232, 240, 0.42)';
            ctx.fillRect(leftX + winPadX + c * colGap + 2, wy, winW, winH);
          }
        }
      }

      // Roof Architecture (only draw when roof is near/inside viewport)
      if (topY > -120 && topY < h + 60) {
        if (isCapped) {
          const slam = state.capSlams.get(tower.id);
          let dropOffset = 0;
          if (slam) {
            const t = Math.min(1, (nowPerf - slam.startedAt) / 360);
            dropOffset = -(1 - t) * (1 - t) * 90;
            if (t >= 1) state.capSlams.delete(tower.id);
          }
          const capY = topY + dropOffset;

          ctx.fillStyle = '#1e293b';
          ctx.fillRect(leftX - 8, capY - 12, TOWER_WIDTH + 16, 13);
          ctx.fillStyle = '#fbbf24';
          ctx.fillRect(leftX - 8, capY - 12, TOWER_WIDTH + 16, 4);
          ctx.fillRect(leftX - 4, capY - 19, TOWER_WIDTH + 8, 7);

          ctx.fillStyle = '#070b18';
          ctx.font = '900 8px Inter, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('CAPPED', sx, capY - 2);
        } else {
          drawTowerTop(ctx, tower.topId || 'default', sx, topY, TOWER_WIDTH, tower.color, nowPerf, tower.plotIndex);
        }

        // Crisp floating roof tag whenever ground is below screen (or for selected tower)
        if (groundY > h - 18 || isSelected) {
          const label = `${isMine ? '★ ' : ''}${tower.ownerName} • ${tower.floors}F`;
          ctx.font = '800 10.5px Inter, sans-serif';
          const tw = ctx.measureText(label).width + 14;
          const tagY = topY + 12;
          ctx.fillStyle = 'rgba(7, 11, 24, 0.86)';
          ctx.strokeStyle = isCapped ? 'rgba(251, 191, 36, 0.7)' : `${tower.color}bb`;
          ctx.lineWidth = 1.2;
          roundRect(ctx, sx - tw / 2, tagY, tw, 20, 6);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = isCapped ? '#fde68a' : '#f8fafc';
          ctx.textAlign = 'center';
          ctx.fillText(label, sx, tagY + 13.5);
        }
      } else if (topY <= -120) {
        // Tower rises ABOVE the top of the screen -> show clickable "^ OWNER • 88F" badge at top edge!
        const label = `▲ ${tower.ownerName} ${tower.floors}F`;
        ctx.font = '800 10px Inter, sans-serif';
        const tw = ctx.measureText(label).width + 12;
        ctx.fillStyle = 'rgba(7, 11, 24, 0.88)';
        ctx.strokeStyle = isCapped ? '#fbbf24' : tower.color;
        ctx.lineWidth = 1.2;
        roundRect(ctx, sx - tw / 2, 10, tw, 20, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isCapped ? '#fde68a' : '#f8fafc';
        ctx.textAlign = 'center';
        ctx.fillText(label, sx, 23.5);
      }

      // Red alert ring if a cap attempt just failed on this tower
      const failFx = state.failedSparks.get(tower.id);
      if (failFx && nowPerf < failFx.until && visH > 0) {
        ctx.strokeStyle = '#fb7185';
        ctx.lineWidth = 3;
        ctx.strokeRect(leftX - 3, visTop, TOWER_WIDTH + 6, visH);
      }
    }

    // 6. Ground Horizon Slab (only drawn when visible!)
    if (groundY < h + 10) {
      ctx.fillStyle = 'rgba(11, 17, 34, 0.96)';
      ctx.fillRect(0, groundY, w, Math.max(GROUND_HEIGHT, h - groundY + 40));
      ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.fillRect(0, groundY, w, 2);

      for (const tower of state.towers) {
        const worldX = tower.plotIndex * PLOT_SPACING;
        const sx = centerX + (worldX - state.camX);
        if (sx < -100 || sx > w + 100) continue;
        const isMine = state.me && tower.ownerId === state.me.id;
        const isCapped = tower.status === 'capped';

        ctx.textAlign = 'center';
        ctx.font = '800 12px Inter, sans-serif';
        ctx.fillStyle = isCapped ? '#fde68a' : '#f8fafc';
        ctx.fillText(`${tower.floors}F`, sx, groundY + 15);

        ctx.font = '700 11px Inter, sans-serif';
        ctx.fillStyle = isMine ? tower.color : '#cbd5e1';
        const ownerTag = isMine ? `${tower.ownerName} ★` : (tower.isBot ? `${tower.ownerName} [BOT]` : tower.ownerName);
        ctx.fillText(ownerTag, sx, groundY + 31);

        ctx.font = '600 9.5px Inter, sans-serif';
        ctx.fillStyle = isCapped ? '#fbbf24' : (tower.gridSize === 4 ? '#c4b5fd' : 'rgba(148, 163, 184, 0.72)');
        const gridSuffix = tower.gridSize === 4 ? ' 4×4' : '';
        ctx.fillText(isCapped ? `CAPPED BY ${tower.cappedByName}` : `${tower.patternLength}-dot${gridSuffix} seal`, sx, groundY + 45);
      }
    }

    // 7. Particles (world-anchored so they stay on the rooftop during elevator moves!)
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.wx += p.vx;
      p.wy += p.vy;
      p.vy -= 0.14; // gravity pulls downward in world altitude
      p.life -= p.decay;
      if (p.life <= 0) {
        state.particles.splice(i, 1);
        continue;
      }
      const px = centerX + (p.wx - state.camX);
      const py = groundY - p.wy;
      ctx.globalAlpha = p.life;
      ctx.fillStyle = p.color;
      ctx.fillRect(px, py, p.size, p.size);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  // =========================================================
  // Per-Frame HUD & Lockout Timers
  // =========================================================
  function updateLiveTimers(nowPerf) {
    const serverNow = Date.now() + state.serverOffsetMs;

    // 1. Update My Tower boost & re-seal cooldowns
    const myTower = getMyActiveTower();
    if (myTower && state.activeTab === 'mine') {
      const boostRem = Math.max(0, state.boostCooldownUntil - nowPerf);
      dom.boostCdBar.style.width = `${Math.round((boostRem / 850) * 100)}%`;

      const resealRem = Math.max(0, (myTower.resealReadyAt || 0) - serverNow);
      if (resealRem > 0) {
        dom.btnOpenReseal.textContent = `Re-Seal (${Math.ceil(resealRem / 1000)}s)`;
        dom.btnOpenReseal.disabled = true;
      } else {
        dom.btnOpenReseal.textContent = 'Re-Seal';
        dom.btnOpenReseal.disabled = false;
      }
    }

    // 2. Update Inspect / Cap 6s Security Lockout & 1-Minute Cap Turbo
    const target = state.selectedTowerId ? state.towerMap.get(state.selectedTowerId) : null;
    if (target && target.status === 'active' && state.activeTab === 'inspect') {
      const now = Date.now();
      const turboRem = Math.max(0, state.capTurboLocalUntil - now);
      const turboActive = turboRem > 0;
      const turboCost = state.features.capTurboCost || 120;
      const turboDur = state.features.capTurboDurationMs || 60000;
      const balance = state.me ? (state.me.credits || 0) : 0;

      dom.turboCard.classList.toggle('active', turboActive);
      if (turboActive) {
        dom.turboStatusBadge.textContent = `${(turboRem / 1000).toFixed(1)}s LEFT`;
        dom.turboStatusBadge.className = 'badge accent';
        dom.turboDesc.innerHTML = '<strong>0s Lockout Active</strong> — rapid-fire pattern retries with zero wait!';
        dom.turboMeterWrap.classList.remove('hidden');
        dom.turboProgressBar.style.width = `${Math.min(100, (turboRem / turboDur) * 100).toFixed(1)}%`;
        dom.btnActivateTurbo.classList.add('hidden');
        dom.btnTurboBuyCredits.classList.add('hidden');
      } else {
        dom.turboStatusBadge.textContent = `${turboCost} CR`;
        dom.turboStatusBadge.className = 'badge gold';
        dom.turboDesc.innerHTML = 'Skip the <strong>6s lockout timer</strong> for <strong>60 seconds</strong> of instant pattern retries.';
        dom.turboMeterWrap.classList.add('hidden');
        dom.btnActivateTurbo.classList.remove('hidden');
        const canAfford = balance >= turboCost;
        dom.btnActivateTurbo.textContent = canAfford
          ? `⚡ Activate 1-Min Turbo (${turboCost} CR)`
          : `Need ${turboCost - balance} More CR`;
        dom.btnActivateTurbo.disabled = !canAfford;
        dom.btnTurboBuyCredits.classList.toggle('hidden', canAfford);
      }

      if (turboActive) {
        dom.capLockoutBadge.textContent = `⚡ TURBO ${(turboRem / 1000).toFixed(1)}s`;
        dom.capLockoutBadge.className = 'badge accent';
        dom.capPadHint.innerHTML = '<strong>⚡ TURBO ON:</strong> Release after 6+ dots — <strong>0s lockout</strong>!';
        if (capPad.disabled) capPad.setDisabled(false);
      } else {
        dom.capPadHint.innerHTML = 'Release after 6+ dots to fire. Miss = <strong>6s security lockout</strong>.';
        const lockUntil = state.capLockouts.get(target.id) || 0;
        const lockRem = lockUntil - now;
        if (lockRem > 0) {
          dom.capLockoutBadge.textContent = `Locked ${(lockRem / 1000).toFixed(1)}s`;
          dom.capLockoutBadge.className = 'badge danger';
          capPad.setDisabled(true);
        } else {
          dom.capLockoutBadge.textContent = 'Ready to CAP';
          dom.capLockoutBadge.className = 'badge accent';
          if (capPad.disabled) capPad.setDisabled(false);
        }
      }
    }
  }

  function mainLoop(nowPerf) {
    drawSkyline(nowPerf);
    updateLiveTimers(nowPerf);
    animateShopPreviews(nowPerf);
    requestAnimationFrame(mainLoop);
  }

  // =========================================================
  // Skyline Pointer & Keyboard Controls
  // =========================================================
  function hitTestSkyline(clientX, clientY) {
    const rect = dom.skylineCanvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    // Iterate in reverse so closer/newer drawn items match cleanly
    for (let i = state.towerHitBoxes.length - 1; i >= 0; i--) {
      const b = state.towerHitBoxes[i];
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        return b.towerId;
      }
    }
    return null;
  }

  dom.skylineCanvas.addEventListener('pointerdown', (e) => {
    state.isDraggingSkyline = true;
    state.dragMoved = false;
    state.dragStartX = e.clientX;
    state.dragStartY = e.clientY;
    state.dragCamStartX = state.targetCamX;
    state.dragCamStartY = state.targetCamY;
    dom.skylineCanvas.setPointerCapture(e.pointerId);
  });

  dom.skylineCanvas.addEventListener('pointermove', (e) => {
    if (state.isDraggingSkyline) {
      const dx = e.clientX - state.dragStartX;
      const dy = e.clientY - state.dragStartY;
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
        state.dragMoved = true;
        state.followTowerId = null;
        dom.skylineCanvas.classList.add('dragging');
      }
      state.targetCamX = state.dragCamStartX - dx;
      state.targetCamY = clampTargetCamY(state.dragCamStartY + dy);
      return;
    }

    const hit = hitTestSkyline(e.clientX, e.clientY);
    state.hoveredTowerId = hit;
    dom.skylineCanvas.classList.toggle('pointer', Boolean(hit));
  });

  dom.skylineCanvas.addEventListener('pointerup', (e) => {
    const wasDrag = state.dragMoved;
    state.isDraggingSkyline = false;
    dom.skylineCanvas.classList.remove('dragging');
    if (!wasDrag) {
      const hit = hitTestSkyline(e.clientX, e.clientY);
      if (hit) {
        // Click ANY tower -> smoothly fly straight to the TOP of that tower!
        selectTower(hit, true);
      }
    }
  });

  dom.skylineCanvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    state.followTowerId = null;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      state.targetCamX += e.deltaX * 0.9;
    } else if (e.shiftKey) {
      state.targetCamX += e.deltaY * 0.9;
    } else {
      // Scroll up flies UP the skyline; scroll down descends toward ground
      state.targetCamY = clampTargetCamY(state.targetCamY - e.deltaY * 0.95);
    }
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    if (!dom.joinModal.classList.contains('hidden')) return;

    if (e.code === 'Space') {
      e.preventDefault();
      const mt = getMyActiveTower();
      if (mt) {
        sendWS({ type: 'boost', towerId: mt.id });
      }
    } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      state.followTowerId = null;
      state.targetCamX -= 160;
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      state.followTowerId = null;
      state.targetCamX += 160;
    } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
      state.followTowerId = null;
      state.targetCamY = clampTargetCamY(state.targetCamY + 180);
    } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
      state.followTowerId = null;
      state.targetCamY = clampTargetCamY(state.targetCamY - 180);
    } else if (e.key === 'g' || e.key === 'G') {
      state.followTowerId = null;
      state.targetCamY = 0;
    }
  });

  // =========================================================
  // Button & Modal Handlers
  // =========================================================
  function focusMyTower() {
    const active = getMyActiveTower();
    if (active) {
      selectTower(active.id, true);
      return;
    }
    // If you have no active tower yet, fly to your tallest capped tower (if any) while keeping My Tower open
    const myCapped = state.me
      ? state.towers
          .filter((t) => t.ownerId === state.me.id && t.status === 'capped')
          .sort((a, b) => b.floors - a.floors)
      : [];
    if (myCapped[0]) {
      state.selectedTowerId = myCapped[0].id;
      focusCameraOnTowerTop(myCapped[0]);
    }
    switchTab('mine');
  }

  dom.btnFocusMine.addEventListener('click', focusMyTower);

  dom.btnFocusTallestActive.addEventListener('click', () => {
    const active = state.towers.filter((t) => t.status === 'active').sort((a, b) => b.floors - a.floors);
    if (active[0]) selectTower(active[0].id, true);
  });

  dom.btnFocusTallest.addEventListener('click', () => {
    const sorted = [...state.towers].sort((a, b) => b.floors - a.floors);
    if (sorted[0]) selectTower(sorted[0].id, true);
  });

  dom.btnPanLeft.addEventListener('click', () => { state.followTowerId = null; state.targetCamX -= 220; });
  dom.btnPanRight.addEventListener('click', () => { state.followTowerId = null; state.targetCamX += 220; });
  dom.btnGround.addEventListener('click', () => { state.followTowerId = null; state.targetCamY = 0; });

  dom.tabMine.addEventListener('click', focusMyTower);
  dom.tabInspect.addEventListener('click', () => switchTab('inspect'));

  dom.btnCreateClear.addEventListener('click', () => createPad.clear());
  dom.btnCreateSubmit.addEventListener('click', () => {
    if (createPad.pattern.length < MIN_DOTS) return;
    sendWS({ type: 'create_tower', pattern: createPad.pattern, gridSize: state.createGridSize });
  });

  // 3x3 / 4x4 Grid Size Switcher & 500 CR Mega Grid Unlock
  dom.btnCreateGrid3.addEventListener('click', () => {
    dom.createGridError.classList.add('hidden');
    state.createGridSize = 3;
    createPad.setGridSize(3);
    updateSidePanel();
  });

  dom.btnCreateGrid4.addEventListener('click', () => {
    dom.createGridError.classList.add('hidden');
    if (state.me && state.me.hasBigGrid) {
      state.createGridSize = 4;
      createPad.setGridSize(4);
      updateSidePanel();
    } else {
      const cost = state.features.bigGridCost || 500;
      const bal = state.me ? (state.me.credits || 0) : 0;
      if (bal < cost) {
        dom.createGridError.textContent = `Need ${cost - bal} more CR to unlock the 4×4 Mega Grid (${cost} CR).`;
        dom.createGridError.classList.remove('hidden');
        openCreditsStore();
        return;
      }
      sendWS({ type: 'unlock_big_grid' });
    }
  });

  dom.btnCreateGridBuyCredits.addEventListener('click', openCreditsStore);

  dom.btnMineUnlockBigGrid.addEventListener('click', () => {
    dom.mineBigGridError.classList.add('hidden');
    const cost = state.features.bigGridCost || 500;
    const bal = state.me ? (state.me.credits || 0) : 0;
    if (bal < cost) {
      openCreditsStore();
      return;
    }
    sendWS({ type: 'unlock_big_grid' });
  });

  dom.btnResealGrid3.addEventListener('click', () => {
    state.resealGridSize = 3;
    resealPad.setGridSize(3);
    updateSidePanel();
  });

  dom.btnResealGrid4.addEventListener('click', () => {
    if (!state.me || !state.me.hasBigGrid) return;
    state.resealGridSize = 4;
    resealPad.setGridSize(4);
    updateSidePanel();
  });

  dom.btnUncapGrid3.addEventListener('click', () => {
    state.uncapGridSize = 3;
    uncapPad.setGridSize(3);
    updateSidePanel();
  });

  dom.btnUncapGrid4.addEventListener('click', () => {
    if (!state.me || !state.me.hasBigGrid) return;
    state.uncapGridSize = 4;
    uncapPad.setGridSize(4);
    updateSidePanel();
  });

  // 1-Minute Cap Turbo (0s Lockout)
  dom.btnActivateTurbo.addEventListener('click', () => {
    dom.turboError.classList.add('hidden');
    sendWS({ type: 'activate_turbo' });
  });
  dom.btnTurboBuyCredits.addEventListener('click', openCreditsStore);

  dom.btnMineNewTower.addEventListener('click', () => {
    state.mineCreatingNew = true;
    dom.createError.classList.add('hidden');
    createPad.clear();
    updateSidePanel();
  });

  dom.btnCancelNewTower.addEventListener('click', () => {
    state.mineCreatingNew = false;
    updateSidePanel();
  });

  dom.btnBoost.addEventListener('click', () => {
    const mt = getMyActiveTower();
    if (mt) sendWS({ type: 'boost', towerId: mt.id });
  });

  dom.btnToggleMySeal.addEventListener('click', () => {
    state.hideMySeal = !state.hideMySeal;
    updateSidePanel();
  });

  dom.btnOpenReseal.addEventListener('click', () => {
    state.resealOpen = !state.resealOpen;
    dom.resealDrawer.classList.toggle('hidden', !state.resealOpen);
    if (state.resealOpen) {
      const mt = getMyActiveTower();
      state.resealGridSize = mt && mt.gridSize === 4 ? 4 : (state.me && state.me.hasBigGrid ? state.resealGridSize : 3);
      resealPad.setGridSize(state.resealGridSize);
      resealPad.clear();
      updateSidePanel();
    }
  });

  dom.btnResealCancel.addEventListener('click', () => {
    state.resealOpen = false;
    dom.resealDrawer.classList.add('hidden');
  });

  dom.btnResealSubmit.addEventListener('click', () => {
    if (resealPad.pattern.length < MIN_DOTS) return;
    const mt = getMyActiveTower();
    sendWS({
      type: 'reseal',
      pattern: resealPad.pattern,
      gridSize: state.resealGridSize,
      towerId: mt ? mt.id : undefined,
    });
  });

  dom.btnUncapClear.addEventListener('click', () => uncapPad.clear());
  dom.btnUncapSubmit.addEventListener('click', () => {
    if (!state.selectedTowerId || uncapPad.pattern.length < MIN_DOTS) return;
    sendWS({
      type: 'uncap_tower',
      towerId: state.selectedTowerId,
      pattern: uncapPad.pattern,
      gridSize: state.uncapGridSize,
    });
  });

  dom.btnSound.addEventListener('click', () => {
    sfx.enabled = !sfx.enabled;
    dom.btnSound.textContent = sfx.enabled ? 'SFX: ON' : 'SFX: OFF';
  });

  // Purchase Credits Modal
  dom.btnBuyCredits.addEventListener('click', openCreditsStore);
  dom.btnRestorePurchases.addEventListener('click', handleRestorePurchases);
  dom.btnShopBuyCredits.addEventListener('click', () => {
    dom.shopModal.classList.add('hidden');
    openCreditsStore();
  });
  dom.btnUncapBuyCredits.addEventListener('click', openCreditsStore);
  dom.btnCreditsClose.addEventListener('click', () => dom.creditsModal.classList.add('hidden'));
  dom.creditsModal.addEventListener('click', (e) => {
    if (e.target === dom.creditsModal) dom.creditsModal.classList.add('hidden');
  });

  // Tower Tops Shop Modal
  dom.btnShop.addEventListener('click', openShop);
  dom.btnOpenShopInline.addEventListener('click', openShop);
  dom.btnShopClose.addEventListener('click', () => dom.shopModal.classList.add('hidden'));
  dom.btnShopReset.addEventListener('click', () => sendWS({ type: 'equip_top', topId: 'default' }));
  dom.shopModal.addEventListener('click', (e) => {
    if (e.target === dom.shopModal) dom.shopModal.classList.add('hidden');
  });

  // Leaderboard Modal
  dom.btnLeaderboard.addEventListener('click', () => {
    renderLeaderboard();
    dom.lbModal.classList.remove('hidden');
  });
  dom.btnLbClose.addEventListener('click', () => dom.lbModal.classList.add('hidden'));
  dom.lbModal.addEventListener('click', (e) => {
    if (e.target === dom.lbModal) dom.lbModal.classList.add('hidden');
  });
  dom.lbTabTowers.addEventListener('click', () => {
    dom.lbTabTowers.classList.add('active');
    dom.lbTabCappers.classList.remove('active');
    dom.lbListTowers.classList.remove('hidden');
    dom.lbListCappers.classList.add('hidden');
  });
  dom.lbTabCappers.addEventListener('click', () => {
    dom.lbTabCappers.classList.add('active');
    dom.lbTabTowers.classList.remove('active');
    dom.lbListCappers.classList.remove('hidden');
    dom.lbListTowers.classList.add('hidden');
  });

  // Join / Profile Modal
  function buildColorPicker() {
    dom.colorPicker.innerHTML = '';
    PALETTE.forEach((col) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `color-swatch ${col === state.playerColor ? 'selected' : ''}`;
      btn.style.background = col;
      btn.style.color = col;
      btn.addEventListener('click', () => {
        state.playerColor = col;
        buildColorPicker();
      });
      dom.colorPicker.appendChild(btn);
    });
  }

  dom.btnProfile.addEventListener('click', () => {
    dom.inputName.value = state.playerName;
    buildColorPicker();
    dom.joinModal.classList.remove('hidden');
  });

  dom.joinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = dom.inputName.value.trim();
    if (!name) return;
    state.playerName = name;
    state.joined = true;
    localStorage.setItem('skycap_name', state.playerName);
    localStorage.setItem('skycap_color', state.playerColor);
    updateProfileBadge();
    createPad.setColor(state.playerColor);
    dom.joinModal.classList.add('hidden');

    sendWS({
      type: 'join',
      id: state.playerId || undefined,
      name: state.playerName,
      color: state.playerColor,
    });
  });

  // Boot — skip intro modal for returning players with a saved callsign!
  dom.inputName.value = state.playerName || '';
  buildColorPicker();
  updateProfileBadge();
  if (state.playerName && state.playerName.trim().length > 0) {
    state.joined = true;
    dom.joinModal.classList.add('hidden');
  }
  connectWS();
  requestAnimationFrame(mainLoop);
})();
