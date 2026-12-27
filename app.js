/*
 * Pick Red (撿紅點) — Main UI & Session Controller
 * Features:
 *   - Dynamic 2-4 player table with 1-4 Humans + AI backfill (Lv.1-6)
 *   - Select hand card -> auto-highlight matching table cards (sum to 10 / 10-J-Q-K same rank)
 *   - Automatic stock flip after each hand play + flip-choice target selector when multiple matches
 *   - 52-card 4x13 Card Tracker matrix (Unseen / Hand / Table / Captured) highlighting key red cards & ♠A
 *   - Per-player captured reds breakdown + bonus tags (Double Red 5 / Sweep / All-Red)
 *   - Pass & Play fullscreen anti-peek curtain; Undo iron law (AI always grants; Humans use Request/Reply)
 *   - Online P2P with Mental Poker SRA one-shot deal + progressive flipNextPublicCard() decryption
 *   - Real-time Assistant ("◎ Eval") with expected-point rankings, safe-discard warnings & opponentLevel win rate
 *   - Record export/download/paste-restore (PICK-RED-RECORD v1) + 10 endgame puzzles + Share QR SVG
 *   - Safe persistent storage wrapper (schemaVersion: 1, solo/multi separated) + fatal error escape hatch
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(() => {
  'use strict';

  const PC = window.PokerCards;
  const Core = window.PickRedCore;
  const AI = window.PickRedAI;
  const MP = window.MentalPoker;

  const STORAGE_KEY = 'pick-red:state:v1';
  const SCHEMA_VERSION = 1;
  const DEFAULT_PREFS = {
    schemaVersion: SCHEMA_VERSION,
    lang: null,
    felt: 'pine',
    shellTheme: 'warm',
    shellCustomColor: '#e6dfd3',
    sideWidth: 344,
    fourColor: false,
    sortMode: 'rank',
    trackerSort: 'points',
    aiLevel: 3,
    evalOn: false,
    soloScores: [0, 0, 0, 0],
    multiScores: [0, 0, 0, 0],
    soloRounds: 0,
    multiRounds: 0
  };

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return Object.assign({}, DEFAULT_PREFS);
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== SCHEMA_VERSION) {
        return Object.assign({}, DEFAULT_PREFS);
      }
      return Object.assign({}, DEFAULT_PREFS, parsed, {
        soloScores: Array.isArray(parsed.soloScores) && parsed.soloScores.length === 4 ? parsed.soloScores.slice() : [0, 0, 0, 0],
        multiScores: Array.isArray(parsed.multiScores) && parsed.multiScores.length === 4 ? parsed.multiScores.slice() : [0, 0, 0, 0]
      });
    } catch {
      return Object.assign({}, DEFAULT_PREFS);
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch { /* Safe fallback in restricted/private mode */ }
  }

  function showFatal(msg) {
    const ov = document.getElementById('fatalOverlay');
    const txt = document.getElementById('fatalMsg');
    if (txt) txt.textContent = String(msg || 'Unknown error');
    if (ov) ov.hidden = false;
  }
  window.addEventListener('error', ev => { if (ev?.error) showFatal(ev.error.message); });
  window.addEventListener('unhandledrejection', ev => {
    const msg = ev?.reason?.message || String(ev?.reason || '');
    if (msg && !/AbortError|NotAllowedError|clipboard/i.test(msg)) console.warn('Unhandled:', msg);
  });

  // ---- Runtime State ----
  let prefs = loadPrefs();
  let currentLang = 'en';
  let playMode = 'solo'; // 'solo' | 'local' | 'p2p'
  let viewingSeat = 0;
  let isSpectator = false;
  let rules = Core.normalizeRules(Core.DEFAULT_RULES);
  let seatTypes = ['human', 'ai', 'ai', 'ai'];
  let aiLevels = [3, 3, 3, 3];
  let assistPolicy = 'off'; // 'off' | 'all' | 'seat0'
  let gameState = null;
  let undoStack = [];
  let redoStack = [];
  let selectedCard = null; // single hand card selected (or pendingFlipCard during flip_choose)
  let hintedAction = null; // { card, targets }
  let lastEval = null;
  let aiTimer = null;
  let toastTimer = null;
  let newRoundConfirmTimer = null;
  let newRoundArmed = false;
  let resetScoreConfirmTimer = null;
  let resetScoreArmed = false;
  let flipHighlightTimer = null;
  let flipFresh = false;
  let shareResultText = '';
  let activeTab = 'table';
  let activeSideTab = 'tracker';
  let curtainLocked = false;
  let pendingUndoFrom = null;
  let reviewOverlayHidden = false;

  // P2P State (Mental Poker progressive stock flip)
  let transport = null;
  let p2pRoomCode = '';
  let p2pPeers = new Map();
  let p2pIsHost = false;
  let p2pMySeat = 0;
  let p2pSpectatorCount = 0;
  let p2pReconnectTimers = new Map();
  let p2pMpSession = null;
  let p2pTableSlots = 4;
  let p2pLastSeq = -1;
  let p2pLastRoundNo = -1;
  let p2pPendingAction = false;
  let p2pPendingTimer = null;
  let roundScoreCommitted = false;
  let localReqSeq = 0;

  function genReqId() {
    return (playMode === 'p2p' ? 'p' + p2pMySeat : 'l') + '_' + (++localReqSeq) + '_' + Date.now().toString(36);
  }

  function clearPendingAction() {
    p2pPendingAction = false;
    if (p2pPendingTimer) { clearTimeout(p2pPendingTimer); p2pPendingTimer = null; }
  }

  function cleanupTimers() {
    clearTimeout(aiTimer);
    aiTimer = null;
    clearTimeout(newRoundConfirmTimer);
    newRoundConfirmTimer = null;
    newRoundArmed = false;
    clearTimeout(resetScoreConfirmTimer);
    resetScoreConfirmTimer = null;
    resetScoreArmed = false;
    clearTimeout(flipHighlightTimer);
    flipHighlightTimer = null;
    flipFresh = false;
    clearPendingAction();
    p2pReconnectTimers.forEach(clearTimeout);
    p2pReconnectTimers.clear();
  }

  function disarmNewRound() {
    clearTimeout(newRoundConfirmTimer);
    newRoundConfirmTimer = null;
    newRoundArmed = false;
    const btn = $('newRoundBtn');
    if (btn) {
      btn.classList.remove('confirm-armed');
      btn.textContent = t('newRound');
    }
  }

  function disarmResetScore() {
    clearTimeout(resetScoreConfirmTimer);
    resetScoreConfirmTimer = null;
    resetScoreArmed = false;
    const btn = $('resetScoreBtn');
    if (btn) {
      btn.classList.remove('confirm-armed');
      btn.textContent = t('resetScores');
    }
  }

  function cleanupSession() {
    cleanupTimers();
    if (transport) { transport.close(); transport = null; }
    p2pPeers.clear();
    p2pSpectatorCount = 0;
    p2pMpSession = null;
    p2pRoomCode = '';
    p2pLastSeq = -1;
    p2pLastRoundNo = -1;
    pendingUndoFrom = null;
  }

  function getStockCount(st) {
    if (!st) return 0;
    return typeof st.stockCount === 'number' ? st.stockCount : (Array.isArray(st.stock) ? st.stock.length : 0);
  }

  const $ = id => document.getElementById(id);

  function t(key, vars) {
    const dict = messages[currentLang] || messages.en;
    let str = dict[key] ?? messages.en[key] ?? '';
    if (vars) {
      for (const [k, v] of Object.entries(vars)) str = str.replaceAll('{' + k + '}', String(v));
    }
    return str;
  }

  function formatPlainCard(id) { return PC.cardLabel(id); }

  function showToast(text) {
    const el = $('appToast');
    if (!el) return;
    el.textContent = text;
    if (typeof el.showPopover === 'function') {
      try { el.showPopover(); } catch { el.hidden = false; }
    } else {
      el.hidden = false;
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (typeof el.hidePopover === 'function') {
        try { el.hidePopover(); } catch { el.hidden = true; }
      } else {
        el.hidden = true;
      }
    }, 1900);
  }

  function resolveInitialLang() {
    const qLang = new URLSearchParams(location.search).get('lang');
    if (qLang && messages[qLang]) return qLang;
    if (qLang) {
      const m = matchLanguage(qLang);
      if (m) return m;
    }
    if (prefs.lang && messages[prefs.lang]) return prefs.lang;
    return detectLanguage(navigator.languages, navigator.language);
  }

  function applyLanguage(lang) {
    currentLang = messages[lang] ? lang : 'en';
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('appTitle');

    for (const el of document.querySelectorAll('[data-text]')) {
      const k = el.dataset.text;
      if (k === 'helpSections') continue;
      if (messages.en[k]) el.textContent = t(k);
    }

    for (const k of ['helpPlay', 'helpScoring', 'helpUndo', 'helpEval', 'helpCrypto', 'helpLeisure']) {
      const p = document.querySelector('.help-sections [data-text="' + k + '"]');
      if (p) {
        p.replaceChildren();
        const raw = t(k);
        const parts = raw.split(/\*\*([^*]+)\*\*/g);
        parts.forEach((part, idx) => {
          if (idx % 2 === 1) {
            const strong = document.createElement('strong');
            strong.textContent = part;
            p.append(strong);
          } else if (part) {
            p.append(document.createTextNode(part));
          }
        });
      }
    }

    const verEl = $('version');
    if (verEl) verEl.textContent = RELEASE + ' by TaiOne';

    const lvlSel = $('levelSelect');
    if (lvlSel) {
      const curVal = String(prefs.aiLevel);
      lvlSel.replaceChildren();
      for (let i = 1; i <= 6; i++) {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = t('aiLevel', { n: i });
        lvlSel.append(opt);
      }
      lvlSel.value = curVal;
      lvlSel.setAttribute('aria-label', t('levelLabel'));
    }

    const langSel = $('language');
    if (langSel && !langSel.options.length) populateLangSelect();
    if (langSel) {
      langSel.options[0].textContent = t('auto');
      langSel.value = prefs.lang || '';
      langSel.setAttribute('aria-label', t('language'));
    }

    if (gameState && playMode !== 'p2p') {
      gameState.seatNames = defaultSeatNames(gameState.rules.playerCount);
    }

    const offlineEl = $('offline');
    if (offlineEl) offlineEl.setAttribute('download', 'pick-red.html');
    const rcBtn = $('resultCloseBtn');
    if (rcBtn) rcBtn.setAttribute('aria-label', t('close'));
    const swatchKeys = {
      warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss',
      stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut'
    };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const label = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (label) { btn.setAttribute('aria-label', label); btn.title = label; }
    });
    $('helpShellSwatches')?.setAttribute('aria-label', t('shellTheme'));
    $('helpShellColor')?.setAttribute('aria-label', t('shellCustom'));
    const customWrap = $('helpShellColor')?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.title = t('shellCustom');

    renderAll();
  }

  function populateLangSelect() {
    const sel = $('language');
    if (!sel) return;
    sel.replaceChildren();
    const autoOpt = document.createElement('option');
    autoOpt.value = '';
    autoOpt.textContent = t('auto');
    sel.append(autoOpt);
    for (const [code, dict] of Object.entries(messages)) {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = dict.name;
      sel.append(opt);
    }
  }

  function compassKey(seat, n) {
    if (n === 2) return seat === 0 ? 'south' : 'north';
    if (n === 3) return ['south', 'west', 'east'][seat] || 'south';
    return ['south', 'west', 'north', 'east'][seat] || 'south';
  }

  function seatNameWithYou(seat, n) {
    return t('seatWithYou', { seat: t(compassKey(seat, n)) });
  }

  function defaultSeatNames(n) {
    if (playMode === 'local') {
      return Array.from({ length: n }, (_, i) => t('seatLabel', { n: i + 1 }));
    }
    return Array.from({ length: n }, (_, i) => (i === 0 ? seatNameWithYou(i, n) : t(compassKey(i, n))));
  }

  function displaySeatName(seat) {
    if (!gameState) return '';
    const n = gameState.rules.playerCount;
    if (playMode === 'local') return gameState.seatNames[seat] || t('seatLabel', { n: seat + 1 });
    const base = t(compassKey(seat, n));
    if (!isSpectator && seat === viewingSeat) return t('seatWithYou', { seat: base });
    return base;
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--danger', '--suit-red'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, r) {
    return [a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r, a[2] + (b[2] - a[2]) * r];
  }
  function relLum(rgb) {
    const f = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = prefs.shellTheme || 'warm';
    const customHex = parseHexColor(prefs.shellCustomColor) ? prefs.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#284a3b');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f4ec');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      root.style.setProperty('--suit-red', tone === 'dark' ? '#ff8c82' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === (SHELL_PRESETS[theme] ? theme : (theme === 'custom' ? '' : 'warm'));
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const customInp = $('helpShellColor');
    if (customInp) customInp.value = customHex;
    const customWrap = customInp?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.classList.toggle('active', theme === 'custom');
  }
  function clampSideWidth(w) {
    const maxW = Math.min(640, Math.max(300, Math.round(window.innerWidth * 0.5)));
    return Math.max(300, Math.min(maxW, Math.round(Number(w) || 344)));
  }
  function applySideWidth(w) {
    const clamped = clampSideWidth(w);
    document.documentElement.style.setProperty('--side-w', clamped + 'px');
    const rz = $('paneResizer');
    if (rz) {
      rz.setAttribute('aria-valuenow', String(clamped));
      rz.setAttribute('aria-valuemax', String(Math.min(640, Math.max(300, Math.round(window.innerWidth * 0.5)))));
    }
    return clamped;
  }
  function initPaneResizer() {
    applySideWidth(prefs.sideWidth || 344);
    const rz = $('paneResizer');
    if (!rz) return;
    let dragging = false, startX = 0, startW = 344;
    rz.addEventListener('pointerdown', ev => {
      if (window.innerWidth < 960) return;
      dragging = true; startX = ev.clientX; startW = clampSideWidth(prefs.sideWidth || 344);
      rz.classList.add('dragging'); rz.setPointerCapture?.(ev.pointerId); ev.preventDefault();
    });
    rz.addEventListener('pointermove', ev => {
      if (!dragging) return;
      const isRtl = document.documentElement.dir === 'rtl';
      prefs.sideWidth = applySideWidth(startW + (isRtl ? (ev.clientX - startX) : (startX - ev.clientX)));
    });
    const endDrag = () => { if (!dragging) return; dragging = false; rz.classList.remove('dragging'); savePrefs(); };
    rz.addEventListener('pointerup', endDrag);
    rz.addEventListener('pointercancel', endDrag);
    rz.addEventListener('dblclick', () => { prefs.sideWidth = applySideWidth(344); savePrefs(); });
    rz.addEventListener('keydown', ev => {
      const step = ev.shiftKey ? 32 : 16;
      const isRtl = document.documentElement.dir === 'rtl';
      let next = null;
      if (ev.key === 'ArrowLeft') next = (prefs.sideWidth || 344) + (isRtl ? -step : step);
      else if (ev.key === 'ArrowRight') next = (prefs.sideWidth || 344) + (isRtl ? step : -step);
      else if (ev.key === 'Home') next = 344;
      if (next != null) { ev.preventDefault(); prefs.sideWidth = applySideWidth(next); savePrefs(); }
    });
    window.addEventListener('resize', () => { if (window.innerWidth >= 960) applySideWidth(prefs.sideWidth || 344); });
  }

  function applyAppearance() {
    document.documentElement.dataset.felt = prefs.felt || 'pine';
    const feltEl = $('helpFeltSelect');
    if (feltEl) feltEl.value = prefs.felt || 'pine';
    const fcEl = $('helpFourColor');
    if (fcEl) fcEl.checked = Boolean(prefs.fourColor);
    applyShellTheme();
  }

  function isEvalAllowed() {
    if (isSpectator) return false;
    if (playMode === 'solo' || (gameState && gameState.puzzleId)) return true;
    if (assistPolicy === 'all') return true;
    if (assistPolicy === 'seat0' && viewingSeat === 0) return true;
    return false;
  }

  function isMultiScoreMode() { return playMode === 'local' || playMode === 'p2p'; }
  function currentTotals() { return isMultiScoreMode() ? prefs.multiScores : prefs.soloScores; }

  function addRoundScores(netScores, sign = 1) {
    if (gameState && gameState.puzzleId) return;
    const arr = isMultiScoreMode() ? prefs.multiScores : prefs.soloScores;
    for (let s = 0; s < netScores.length; s++) arr[s] = (arr[s] || 0) + (netScores[s] || 0) * sign;
    if (isMultiScoreMode()) prefs.multiRounds = Math.max(0, (prefs.multiRounds || 0) + sign);
    else prefs.soloRounds = Math.max(0, (prefs.soloRounds || 0) + sign);
    savePrefs();
  }

  function ruleSummaryLabel() {
    const map = {
      taiwan: 'presetTaiwan',
      pureRed: 'presetPureRed',
      bonusHeavy: 'presetBonusHeavy',
      casual: 'presetCasual'
    };
    const n = gameState ? gameState.rules.playerCount : rules.playerCount;
    const th = Core.thresholdForRules(gameState ? gameState.rules : rules);
    const base = map[rules.preset] ? t(map[rules.preset]) : Core.encodeRules(rules);
    return `${base} · ${n}P · ${t('thresholdShort', { n: th })}`;
  }

  window.pickRedCanReload = () => !gameState || gameState.history.length === 0 || gameState.phase === 'ended';

  // ---- Start New Round / Puzzle ----
  function startNewRound(opts) {
    clearTimeout(aiTimer);
    aiTimer = null;
    disarmNewRound();
    clearTimeout(flipHighlightTimer);
    flipHighlightTimer = null;
    flipFresh = false;
    clearPendingAction();
    selectedCard = null;
    hintedAction = null;
    lastEval = null;
    reviewOverlayHidden = false;
    roundScoreCommitted = false;
    undoStack = [];
    redoStack = [];

    const o = opts || {};
    const prevWinners = gameState && gameState.winners.length ? gameState.winners : [0];
    const roundNo = (o.resetRound || !gameState) ? 1 : (gameState.roundNo + 1);
    const n = rules.playerCount;
    const starter = o.resetRound ? 0 : (prevWinners[0] % n);

    if (o.puzzleId) {
      gameState = Core.createPuzzleState(o.puzzleId);
      rules = gameState.rules;
      gameState.seatNames = defaultSeatNames(gameState.rules.playerCount);
      viewingSeat = gameState.turn;
      playMode = 'solo';
      curtainLocked = false;
    } else if (o.customState) {
      gameState = o.customState;
      rules = gameState.rules;
      gameState.seatNames = defaultSeatNames(gameState.rules.playerCount);
      viewingSeat = gameState.turn;
      curtainLocked = false;
    } else {
      let hands = null, table = null, stock = null;
      if (playMode === 'p2p' && p2pIsHost && MP) {
        const pids = Array.from({ length: n }, (_, i) => 'S' + i);
        const hs = Core.handSizeForPlayers(n);
        p2pMpSession = MP.runFullProtocol(pids, { deckSize: 52, handSize: hs });
        const dealt = p2pMpSession.dealHands();
        hands = pids.map(id => dealt[id]);
        // Opening 4 public table cards flipped progressively via Mode B flipNextPublicCard()!
        table = [];
        for (let i = 0; i < 4; i++) {
          const fl = p2pMpSession.flipNextPublicCard();
          if (fl) table.push(fl.card);
        }
        p2pTableSlots = 4;
        // Remaining 24 slots stay sealed in p2pMpSession until each turn triggers flipNextPublicCard()!
        stock = p2pMpSession.plan.publicStock.slice(p2pTableSlots).map((_, idx) => -(idx + 1)); // placeholder hidden markers (never decrypted early!)
      }

      gameState = Core.createGameState({
        rules,
        hands,
        table,
        stock,
        roundNo,
        starter,
        turn: starter,
        seatTypes: seatTypes.slice(0, n),
        aiLevels: aiLevels.slice(0, n),
        seatNames: defaultSeatNames(n),
        assistPolicy,
        cryptoProofVerified: null
      });
      viewingSeat = playMode === 'local'
        ? (gameState.seatTypes[gameState.turn] === 'human' ? gameState.turn : gameState.seatTypes.indexOf('human'))
        : (playMode === 'p2p' ? p2pMySeat : 0);
      if (viewingSeat < 0) viewingSeat = 0;
      curtainLocked = playMode === 'local' && gameState.seatTypes[gameState.turn] === 'human';
    }

    if (playMode === 'p2p' && p2pIsHost) {
      broadcastP2PDeal();
    }

    renderAll();
    if (prefs.evalOn && isEvalAllowed() && isMyActiveTurn()) refreshEval();
    scheduleAIIfNeeded();
  }

  function isMyActiveTurn() {
    if (!gameState || gameState.phase !== 'playing' || isSpectator) return false;
    if (playMode === 'p2p' && !p2pIsHost && p2pPendingAction) return false;
    if (playMode === 'local') {
      return !curtainLocked && gameState.seatTypes[gameState.turn] === 'human';
    }
    return gameState.turn === viewingSeat && gameState.seatTypes[viewingSeat] === 'human';
  }

  function scheduleAIIfNeeded(delayMs = 440) {
    clearTimeout(aiTimer);
    aiTimer = null;
    if (!gameState || gameState.phase !== 'playing') return;
    if (playMode === 'p2p' && !p2pIsHost) return;
    const seat = gameState.turn;
    if (gameState.seatTypes[seat] !== 'ai') return;
    const epoch = gameState.controllerEpoch || 0;
    const expectedSeq = gameState.seq || 0;
    aiTimer = setTimeout(() => {
      aiTimer = null;
      if (!gameState || gameState.phase !== 'playing' || gameState.turn !== seat) return;
      if (gameState.seatTypes[seat] !== 'ai') return;
      if ((gameState.controllerEpoch || 0) !== epoch || (gameState.seq || 0) !== expectedSeq) return;
      const vis = Core.makeVisibleState(gameState, seat);
      const lvl = gameState.aiLevels[seat] || prefs.aiLevel || 3;
      const act = AI.chooseAction(vis, lvl, { rollouts: lvl === 6 ? 12 : 5, budgetMs: lvl === 6 ? 240 : 120 });
      commitAction(seat, act.card, act.targets, { fromAI: true, controllerEpoch: epoch, seq: expectedSeq });
    }, delayMs);
  }

  function commitAction(seat, card, targets, meta) {
    if (!gameState || gameState.phase !== 'playing') return false;
    const m = meta || {};
    const reqId = m.reqId || genReqId();
    if (playMode === 'p2p' && !p2pIsHost && !m.fromNet) {
      if (p2pPendingAction) return false;
      p2pPendingAction = true;
      clearTimeout(p2pPendingTimer);
      p2pPendingTimer = setTimeout(() => {
        clearPendingAction();
        renderAll();
      }, 4000);
      transport.sendTo(transport.hostPeerId, { type: 'action', seat, card, targets, reqId, seq: gameState.seq || 0 });
      selectedCard = null;
      renderAll();
      return true;
    }

    const actionOpts = { reqId };
    if (typeof m.controllerEpoch === 'number') actionOpts.controllerEpoch = m.controllerEpoch;
    if (typeof m.seq === 'number') actionOpts.seq = m.seq;

    // Validate before advancing Mental Poker stock decryption so rejected/duplicate actions never leak or desync stock!
    const preCheck = Core.applyAction(gameState, seat, card, targets, Object.assign({}, actionOpts, { deferFlip: true }));
    if (!preCheck.ok) {
      if (!m.fromNet) showToast(t('errInvalidAction'));
      return false;
    }
    if (preCheck.ignored) return true;

    const prevSnapshot = Core.cloneState(gameState);
    let forcedFlipCard = undefined;

    // P2P Mental Poker Mode B: Decrypt the next single public stock card JUST-IN-TIME on hand play!
    if (playMode === 'p2p' && p2pIsHost && p2pMpSession && gameState.step === 'hand' && getStockCount(gameState) > 0) {
      const fl = p2pMpSession.flipNextPublicCard();
      if (fl) {
        forcedFlipCard = fl.card;
        transport.broadcast({ type: 'mp_card_key', scope: 'public', slot: fl.slot, card: fl.card, tokens: fl.tokens });
      }
    }

    const res = Core.applyAction(gameState, seat, card, targets, Object.assign({}, actionOpts, { forcedFlipCard }));
    if (!res.ok) {
      if (!m.fromNet) showToast(t('errInvalidAction'));
      return false;
    }
    if (res.ignored) return true;
    undoStack.push(prevSnapshot);
    redoStack = [];
    gameState = res.state;
    selectedCard = gameState.step === 'flip_choose' ? gameState.pendingFlipCard : null;
    hintedAction = null;
    lastEval = null;

    // Check sweep toast & highlight fresh stock flip with breathing room before next AI turn
    disarmNewRound();
    const lastHist = gameState.history[gameState.history.length - 1];
    const hadFlip = Boolean(lastHist && lastHist.action === 'flip');
    if (hadFlip) {
      flipFresh = true;
      clearTimeout(flipHighlightTimer);
      flipHighlightTimer = setTimeout(() => {
        flipHighlightTimer = null;
        flipFresh = false;
        const slot = $('lastFlipSlot');
        if (slot) slot.classList.remove('flip-fresh');
      }, 650);
    }
    if (lastHist && lastHist.swept) showToast(t('toastSweep', { name: displaySeatName(lastHist.seat) }));
    else if (gameState.step === 'flip_choose' && isMyActiveTurn()) showToast(t('toastFlipChoose'));

    if (gameState.phase === 'ended') {
      if (playMode === 'p2p' && p2pMpSession) {
        const proof = p2pMpSession.buildProofBundle();
        const ver = MP.verifyProofBundle(proof);
        gameState.cryptoProofVerified = ver.ok;
        if (p2pIsHost) transport.broadcast({ type: 'proof', proof, verified: ver.ok });
      }
      if (!roundScoreCommitted) {
        addRoundScores(gameState.netScores, 1);
        roundScoreCommitted = true;
      }
      reviewOverlayHidden = false;
    }

    if (playMode === 'p2p' && p2pIsHost) {
      broadcastP2PState();
    }

    // Pass-and-Play anti-peek curtain whenever turn moves to a human player
    if (playMode === 'local' && gameState.phase === 'playing') {
      const nextSeat = gameState.turn;
      if (nextSeat !== seat && gameState.seatTypes[nextSeat] === 'human') {
        viewingSeat = nextSeat;
        curtainLocked = true;
      }
    }

    renderAll();
    if (prefs.evalOn && isEvalAllowed() && isMyActiveTurn()) refreshEval();
    scheduleAIIfNeeded(hadFlip ? 650 : 440);
    return true;
  }

  // ---- Undo / Forward Iron Law ----
  function handleUndo() {
    if (!undoStack.length) return;
    if (playMode === 'p2p') {
      const humanCount = gameState.seatTypes.filter(x => x === 'human').length;
      if (humanCount <= 1) {
        applyUndoStep();
        if (p2pIsHost) broadcastP2PState();
      } else {
        const msg = { type: 'undo_req', fromSeat: viewingSeat, name: displaySeatName(viewingSeat) };
        if (p2pIsHost) transport.broadcast(msg, 'player');
        else transport.sendTo(transport.hostPeerId, msg);
        showToast(t('undoRequestTitle') + '…');
      }
      return;
    }
    if (playMode === 'local') {
      const humanCount = gameState.seatTypes.filter(x => x === 'human').length;
      if (humanCount >= 2) {
        pendingUndoFrom = 'local';
        $('undoReqDesc').textContent = t('undoRequestDesc', { name: displaySeatName(viewingSeat) });
        $('undoReqDialog').showModal();
        return;
      }
    }
    // Solo vs AI: ALWAYS granted freely (pop back to player's own action!)
    clearTimeout(aiTimer);
    aiTimer = null;
    if (gameState.phase === 'ended' && roundScoreCommitted) {
      addRoundScores(gameState.netScores, -1);
      roundScoreCommitted = false;
    }
    const nextSeq = (gameState.seq || 0) + 1;
    const nextEpoch = (gameState.controllerEpoch || 0) + 1;
    let popped = undoStack.pop();
    redoStack.push(Core.cloneState(gameState));
    while (undoStack.length && popped.seatTypes[popped.turn] === 'ai') {
      redoStack.push(popped);
      popped = undoStack.pop();
    }
    gameState = popped;
    gameState.seq = nextSeq;
    gameState.controllerEpoch = nextEpoch;
    selectedCard = gameState.step === 'flip_choose' ? gameState.pendingFlipCard : null;
    hintedAction = null;
    lastEval = null;
    reviewOverlayHidden = true;
    renderAll();
    if (prefs.evalOn && isEvalAllowed() && isMyActiveTurn()) refreshEval();
  }

  function applyUndoStep() {
    if (!undoStack.length) return;
    clearTimeout(aiTimer);
    aiTimer = null;
    if (gameState.phase === 'ended' && roundScoreCommitted) {
      addRoundScores(gameState.netScores, -1);
      roundScoreCommitted = false;
    }
    const nextSeq = (gameState.seq || 0) + 1;
    const nextEpoch = (gameState.controllerEpoch || 0) + 1;
    redoStack.push(Core.cloneState(gameState));
    gameState = undoStack.pop();
    gameState.seq = nextSeq;
    gameState.controllerEpoch = nextEpoch;
    selectedCard = gameState.step === 'flip_choose' ? gameState.pendingFlipCard : null;
    hintedAction = null;
    lastEval = null;
    reviewOverlayHidden = true;
    renderAll();
  }

  function handleRedo() {
    if (!redoStack.length) return;
    clearTimeout(aiTimer);
    aiTimer = null;
    const nextSeq = (gameState.seq || 0) + 1;
    const nextEpoch = (gameState.controllerEpoch || 0) + 1;
    undoStack.push(Core.cloneState(gameState));
    gameState = redoStack.pop();
    gameState.seq = nextSeq;
    gameState.controllerEpoch = nextEpoch;
    if (gameState.phase === 'ended' && !roundScoreCommitted) {
      addRoundScores(gameState.netScores, 1);
      roundScoreCommitted = true;
    }
    selectedCard = gameState.step === 'flip_choose' ? gameState.pendingFlipCard : null;
    hintedAction = null;
    lastEval = null;
    if (gameState.phase === 'ended') reviewOverlayHidden = false;
    renderAll();
    if (gameState.phase === 'playing' && redoStack.length === 0) scheduleAIIfNeeded();
  }

  // ---- Evaluation ("◎ Eval") ----
  function refreshEval() {
    if (!gameState || !isEvalAllowed() || curtainLocked || gameState.phase !== 'playing') {
      lastEval = null;
      renderEval();
      return;
    }
    const vis = Core.makeVisibleState(gameState, viewingSeat);
    const n = gameState.rules.playerCount;
    const oppLevels = Array.from({ length: n }, (_, s) => s)
      .filter(s => s !== viewingSeat)
      .map(s => gameState.aiLevels[s] || prefs.aiLevel || 3);
    const avgOpp = Math.round(oppLevels.reduce((a, b) => a + b, 0) / Math.max(1, oppLevels.length));
    lastEval = AI.evaluatePosition(vis, { opponentLevel: avgOpp, rollouts: 8, budgetMs: 160 });
    renderEval();
  }

  function handleHint() {
    if (!gameState || !isMyActiveTurn()) return;
    if (!isEvalAllowed()) {
      showToast(t('evalLocked'));
      return;
    }
    const vis = Core.makeVisibleState(gameState, viewingSeat);
    const ev = AI.evaluatePosition(vis, { opponentLevel: prefs.aiLevel, rollouts: 8, budgetMs: 130 });
    if (ev.bestAction) {
      hintedAction = ev.bestAction;
      selectedCard = ev.bestAction.card;
      const msg = ev.bestAction.targets.length
        ? `${formatPlainCard(ev.bestAction.card)} × ${ev.bestAction.targets.map(formatPlainCard).join(' ')}`
        : `${t('discardToTable')}: ${formatPlainCard(ev.bestAction.card)}`;
      showToast('◎ ' + msg);
      renderAll();
    }
  }

  // ---- Rendering ----
  function renderAll() {
    if (!gameState) return;
    renderHeader();
    renderSeats();
    renderCenter();
    renderPuzzleBanner();
    renderHand();
    renderScoreboard();
    renderTracker();
    renderLog();
    renderEval();
    renderResultOverlay();
    renderCurtain();
    renderToolbarState();
  }

  function renderHeader() {
    const badge = $('modeBadge');
    if (badge) {
      if (isSpectator) badge.textContent = t('modeSpectate');
      else if (gameState.puzzleId) badge.textContent = t('modePuzzle');
      else if (playMode === 'local') badge.textContent = t('modeLocal');
      else if (playMode === 'p2p') badge.textContent = t('modeP2P') + (p2pRoomCode ? ' · ' + p2pRoomCode : '');
      else badge.textContent = t('modeSolo');
    }
    $('ruleTag').textContent = ruleSummaryLabel();
    const cb = $('cryptoBadge');
    if (cb) {
      if (playMode === 'p2p') {
        cb.hidden = false;
        cb.textContent = gameState.cryptoProofVerified === false ? t('cryptoFailed') : t('cryptoVerified');
      } else {
        cb.hidden = true;
      }
    }
    const hb = $('hostAiBadge');
    if (hb) {
      hb.hidden = !(playMode === 'p2p' && gameState.seatTypes.includes('ai'));
      hb.textContent = t('hostAiNotice');
    }
    const lvlSel = $('levelSelect');
    if (lvlSel) {
      lvlSel.hidden = isSpectator || !gameState.seatTypes.includes('ai');
      lvlSel.value = String(prefs.aiLevel);
    }
  }

  function buildSeatNode(realSeat, showBacks) {
    const wrap = document.createDocumentFragment();
    const chip = document.createElement('div');
    chip.className = 'seat-chip';
    const nm = document.createElement('span');
    nm.className = 'seat-name';
    nm.textContent = displaySeatName(realSeat);
    const role = document.createElement('span');
    role.className = 'seat-role';
    role.textContent = gameState.seatTypes[realSeat] === 'ai'
      ? (t('ai') + ' ' + gameState.aiLevels[realSeat])
      : t('human');
    const cnt = document.createElement('span');
    cnt.className = 'seat-count';
    cnt.textContent = String(gameState.hands[realSeat].length);
    const pts = document.createElement('span');
    pts.className = 'seat-pts';
    pts.dir = 'ltr';
    pts.textContent = gameState.roundScores[realSeat] + t('ptsUnit');
    chip.append(nm, role, cnt, pts);
    wrap.append(chip);

    const bList = gameState.bonuses[realSeat] || [];
    if (bList.length) {
      const bTag = document.createElement('div');
      bTag.className = 'seat-bonus-tag';
      bTag.textContent = bList.map(formatBonusCode).join(' · ');
      wrap.append(bTag);
    }

    if (showBacks) {
      const backs = document.createElement('div');
      backs.className = 'seat-backs';
      const show = Math.min(gameState.hands[realSeat].length, 8);
      for (let i = 0; i < show; i++) {
        const sp = document.createElement('span');
        sp.className = 'pcard-mini-back';
        backs.append(sp);
      }
      wrap.append(backs);
    }
    return wrap;
  }

  function formatBonusCode(code) {
    if (code === 'doubleRed5') return t('bonusDoubleRed5');
    if (code === 'allRed') return t('bonusAllRed');
    if (code.startsWith('sweep:')) return t('bonusSweep', { n: code.slice(6) });
    return code;
  }

  function renderSeats() {
    const n = gameState.rules.playerCount;
    const felt = $('tableFelt');
    felt.className = `table-felt p-count-${n}`;

    const topEl = $('seatTop');
    const leftEl = $('seatLeft');
    const rightEl = $('seatRight');
    const selfEl = $('seatSelf');
    for (const el of [topEl, leftEl, rightEl]) {
      el.replaceChildren();
      el.classList.remove('active-turn');
    }
    selfEl.replaceChildren();
    selfEl.classList.remove('active-turn');

    const seatAt = rel => isSpectator ? rel : (viewingSeat + rel) % n;
    const setSlot = (el, realSeat, showBacks) => {
      el.classList.toggle('active-turn', gameState.phase === 'playing' && gameState.turn === realSeat);
      el.append(buildSeatNode(realSeat, showBacks));
    };

    // Self (rel 0)
    const selfSeat = seatAt(0);
    selfEl.classList.toggle('active-turn', gameState.phase === 'playing' && gameState.turn === selfSeat);
    const selfChip = document.createElement('div');
    selfChip.className = 'self-chip';
    const snm = document.createElement('strong');
    snm.textContent = displaySeatName(selfSeat);
    const scnt = document.createElement('span');
    scnt.className = 'seat-count';
    scnt.textContent = String(gameState.hands[selfSeat].length);
    const spts = document.createElement('span');
    spts.className = 'seat-pts';
    spts.dir = 'ltr';
    spts.textContent = gameState.roundScores[selfSeat] + t('ptsUnit');
    const th = Core.thresholdForRules(gameState.rules);
    const curPts = gameState.roundScores[selfSeat];
    const pct = Math.min(100, Math.round((curPts / Math.max(1, th)) * 100));
    const prog = document.createElement('span');
    prog.className = 'pass-progress' + (curPts >= th ? ' passed' : '');
    prog.dir = 'ltr';
    prog.title = t('thresholdShort', { n: th });
    const bar = document.createElement('span');
    bar.className = 'pass-bar';
    const fill = document.createElement('span');
    fill.className = 'pass-fill';
    fill.style.width = pct + '%';
    bar.append(fill);
    const ptxt = document.createElement('span');
    ptxt.textContent = `${curPts}/${th}`;
    prog.append(bar, ptxt);
    const sb = gameState.bonuses[selfSeat] || [];
    selfChip.append(snm, scnt, spts, prog);
    if (sb.length) {
      const bt = document.createElement('span');
      bt.className = 'seat-bonus-tag';
      bt.textContent = sb.map(formatBonusCode).join(' · ');
      selfChip.append(bt);
    }
    const preview = document.createElement('span');
    preview.id = 'comboPreview';
    preview.className = 'combo-preview';
    preview.setAttribute('aria-live', 'polite');
    selfEl.append(selfChip, preview);

    if (n === 2) {
      setSlot(topEl, seatAt(1), true);
    } else if (n === 3) {
      setSlot(leftEl, seatAt(1), true);
      setSlot(rightEl, seatAt(2), true);
    } else {
      setSlot(leftEl, seatAt(1), true);
      setSlot(topEl, seatAt(2), true);
      setSlot(rightEl, seatAt(3), true);
    }
  }

  function renderCenter() {
    const turnBanner = $('turnBanner');
    const poolEl = $('tablePool');
    const cm = $('centerMeta');
    const meb = $('mobileEvalBar');
    const stockCnt = $('stockCount');
    const flipSlot = $('lastFlipSlot');
    const myTurn = isMyActiveTurn();

    const sCount = getStockCount(gameState);
    stockCnt.textContent = String(sCount);

    // Last / pending flipped card indicator
    flipSlot.replaceChildren();
    flipSlot.classList.remove('pending-flip', 'flip-fresh');
    if (gameState.step === 'flip_choose' && gameState.pendingFlipCard !== null) {
      flipSlot.classList.add('pending-flip');
      const mini = document.createElement('span');
      mini.className = 'flip-card-mini';
      mini.innerHTML = PC.renderCardSVG(gameState.pendingFlipCard, { fourColor: prefs.fourColor, selected: true });
      const lbl = document.createElement('span');
      lbl.textContent = t('flipChooseShort', { c: formatPlainCard(gameState.pendingFlipCard) });
      flipSlot.append(mini, lbl);
    } else if (gameState.lastFlip && gameState.lastFlip.card >= 0) {
      if (flipFresh) flipSlot.classList.add('flip-fresh');
      const mini = document.createElement('span');
      mini.className = 'flip-card-mini';
      mini.innerHTML = PC.renderCardSVG(gameState.lastFlip.card, { fourColor: prefs.fourColor });
      const lbl = document.createElement('span');
      lbl.textContent = gameState.lastFlip.targets.length
        ? t('flipMatched', { c: formatPlainCard(gameState.lastFlip.card), t: gameState.lastFlip.targets.map(formatPlainCard).join(' ') })
        : t('flipPlaced', { c: formatPlainCard(gameState.lastFlip.card) });
      flipSlot.append(mini, lbl);
    } else {
      const lbl = document.createElement('span');
      lbl.textContent = t('stockLabel', { n: sCount });
      flipSlot.append(lbl);
    }

    if (gameState.phase === 'ended') {
      const winNames = gameState.winners.map(w => displaySeatName(w)).join(' / ');
      turnBanner.textContent = t('winnerText', { name: winNames, r: gameState.roundNo });
    } else if (myTurn && gameState.step === 'flip_choose') {
      turnBanner.textContent = t('flipChooseBanner', { c: formatPlainCard(gameState.pendingFlipCard) });
    } else if (myTurn) {
      turnBanner.textContent = t('yourTurn');
    } else {
      turnBanner.textContent = t('seatTurn', { name: displaySeatName(gameState.turn) });
    }

    // Active card for highlighting matches on the table
    const activeCard = (myTurn && gameState.step === 'flip_choose')
      ? gameState.pendingFlipCard
      : (myTurn ? selectedCard : null);
    const legalOpts = activeCard !== null ? Core.legalTargetsForCard(activeCard, gameState.table, gameState.rules) : [];
    const matchableSet = new Set();
    for (const opt of legalOpts) for (const tid of opt) matchableSet.add(tid);
    const hasSweep3 = legalOpts.find(opt => opt.length === 3) || null;

    poolEl.replaceChildren();
    if (!gameState.table.length) {
      const em = document.createElement('span');
      em.className = 'table-empty-hint';
      em.textContent = t('tableEmpty');
      poolEl.append(em);
    } else {
      for (const tid of gameState.table) {
        const isMatch = matchableSet.has(tid);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'table-card-btn';
        if (activeCard !== null) {
          btn.classList.add(isMatch ? 'matchable' : 'dimmed');
          if (hintedAction && hintedAction.card === activeCard && hintedAction.targets.includes(tid)) {
            btn.classList.add('target-selected');
          }
        }
        btn.dataset.cardId = String(tid);
        btn.setAttribute('aria-label', formatPlainCard(tid));
        btn.disabled = !(myTurn && isMatch);
        btn.innerHTML = PC.renderCardSVG(tid, { fourColor: prefs.fourColor, hinted: isMatch });
        const pts = Core.cardPoints(tid, gameState.rules);
        if (pts > 0) {
          const pip = document.createElement('span');
          pip.className = 'pts-pip' + (tid === Core.SPADE_A ? ' spade-a' : '');
          pip.textContent = '+' + pts;
          btn.append(pip);
        }
        btn.onclick = () => {
          if (!myTurn || activeCard === null || !isMatch) return;
          // If sweepAll 3-card match applies to this card's rank, offer taking all 3 via primary btn or clicking takes 3 when exact 3-opt exists for this click
          commitAction(viewingSeat, activeCard, [tid]);
        };
        poolEl.append(btn);
      }
    }

    if (myTurn && activeCard !== null) {
      if (matchableSet.size === 0) {
        cm.textContent = t('noMatchHint', { c: formatPlainCard(activeCard) });
      } else if (hasSweep3) {
        cm.textContent = t('sweep3Hint', { c: formatPlainCard(activeCard) });
      } else {
        cm.textContent = t('tapTargetHint', { c: formatPlainCard(activeCard), n: matchableSet.size });
      }
    } else {
      cm.textContent = t('tableHint');
    }

    if (meb) {
      if (prefs.evalOn && isEvalAllowed() && lastEval && myTurn && lastEval.bestAction) {
        const pct = Math.round(lastEval.winRate * 100);
        const ba = lastEval.bestAction;
        const txt = ba.targets.length
          ? `${formatPlainCard(ba.card)}×${ba.targets.map(formatPlainCard).join(',')}`
          : `${t('discardShort')} ${formatPlainCard(ba.card)}`;
        meb.hidden = false;
        meb.textContent = `◎ ${pct}% · ${txt}`;
      } else {
        meb.hidden = true;
      }
    }
  }

  function renderPuzzleBanner() {
    const pb = $('puzzleBanner');
    if (!gameState.puzzleId) { pb.hidden = true; return; }
    const pz = Core.PUZZLES.find(p => p.id === gameState.puzzleId);
    if (!pz) { pb.hidden = true; return; }
    pb.hidden = false;
    $('puzzleTitle').textContent = t(pz.titleKey) + ' — ' + t(pz.goalKey);
  }

  function renderHand() {
    const handEl = $('playerHand');
    handEl.replaceChildren();
    const myTurn = isMyActiveTurn();
    const rawHand = gameState.hands[viewingSeat] || [];
    const sorted = Core.sortCards(rawHand, prefs.sortMode);

    if (curtainLocked || isSpectator) {
      for (let i = 0; i < Math.min(sorted.length, 12); i++) {
        const div = document.createElement('div');
        div.className = 'card-btn';
        div.innerHTML = PC.renderCardSVG(0, { faceDown: true });
        handEl.append(div);
      }
    } else {
      for (const id of sorted) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'card-btn';
        const isSel = selectedCard === id && gameState.step === 'hand';
        const canMatch = myTurn && gameState.step === 'hand' && Core.findMatches(id, gameState.table, gameState.rules).length > 0;
        const isHint = isEvalAllowed() && hintedAction && hintedAction.card === id;
        if (isSel) btn.classList.add('selected');
        if (canMatch) btn.classList.add('can-match');
        if (isHint) btn.classList.add('hinted');
        btn.dataset.cardId = String(id);
        btn.setAttribute('aria-pressed', isSel ? 'true' : 'false');
        btn.setAttribute('aria-label', formatPlainCard(id));
        btn.innerHTML = PC.renderCardSVG(id, {
          fourColor: prefs.fourColor,
          selected: isSel,
          hinted: isHint
        });
        const pts = Core.cardPoints(id, gameState.rules);
        if (pts > 0) {
          const pip = document.createElement('span');
          pip.className = 'pts-pip' + (id === Core.SPADE_A ? ' spade-a' : '');
          pip.textContent = '+' + pts;
          btn.append(pip);
        }
        btn.onclick = () => {
          if (gameState.step === 'flip_choose') {
            showToast(t('toastFlipChoose'));
            return;
          }
          selectedCard = selectedCard === id ? null : id;
          renderCenter();
          renderHand();
        };
        handEl.append(btn);
      }
    }

    // Primary action button adapts dynamically to selected card / match state
    const primaryBtn = $('primaryActionBtn');
    const preview = $('comboPreview');
    const activeCard = (myTurn && gameState.step === 'flip_choose') ? gameState.pendingFlipCard : selectedCard;
    if (myTurn && activeCard !== null) {
      const opts = Core.legalTargetsForCard(activeCard, gameState.table, gameState.rules);
      const sweep3 = opts.find(o => o.length === 3);
      if (opts.length === 1 && opts[0].length === 0) {
        primaryBtn.textContent = t('discardToTable');
        primaryBtn.disabled = false;
        preview.textContent = t('noMatchHint', { c: formatPlainCard(activeCard) });
      } else if (sweep3) {
        primaryBtn.textContent = t('captureAll3');
        primaryBtn.disabled = false;
        preview.textContent = t('sweep3Hint', { c: formatPlainCard(activeCard) });
      } else if (opts.length === 1 && opts[0].length === 1) {
        primaryBtn.textContent = t('captureBtn', { t: formatPlainCard(opts[0][0]) });
        primaryBtn.disabled = false;
        const pts = Core.cardPoints(activeCard, gameState.rules) + Core.cardPoints(opts[0][0], gameState.rules);
        preview.textContent = `${formatPlainCard(activeCard)} × ${formatPlainCard(opts[0][0])} (+${pts})`;
      } else {
        primaryBtn.textContent = t('chooseTargetBtn');
        primaryBtn.disabled = true;
        preview.textContent = t('tapTargetHint', { c: formatPlainCard(activeCard), n: opts.length });
      }
    } else {
      primaryBtn.textContent = t('discardToTable');
      primaryBtn.disabled = true;
      if (preview) preview.textContent = '';
    }

    $('hintBtn').disabled = !myTurn || !isEvalAllowed();
    $('sortBtn').textContent = prefs.sortMode === 'suit' ? t('sortSuit') : t('sortRank');
  }

  function renderScoreboard() {
    const grid = $('scoreboardGrid');
    const n = gameState.rules.playerCount;
    grid.className = 'scoreboard-grid n' + n;
    grid.replaceChildren();
    const totals = currentTotals();
    for (let s = 0; s < n; s++) {
      const cell = document.createElement('div');
      cell.className = 'sb-cell';
      const nm = document.createElement('span');
      nm.className = 'sb-name';
      nm.textContent = displaySeatName(s);
      const val = document.createElement('span');
      const v = totals[s] || 0;
      val.className = 'sb-val ' + (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
      val.dir = 'ltr';
      val.textContent = (v > 0 ? '+' : '') + v;
      cell.append(nm, val);
      grid.append(cell);
    }
    $('scoreScopeNote').textContent = (isMultiScoreMode() ? t('scoreMulti') : t('scoreSolo')) +
      ` · ${t('thresholdShort', { n: Core.thresholdForRules(gameState.rules) })}`;
  }

  // Card Tracker Assistant ("記牌輔助頁"): 52-card 4x13 matrix + captured reds breakdown
  function renderTracker() {
    const matrixEl = $('deckMatrix');
    const sumEl = $('trackerSummary');
    const listEl = $('playerCapturedList');
    const mineLegendWrap = $('trackerLegendMineWrap');
    if (!matrixEl || !listEl || !gameState) return;

    const capturedSet = new Set();
    for (const pile of gameState.captured) for (const c of pile) capturedSet.add(c);
    const tableSet = new Set(gameState.table);
    if (typeof gameState.pendingFlipCard === 'number') tableSet.add(gameState.pendingFlipCard);
    const showMine = !isSpectator && !curtainLocked && gameState.hands[viewingSeat];
    const mySet = new Set(showMine ? gameState.hands[viewingSeat] : []);
    if (mineLegendWrap) mineLegendWrap.hidden = !showMine;

    const capCount = capturedSet.size;
    const myCount = mySet.size;
    const tblCount = tableSet.size;
    const unseenCount = Math.max(0, 52 - capCount - myCount - tblCount);
    if (sumEl) {
      sumEl.textContent = showMine
        ? t('trackerStats', { c: capCount, t: tblCount, m: myCount, u: unseenCount })
        : t('trackerStatsPublic', { c: capCount, t: tblCount, u: Math.max(0, 52 - capCount - tblCount) });
    }

    const faceOrder = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]; // A..K
    const suitOrder = [2, 1, 3, 0]; // ♥ ♦ ♠ ♣ (reds on top!)
    matrixEl.replaceChildren();

    const corner = document.createElement('div');
    corner.className = 'dm-head';
    matrixEl.append(corner);
    for (const f of faceOrder) {
      const hd = document.createElement('div');
      hd.className = 'dm-head';
      hd.textContent = PC.FACE_LABELS[f];
      matrixEl.append(hd);
    }

    const unseenByFace = new Array(13).fill(0);
    for (const s of suitOrder) {
      const sl = document.createElement('div');
      sl.className = 'dm-suit suit-' + s + (prefs.fourColor ? ' four-color' : '');
      sl.textContent = PC.SUIT_SYMBOLS[s];
      matrixEl.append(sl);

      for (const f of faceOrder) {
        const id = PC.makeCard(s, f);
        const isCap = capturedSet.has(id);
        const isTbl = !isCap && tableSet.has(id);
        const isMine = !isCap && !isTbl && mySet.has(id);
        if (!isCap && !isTbl && !isMine) unseenByFace[f]++;
        const cell = document.createElement('div');
        const stateCls = isCap ? 'captured' : isTbl ? 'on-table' : isMine ? 'mine' : 'unseen';
        cell.className = 'dm-cell suit-' + s + (prefs.fourColor ? ' four-color' : '') + ' ' + stateCls;
        if (stateCls === 'unseen') {
          if (id === Core.SPADE_A && gameState.rules.spadeA > 0) cell.classList.add('spade-a-card');
          else if (Core.isKeyCard(id, gameState.rules)) cell.classList.add('key-card');
        }
        cell.textContent = PC.FACE_LABELS[f];
        const pts = Core.cardPoints(id, gameState.rules);
        cell.title = PC.cardLabel(id) + (pts > 0 ? ` (+${pts})` : '');
        matrixEl.append(cell);
      }
    }

    const remCorner = document.createElement('div');
    remCorner.className = 'dm-rem';
    remCorner.textContent = '#';
    matrixEl.append(remCorner);
    for (const f of faceOrder) {
      const cnt = unseenByFace[f];
      const rc = document.createElement('div');
      rc.className = 'dm-rem' + (cnt === 0 ? ' zero' : cnt === 4 ? ' hot' : '');
      rc.textContent = String(cnt);
      matrixEl.append(rc);
    }

    // Captured Reds & Key Cards by Player
    const trSortBtn = $('trackerSortBtn');
    if (trSortBtn) trSortBtn.textContent = prefs.trackerSort === 'order' ? t('trackerSortOrder') : t('trackerSortPoints');

    const n = gameState.rules.playerCount;
    listEl.replaceChildren();
    for (let rel = 0; rel < n; rel++) {
      const seat = isSpectator ? rel : (viewingSeat + rel) % n;
      const pile = gameState.captured[seat] || [];
      const cardBox = document.createElement('div');
      cardBox.className = 'played-seat-card';

      const head = document.createElement('div');
      head.className = 'played-seat-head';
      const nm = document.createElement('strong');
      nm.textContent = displaySeatName(seat);
      const meta = document.createElement('span');
      meta.className = 'played-seat-meta';
      const bonusStr = (gameState.bonuses[seat] || []).map(formatBonusCode).join(' ');
      meta.textContent = `${gameState.roundScores[seat]}${t('ptsUnit')} · ${gameState.redCounts[seat]}/26` + (bonusStr ? ` · ${bonusStr}` : '');
      head.append(nm, meta);
      cardBox.append(head);

      const body = document.createElement('div');
      body.className = 'played-groups';
      if (!pile.length) {
        const em = document.createElement('span');
        em.className = 'played-empty';
        em.textContent = t('trackerNoneYet');
        body.append(em);
      } else {
        const ordered = prefs.trackerSort === 'order'
          ? pile.slice()
          : pile.slice().sort((a, b) => Core.cardPoints(b, gameState.rules) - Core.cardPoints(a, gameState.rules));
        for (const id of ordered) {
          const pts = Core.cardPoints(id, gameState.rules);
          const sp = document.createElement('span');
          sp.className = 'played-card-tok suit-' + PC.suitOf(id) + (prefs.fourColor ? ' four-color' : '') + (pts >= 10 ? ' hi' : pts === 0 ? ' zero-pt' : '');
          sp.textContent = formatPlainCard(id);
          body.append(sp);
        }
      }
      cardBox.append(body);
      listEl.append(cardBox);
    }
  }

  function renderLog() {
    const log = $('moveLog');
    log.replaceChildren();
    for (const h of gameState.history) {
      const li = document.createElement('li');
      const seat = document.createElement('span');
      seat.className = 'log-seat';
      seat.textContent = displaySeatName(h.seat) + ':';
      li.append(seat);

      if (h.action === 'leftover') {
        li.append(document.createTextNode(' ' + t('logLeftover', { cards: h.targets.map(formatPlainCard).join(' '), pts: h.pts })));
      } else if (h.targets.length === 0) {
        const prefix = h.action === 'flip' ? t('logFlipDiscard') : t('logDiscard');
        li.append(document.createTextNode(` ${prefix} ${formatPlainCard(h.card)}`));
      } else {
        const prefix = h.action === 'flip' ? t('logFlipMatch') : t('logMatch');
        li.append(document.createTextNode(` ${prefix} ${formatPlainCard(h.card)} × ${h.targets.map(formatPlainCard).join(' ')} `));
        if (h.pts > 0) {
          const ptsEl = document.createElement('span');
          ptsEl.className = 'log-pts';
          ptsEl.textContent = `(+${h.pts})`;
          li.append(ptsEl);
        }
        if (h.swept) {
          const sw = document.createElement('span');
          sw.className = 'log-sweep';
          sw.textContent = ' ' + t('bonusSweep', { n: 1 });
          li.append(sw);
        }
      }
      log.append(li);
    }
    log.scrollTop = log.scrollHeight;
  }

  function renderEval() {
    const tag = $('evalStatusTag');
    const body = $('evalBody');
    const btn = $('evalToggleBtn');
    const allowed = isEvalAllowed();
    btn.setAttribute('aria-pressed', String(Boolean(prefs.evalOn && allowed)));
    btn.disabled = !allowed;
    tag.setAttribute('aria-pressed', String(Boolean(prefs.evalOn && allowed)));
    tag.disabled = !allowed;

    if (!allowed) {
      tag.textContent = t('evalLocked');
      tag.className = 'status-pill';
      body.replaceChildren();
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = t('evalLocked');
      body.append(p);
      return;
    }
    if (!prefs.evalOn) {
      tag.textContent = t('evalOff');
      tag.className = 'status-pill';
      body.replaceChildren();
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = t('evalPrompt');
      body.append(p);
      return;
    }
    tag.textContent = t('evalOn');
    tag.className = 'status-pill on';
    body.replaceChildren();
    if (!lastEval) {
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = gameState.phase === 'ended' ? t('roundComplete') : t('evalPrompt');
      body.append(p);
      return;
    }

    const sum = document.createElement('div');
    sum.className = 'eval-summary';
    const lbl = document.createElement('span');
    lbl.textContent = t('evalWinRate', { n: lastEval.opponentLevel });
    const rate = document.createElement('span');
    rate.className = 'eval-rate';
    rate.dir = 'ltr';
    rate.textContent = Math.round(lastEval.winRate * 100) + '%';
    sum.append(lbl, rate);
    body.append(sum);

    const remInfo = document.createElement('div');
    remInfo.className = 'hint-note';
    remInfo.textContent = t('evalUnseenSummary', { n: lastEval.unseenCount, p: lastEval.remainingRedPts });
    body.append(remInfo);

    for (const w of lastEval.warnings) {
      const warn = document.createElement('div');
      warn.className = 'eval-warn';
      warn.textContent = w.type === 'spadeALive'
        ? t('warnSpadeALive', { p: w.pts })
        : t('warnRiskDiscard', { c: formatPlainCard(w.card), p: w.pts });
      body.append(warn);
    }

    const list = document.createElement('ul');
    list.className = 'eval-move-list';
    for (const mv of lastEval.topMoves) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'eval-move-item';
      const ct = document.createElement('span');
      ct.className = 'eval-cards-txt';
      ct.textContent = mv.targets.length
        ? `${formatPlainCard(mv.card)} × ${mv.targets.map(formatPlainCard).join(' ')}`
        : `${t('discardShort')} ${formatPlainCard(mv.card)}`;
      const mt = document.createElement('span');
      mt.className = 'eval-meta';
      mt.textContent = `EV ${mv.expectedPts >= 0 ? '+' : ''}${mv.expectedPts} · ${t('reason_' + mv.reason)}`;
      b.append(ct, mt);
      b.onclick = () => {
        hintedAction = mv;
        selectedCard = mv.card;
        setActiveTab('table');
        renderCenter();
        renderHand();
      };
      li.append(b);
      list.append(li);
    }
    body.append(list);
  }

  function renderResultOverlay() {
    const ov = $('roundResult');
    if (gameState.phase !== 'ended' || reviewOverlayHidden) {
      ov.hidden = true;
      return;
    }
    ov.hidden = false;
    $('resultHeadline').textContent = t('roundComplete');
    const winNames = gameState.winners.map(w => displaySeatName(w)).join(' / ');
    $('resultSub').textContent = t('winnerText', { name: winNames, r: gameState.roundNo }) +
      ` · ${t('thresholdShort', { n: Core.thresholdForRules(gameState.rules) })}`;

    const rc = $('resultCrypto');
    if (playMode === 'p2p') {
      rc.hidden = false;
      rc.textContent = gameState.cryptoProofVerified === false ? t('cryptoFailed') : t('cryptoVerified');
    } else {
      rc.hidden = true;
    }

    const rs = $('resultScores');
    rs.replaceChildren();
    const n = gameState.rules.playerCount;
    for (let s = 0; s < n; s++) {
      const row = document.createElement('div');
      row.className = 'rs-row';
      const nm = document.createElement('span');
      nm.textContent = displaySeatName(s);
      const sc = document.createElement('span');
      sc.dir = 'ltr';
      const net = gameState.netScores[s];
      sc.textContent = `${gameState.roundScores[s]}${t('ptsUnit')} (${net >= 0 ? '+' : ''}${net})`;
      row.append(nm, sc);
      rs.append(row);
    }

    const sd = $('showdownPiles');
    sd.replaceChildren();
    for (let s = 0; s < n; s++) {
      const row = document.createElement('div');
      row.className = 'sd-row';
      const nm = document.createElement('strong');
      nm.textContent = `${displaySeatName(s)} (${gameState.redCounts[s]}/26):`;
      const cards = document.createElement('span');
      cards.className = 'sd-cards';
      const reds = gameState.captured[s]
        .filter(c => Core.cardPoints(c, gameState.rules) > 0)
        .sort((a, b) => Core.cardPoints(b, gameState.rules) - Core.cardPoints(a, gameState.rules));
      const bStr = (gameState.bonuses[s] || []).map(formatBonusCode).join(' ');
      cards.textContent = (reds.length ? reds.map(formatPlainCard).join(' ') : '—') + (bStr ? ` [${bStr}]` : '');
      row.append(nm, cards);
      sd.append(row);
    }
  }

  function renderCurtain() {
    const el = $('passCurtain');
    if (!curtainLocked || playMode !== 'local' || gameState.phase !== 'playing') {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    $('curtainTitle').textContent = t('passCurtainTitle', { name: displaySeatName(gameState.turn) });
    $('curtainDesc').textContent = t('passCurtainDesc');
  }

  function renderToolbarState() {
    $('undoBtn').disabled = undoStack.length === 0 || isSpectator;
    $('redoBtn').disabled = redoStack.length === 0 || isSpectator;
  }

  function setActiveTab(tab) {
    activeTab = tab;
    document.querySelector('.workspace').dataset.tab = tab;
    for (const btn of document.querySelectorAll('.tab-btn')) {
      btn.classList.toggle('active', btn.dataset.tabTarget === tab);
    }
    if (tab !== 'table') setSideTab(tab);
    // Keep selectedCard & flip state intact across tab switches!
  }

  function setSideTab(tab) {
    activeSideTab = tab;
    const ps = $('paneSide');
    if (ps) ps.dataset.sideTab = tab;
    for (const btn of document.querySelectorAll('.side-tab-btn')) {
      const on = btn.dataset.sideTarget === tab;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', String(on));
    }
  }

  // ---- Mode & Rules Modal Helpers ----
  function syncRuleInputsFromState(r) {
    $('rPlayerCount').value = String(r.playerCount);
    $('rThresholdMode').value = r.thresholdMode;
    $('rSpadeA').value = String(r.spadeA);
    $('rRedAce').value = String(r.redAce);
    $('rFourSame').value = r.fourSameRule;
    $('rTenJqk').value = r.tenJqkMatch;
    $('rEndLeftover').value = r.endLeftover;
    $('rDoubleRed5').checked = r.doubleRed5;
    $('rSweepBonus').checked = r.sweepBonus;
    $('rAllRedBonus').checked = r.allRedBonus;
    for (const b of document.querySelectorAll('#presetSegRow .seg-btn')) {
      b.classList.toggle('active', b.dataset.preset === r.preset);
    }
    renderSeatConfigUI(r.playerCount);
  }

  function readRulesFromInputs() {
    return Core.normalizeRules({
      playerCount: Number($('rPlayerCount').value),
      thresholdMode: $('rThresholdMode').value,
      spadeA: Number($('rSpadeA').value),
      redAce: Number($('rRedAce').value),
      fourSameRule: $('rFourSame').value,
      tenJqkMatch: $('rTenJqk').value,
      endLeftover: $('rEndLeftover').value,
      doubleRed5: $('rDoubleRed5').checked,
      sweepBonus: $('rSweepBonus').checked,
      allRedBonus: $('rAllRedBonus').checked
    });
  }

  function renderSeatConfigUI(n) {
    const count = n || Number($('rPlayerCount')?.value) || rules.playerCount;
    const box = $('seatConfigBox');
    box.replaceChildren();
    for (let s = 0; s < count; s++) {
      const row = document.createElement('div');
      row.className = 'seat-cfg-row';
      const lbl = document.createElement('strong');
      lbl.textContent = t('seatLabel', { n: s + 1 });
      const typeSel = document.createElement('select');
      typeSel.className = 'ctrl-select';
      const optH = document.createElement('option');
      optH.value = 'human'; optH.textContent = t('human');
      const optA = document.createElement('option');
      optA.value = 'ai'; optA.textContent = t('ai');
      typeSel.append(optH, optA);
      typeSel.value = seatTypes[s] || (s === 0 ? 'human' : 'ai');

      const lvlSel = document.createElement('select');
      lvlSel.className = 'ctrl-select';
      for (let i = 1; i <= 6; i++) {
        const o = document.createElement('option');
        o.value = String(i);
        o.textContent = 'Lv.' + i;
        lvlSel.append(o);
      }
      lvlSel.value = String(aiLevels[s] || 3);
      lvlSel.disabled = typeSel.value !== 'ai';
      typeSel.onchange = () => {
        seatTypes[s] = typeSel.value;
        lvlSel.disabled = typeSel.value !== 'ai';
      };
      lvlSel.onchange = () => { aiLevels[s] = Number(lvlSel.value); };
      row.append(lbl, typeSel, lvlSel);
      box.append(row);
    }
  }

  // ---- P2P Room Logic (Progressive Stock Flip via Mental Poker Mode B) ----
  function makePublicBroadcastState(viewerSeat = -1) {
    return Core.sanitizeStateForPlayer(gameState, viewerSeat);
  }

  function broadcastP2PDeal() {
    if (!transport || !p2pIsHost) return;
    for (const [pid, peer] of p2pPeers) {
      if (peer.role === 'spectator') {
        transport.sendTo(pid, { type: 'state', publicState: makePublicBroadcastState(-1) });
      } else {
        transport.sendTo(pid, {
          type: 'deal',
          seat: peer.seat,
          hand: gameState.hands[peer.seat].slice(),
          publicState: makePublicBroadcastState(peer.seat)
        });
      }
    }
  }

  function broadcastP2PState() {
    if (!transport || !p2pIsHost) return;
    for (const [pid, peer] of p2pPeers) {
      if (peer.role === 'spectator') {
        transport.sendTo(pid, { type: 'state', publicState: makePublicBroadcastState(-1) });
      } else {
        transport.sendTo(pid, {
          type: 'state',
          hand: gameState.hands[peer.seat].slice(),
          publicState: makePublicBroadcastState(peer.seat)
        });
      }
    }
  }

  function applyPublicNetState(pub, myHand, isDeal = false) {
    if (!pub || !pub.rules) return;
    const pubRound = typeof pub.roundNo === 'number' ? pub.roundNo : 1;
    const pubSeq = typeof pub.seq === 'number' ? pub.seq : 0;
    if (!isDeal && pubRound < p2pLastRoundNo) return;
    if (!isDeal && pubRound === p2pLastRoundNo && pubSeq <= p2pLastSeq) return;
    p2pLastRoundNo = pubRound;
    p2pLastSeq = pubSeq;
    clearPendingAction();

    rules = Core.normalizeRules(pub.rules);
    const n = rules.playerCount;
    if (!gameState || gameState.rules.playerCount !== n) {
      gameState = Core.createGameState({ rules, roundNo: pubRound, skipInitialSnap: true });
    }
    gameState.rules = rules;
    gameState.phase = pub.phase;
    gameState.roundNo = pubRound;
    gameState.turn = pub.turn;
    gameState.step = pub.step;
    gameState.pendingFlipCard = pub.pendingFlipCard;
    gameState.seq = pubSeq;
    gameState.controllerEpoch = typeof pub.controllerEpoch === 'number' ? pub.controllerEpoch : 0;
    gameState.table = pub.table.slice();
    gameState.stock = [];
    gameState.stockCount = typeof pub.stockCount === 'number' ? pub.stockCount : 0;
    gameState.captured = pub.captured.map(c => c.slice());
    gameState.sweeps = pub.sweeps.slice();
    gameState.lastCapturer = pub.lastCapturer;
    gameState.lastFlip = pub.lastFlip ? Object.assign({}, pub.lastFlip, { targets: pub.lastFlip.targets.slice() }) : null;
    gameState.history = Array.isArray(pub.history) ? pub.history.map(h => Object.assign({}, h, { targets: h.targets.slice() })) : [];
    gameState.roundScores = pub.roundScores.slice();
    gameState.baseScores = pub.baseScores.slice();
    gameState.bonusScores = pub.bonusScores.slice();
    gameState.redCounts = pub.redCounts.slice();
    gameState.netScores = pub.netScores.slice();
    gameState.bonuses = pub.bonuses.map(b => b.slice());
    gameState.winners = pub.winners.slice();
    gameState.seatTypes = pub.seatTypes.slice();
    gameState.aiLevels = pub.aiLevels.slice();
    gameState.seatNames = pub.seatNames.slice();
    gameState.assistPolicy = pub.assistPolicy;
    gameState.cryptoProofVerified = pub.cryptoProofVerified;
    assistPolicy = pub.assistPolicy;

    const handCounts = Array.isArray(pub.handCounts) ? pub.handCounts : new Array(n).fill(0);
    for (let s = 0; s < n; s++) {
      if (pub.phase === 'ended' && Array.isArray(pub.hands) && Array.isArray(pub.hands[s])) {
        gameState.hands[s] = pub.hands[s].slice();
      } else if (s === p2pMySeat && Array.isArray(myHand) && !isSpectator) {
        gameState.hands[s] = myHand.slice();
      } else if (s === p2pMySeat && Array.isArray(pub.hands) && Array.isArray(pub.hands[s]) && !isSpectator) {
        gameState.hands[s] = pub.hands[s].slice();
      } else {
        gameState.hands[s] = new Array(handCounts[s] || 0).fill(-1);
      }
    }
    selectedCard = gameState.step === 'flip_choose' ? gameState.pendingFlipCard : null;
    renderAll();
  }

  function startP2PRoom(opts) {
    if (typeof window.PickRedP2P === 'undefined') {
      showToast(t('roomOfflineMsg'));
      return;
    }
    cleanupSession();

    const o = opts || {};
    playMode = 'p2p';
    p2pIsHost = Boolean(o.isHost);
    isSpectator = o.role === 'spectator';
    p2pRoomCode = o.roomCode || window.PickRedP2P.genRoomCode();
    const transportMode = $('p2pTransportSelect')?.value || 'webrtc';

    transport = new window.PickRedP2P.PeerTransport({
      mode: transportMode,
      roomCode: p2pRoomCode,
      isHost: p2pIsHost,
      role: o.role || 'player',
      onStatus: (status, detail) => {
        if (status === 'ready') {
          updateP2PInfo();
          if (p2pIsHost) {
            p2pMySeat = 0;
            viewingSeat = 0;
            startNewRound({ resetRound: true });
          }
        } else if (status === 'rejected' && detail === 'spectator_full') {
          showToast(t('spectatorFull'));
        } else if (status === 'error') {
          showToast('P2P: ' + detail);
        }
      },
      onPeerJoin: (peerId, role) => {
        if (!p2pIsHost) return;
        const n = gameState.rules.playerCount;
        if (role === 'spectator') {
          p2pSpectatorCount++;
          p2pPeers.set(peerId, { seat: -1, role: 'spectator' });
          transport.sendTo(peerId, { type: 'state', publicState: makePublicBroadcastState(-1) });
        } else {
          let assignedSeat = -1;
          for (let s = 1; s < n; s++) {
            const occupied = [...p2pPeers.values()].some(p => p.seat === s && p.role === 'player');
            if (!occupied) { assignedSeat = s; break; }
          }
          if (assignedSeat >= 0) {
            if (p2pReconnectTimers.has(assignedSeat)) {
              clearTimeout(p2pReconnectTimers.get(assignedSeat));
              p2pReconnectTimers.delete(assignedSeat);
            }
            clearTimeout(aiTimer);
            aiTimer = null;
            seatTypes[assignedSeat] = 'human';
            gameState.seatTypes[assignedSeat] = 'human';
            gameState.controllerEpoch = (gameState.controllerEpoch || 0) + 1;
            gameState.seq = (gameState.seq || 0) + 1;
            p2pPeers.set(peerId, { seat: assignedSeat, role: 'player' });
            transport.sendTo(peerId, {
              type: 'deal',
              seat: assignedSeat,
              hand: gameState.hands[assignedSeat].slice(),
              publicState: makePublicBroadcastState(assignedSeat)
            });
            showToast(t('peerReconnected', { name: displaySeatName(assignedSeat) }));
            broadcastP2PState();
          } else {
            p2pPeers.set(peerId, { seat: -1, role: 'spectator' });
            transport.sendTo(peerId, { type: 'state', publicState: makePublicBroadcastState(-1) });
          }
        }
        updateP2PInfo();
      },
      onPeerLeave: (peerId, reason) => {
        const peer = p2pPeers.get(peerId);
        if (!peer) return;
        p2pPeers.delete(peerId);
        if (peer.role === 'spectator') {
          p2pSpectatorCount = Math.max(0, p2pSpectatorCount - 1);
          updateP2PInfo();
          return;
        }
        const seat = peer.seat;
        if (seat < 0) return;
        if (p2pReconnectTimers.has(seat)) {
          clearTimeout(p2pReconnectTimers.get(seat));
          p2pReconnectTimers.delete(seat);
        }
        if (reason === 'voluntary') {
          seatTypes[seat] = 'ai';
          gameState.seatTypes[seat] = 'ai';
          gameState.controllerEpoch = (gameState.controllerEpoch || 0) + 1;
          gameState.seq = (gameState.seq || 0) + 1;
          showToast(t('peerHandover', { name: displaySeatName(seat) }));
          renderAll();
          broadcastP2PState();
          scheduleAIIfNeeded();
        } else {
          const waitSec = Math.round(window.PickRedP2P.RECONNECT_WINDOW_MS / 1000);
          showToast(t('peerDisconnected', { name: displaySeatName(seat), s: waitSec }));
          const tmr = setTimeout(() => {
            p2pReconnectTimers.delete(seat);
            if (!gameState || gameState.phase === 'ended') return;
            clearTimeout(aiTimer);
            aiTimer = null;
            gameState.phase = 'ended';
            gameState.controllerEpoch = (gameState.controllerEpoch || 0) + 1;
            gameState.seq = (gameState.seq || 0) + 1;
            showToast(t('peerTimeout', { name: displaySeatName(seat) }));
            renderAll();
            broadcastP2PState();
          }, window.PickRedP2P.RECONNECT_WINDOW_MS);
          p2pReconnectTimers.set(seat, tmr);
        }
        updateP2PInfo();
      },
      onMessage: (msg, fromPeer) => handleP2PMessage(msg, fromPeer)
    });
    transport.start();
    updateP2PInfo();
  }

  function handleP2PMessage(msg, fromPeer) {
    if (msg.type === 'deal' && !p2pIsHost) {
      p2pMySeat = msg.seat;
      viewingSeat = msg.seat;
      isSpectator = false;
      applyPublicNetState(msg.publicState, msg.hand, true);
      return;
    }
    if (msg.type === 'state' && !p2pIsHost) {
      applyPublicNetState(msg.publicState, msg.hand, false);
      return;
    }
    if (msg.type === 'action_rejected' && !p2pIsHost) {
      clearPendingAction();
      showToast(t('errInvalidAction'));
      renderAll();
      return;
    }
    if (msg.type === 'action' && p2pIsHost) {
      const peer = p2pPeers.get(fromPeer);
      if (!peer || peer.seat !== msg.seat) return;
      const ok = commitAction(msg.seat, msg.card, msg.targets, {
        fromNet: true,
        reqId: msg.reqId,
        seq: msg.seq
      });
      if (!ok) {
        transport.sendTo(fromPeer, { type: 'action_rejected', reqId: msg.reqId });
      }
      return;
    }
    if (msg.type === 'undo_req') {
      pendingUndoFrom = fromPeer;
      $('undoReqDesc').textContent = t('undoRequestDesc', { name: msg.name || 'Player' });
      $('undoReqDialog').showModal();
      return;
    }
    if (msg.type === 'undo_reply') {
      if (msg.accepted) {
        showToast(t('undoAccepted'));
        if (p2pIsHost) { applyUndoStep(); broadcastP2PState(); }
      } else {
        showToast(t('undoDenied'));
      }
      return;
    }
    if (msg.type === 'proof' && !p2pIsHost && MP) {
      const ver = MP.verifyProofBundle(msg.proof);
      if (gameState) gameState.cryptoProofVerified = ver.ok;
      renderAll();
    }
    if (msg.type === 'mp_card_key' && !p2pIsHost) {
      // Guest receives public single-card decryption key proof for progressive stock flip
      void msg;
    }
  }

  function updateP2PInfo() {
    const info = $('p2pRoomInfo');
    const leave = $('p2pLeaveRow');
    if (!transport || playMode !== 'p2p') {
      info.hidden = true;
      leave.hidden = true;
      return;
    }
    const playerCount = 1 + [...p2pPeers.values()].filter(p => p.role === 'player').length;
    info.hidden = false;
    leave.hidden = false;
    info.textContent = t('roomWaiting', { code: p2pRoomCode, p: playerCount, s: p2pSpectatorCount });
  }

  // ---- Share + QR Code (R053) ----
  function buildShareUrl() {
    const base = location.origin === 'null' || location.protocol === 'file:'
      ? 'https://peterkuo.github.io/pick-red/'
      : (location.origin + location.pathname);
    const params = new URLSearchParams();
    if (currentLang !== 'en') params.set('lang', currentLang);
    if (playMode === 'p2p' && p2pRoomCode) params.set('room', p2pRoomCode);
    const qs = params.toString();
    let hash = '#r=' + Core.encodeRules(rules);
    if (gameState && gameState.puzzleId) hash = '#puzzle=' + encodeURIComponent(gameState.puzzleId);
    return base + (qs ? '?' + qs : '') + hash;
  }

  function buildResultShareText() {
    if (!gameState || gameState.phase !== 'ended') return '';
    const seat = isSpectator ? (gameState.winners[0] ?? 0) : viewingSeat;
    const pts = gameState.roundScores[seat] || 0;
    const net = gameState.netScores[seat] || 0;
    const netStr = (net >= 0 ? '+' : '') + net;
    const bList = (gameState.bonuses[seat] || []).map(formatBonusCode);
    const bonusPart = bList.length ? ' · ' + bList.join(' · ') : '';
    return t('shareResultSummary', {
      title: t('appTitle'),
      pts,
      net: netStr,
      bonus: bonusPart
    });
  }

  function openShareDialog(overrideHash, overrideDesc, resultText) {
    const baseUrl = buildShareUrl();
    const url = overrideHash ? (baseUrl.split('#')[0] + '#' + overrideHash) : baseUrl;
    shareResultText = resultText || '';
    $('shareUrlInput').value = url;
    $('shareDesc').textContent = shareResultText || overrideDesc || (playMode === 'p2p' && p2pRoomCode
      ? t('shareDescRoom', { code: p2pRoomCode })
      : (gameState?.puzzleId ? t('shareDescPuzzle') : t('shareDescDefault')));
    const qrBox = $('shareQrBox');
    qrBox.replaceChildren();
    if (typeof window.QrEncode === 'function') {
      try {
        const qr = window.QrEncode(url, 'M');
        qrBox.innerHTML = qr.toSvg({ pixelSize: 184, margin: 2, fg: '#2c2a26', bg: '#ffffff' });
      } catch {
        qrBox.textContent = url;
      }
    }
    $('shareNativeBtn').hidden = !navigator.share;
    $('shareDialog').showModal();
  }

  function renderPuzzleList() {
    const list = $('puzzleList');
    list.replaceChildren();
    for (const pz of Core.PUZZLES) {
      const card = document.createElement('div');
      card.className = 'puzzle-item';
      const h = document.createElement('h3');
      h.textContent = t(pz.titleKey);
      const p = document.createElement('p');
      p.textContent = t(pz.goalKey);
      const acts = document.createElement('div');
      acts.className = 'puzzle-item-actions';
      const playB = document.createElement('button');
      playB.type = 'button';
      playB.className = 'act-btn primary';
      playB.textContent = t('loadPuzzle');
      playB.onclick = () => {
        $('puzzleDialog').close();
        startNewRound({ puzzleId: pz.id, resetRound: true });
      };
      const shareB = document.createElement('button');
      shareB.type = 'button';
      shareB.className = 'act-btn';
      shareB.textContent = t('sharePuzzle');
      shareB.onclick = () => openShareDialog('puzzle=' + encodeURIComponent(pz.id), t('shareDescPuzzle'));
      acts.append(playB, shareB);
      card.append(h, p, acts);
      list.append(card);
    }
  }

  async function copyText(str) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(str);
        showToast(t('copied'));
        return;
      }
    } catch { /* fallback */ }
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    try { document.execCommand('copy'); showToast(t('copied')); } catch { showToast(str.slice(0, 24)); }
    ta.remove();
  }

  // ---- Wire Events ----
  function bindEvents() {
    $('language').onchange = e => {
      const val = e.target.value;
      prefs.lang = val || null;
      savePrefs();
      applyLanguage(val || detectLanguage(navigator.languages, navigator.language));
    };

    $('levelSelect').onchange = e => {
      const lvl = Number(e.target.value) || 3;
      prefs.aiLevel = lvl;
      savePrefs();
      const n = gameState ? gameState.rules.playerCount : 4;
      for (let s = 0; s < 4; s++) {
        if (!gameState || s >= n || gameState.seatTypes[s] === 'ai') aiLevels[s] = lvl;
      }
      if (gameState) {
        for (let s = 0; s < n; s++) {
          if (gameState.seatTypes[s] === 'ai') gameState.aiLevels[s] = lvl;
        }
      }
      if (prefs.evalOn && isEvalAllowed()) refreshEval();
      renderSeats();
    };

    $('shareBtn').onclick = () => openShareDialog();
    $('resultShareBtn').onclick = () => openShareDialog(null, null, buildResultShareText());
    $('help').onclick = () => $('helpDialog').showModal();
    $('close').onclick = () => $('helpDialog').close();

    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.onclick = () => $(btn.dataset.close)?.close();
    });

    $('primaryActionBtn').onclick = () => {
      if (!isMyActiveTurn()) return;
      const activeCard = gameState.step === 'flip_choose' ? gameState.pendingFlipCard : selectedCard;
      if (activeCard === null) return;
      const opts = Core.legalTargetsForCard(activeCard, gameState.table, gameState.rules);
      const sweep3 = opts.find(o => o.length === 3);
      if (sweep3) commitAction(viewingSeat, activeCard, sweep3);
      else if (opts.length === 1) commitAction(viewingSeat, activeCard, opts[0]);
    };

    $('hintBtn').onclick = handleHint;
    $('sortBtn').onclick = () => {
      prefs.sortMode = prefs.sortMode === 'rank' ? 'suit' : 'rank';
      savePrefs();
      renderHand();
    };

    $('undoBtn').onclick = handleUndo;
    $('redoBtn').onclick = handleRedo;
    const toggleEval = () => {
      if (!isEvalAllowed()) return;
      prefs.evalOn = !prefs.evalOn;
      savePrefs();
      if (prefs.evalOn) refreshEval();
      else { lastEval = null; hintedAction = null; }
      renderAll();
    };
    $('evalToggleBtn').onclick = toggleEval;
    $('evalStatusTag').onclick = toggleEval;
    $('newRoundBtn').onclick = () => {
      const inProgress = gameState && gameState.phase === 'playing' && gameState.history.length > 0 && !isSpectator;
      if (inProgress && !newRoundArmed) {
        newRoundArmed = true;
        const btn = $('newRoundBtn');
        btn.classList.add('confirm-armed');
        btn.textContent = t('confirmNewRound');
        clearTimeout(newRoundConfirmTimer);
        newRoundConfirmTimer = setTimeout(disarmNewRound, 2800);
        return;
      }
      disarmNewRound();
      startNewRound();
    };
    $('resultNextBtn').onclick = () => startNewRound();
    $('resultReplayBtn').onclick = () => { reviewOverlayHidden = true; renderResultOverlay(); };
    $('resultCloseBtn').onclick = () => { reviewOverlayHidden = true; renderResultOverlay(); };

    $('resetScoreBtn').onclick = () => {
      if (!resetScoreArmed) {
        resetScoreArmed = true;
        const btn = $('resetScoreBtn');
        btn.classList.add('confirm-armed');
        btn.textContent = t('confirmResetScores');
        clearTimeout(resetScoreConfirmTimer);
        resetScoreConfirmTimer = setTimeout(disarmResetScore, 2800);
        return;
      }
      disarmResetScore();
      if (isMultiScoreMode()) { prefs.multiScores = [0, 0, 0, 0]; prefs.multiRounds = 0; }
      else { prefs.soloScores = [0, 0, 0, 0]; prefs.soloRounds = 0; }
      savePrefs();
      renderScoreboard();
      showToast(t('scoreResetDone'));
    };

    $('puzzleHintBtn').onclick = () => {
      const pz = Core.PUZZLES.find(p => p.id === gameState.puzzleId);
      if (pz) showToast(t(pz.hintKey));
    };

    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.onclick = () => setActiveTab(btn.dataset.tabTarget);
    });
    document.querySelectorAll('.side-tab-btn').forEach(btn => {
      btn.onclick = () => setSideTab(btn.dataset.sideTarget);
    });
    $('trackerSortBtn').onclick = () => {
      prefs.trackerSort = prefs.trackerSort === 'order' ? 'points' : 'order';
      savePrefs();
      renderTracker();
    };

    $('curtainRevealBtn').onclick = () => {
      curtainLocked = false;
      renderAll();
      if (prefs.evalOn && isEvalAllowed() && isMyActiveTurn()) refreshEval();
    };

    $('undoAcceptBtn').onclick = () => {
      $('undoReqDialog').close();
      if (pendingUndoFrom === 'local') {
        applyUndoStep();
        showToast(t('undoAccepted'));
      } else if (pendingUndoFrom && transport) {
        if (p2pIsHost) {
          applyUndoStep();
          broadcastP2PState();
          transport.sendTo(pendingUndoFrom, { type: 'undo_reply', accepted: true });
        } else {
          transport.sendTo(transport.hostPeerId, { type: 'undo_reply', accepted: true });
        }
      }
      pendingUndoFrom = null;
    };
    $('undoDeclineBtn').onclick = () => {
      $('undoReqDialog').close();
      if (pendingUndoFrom && pendingUndoFrom !== 'local' && transport) {
        transport.sendTo(p2pIsHost ? pendingUndoFrom : transport.hostPeerId, { type: 'undo_reply', accepted: false });
      }
      showToast(t('undoDenied'));
      pendingUndoFrom = null;
    };

    $('modeBtn').onclick = () => {
      syncRuleInputsFromState(rules);
      $('assistPolicySelect').value = assistPolicy;
      $('p2pLobbyBox').hidden = playMode !== 'p2p';
      document.querySelectorAll('#modeSegRow .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === playMode));
      $('modeDialog').showModal();
    };
    $('rPlayerCount').onchange = e => renderSeatConfigUI(Number(e.target.value));
    document.querySelectorAll('#modeSegRow .seg-btn').forEach(b => {
      b.onclick = () => {
        const m = b.dataset.mode;
        document.querySelectorAll('#modeSegRow .seg-btn').forEach(x => x.classList.toggle('active', x === b));
        $('p2pLobbyBox').hidden = m !== 'p2p';
        if (m === 'local') seatTypes = ['human', 'human', 'ai', 'ai'];
        else if (m === 'solo') seatTypes = ['human', 'ai', 'ai', 'ai'];
        renderSeatConfigUI(Number($('rPlayerCount').value));
      };
    });
    document.querySelectorAll('#presetSegRow .seg-btn').forEach(b => {
      b.onclick = () => {
        const p = Core.RULE_PRESETS[b.dataset.preset];
        if (p) syncRuleInputsFromState(p);
      };
    });
    $('applyModeBtn').onclick = () => {
      const selectedMode = document.querySelector('#modeSegRow .seg-btn.active')?.dataset.mode || 'solo';
      rules = readRulesFromInputs();
      assistPolicy = $('assistPolicySelect').value;
      playMode = selectedMode;
      if (selectedMode !== 'p2p') { cleanupSession(); isSpectator = false; }
      $('modeDialog').close();
      startNewRound({ resetRound: true });
    };

    $('createRoomBtn').onclick = () => {
      rules = readRulesFromInputs();
      assistPolicy = $('assistPolicySelect').value;
      startP2PRoom({ isHost: true, role: 'player' });
    };
    $('joinRoomBtn').onclick = () => {
      const code = window.PickRedP2P ? window.PickRedP2P.normalizeRoomCode($('joinRoomInput').value) : '';
      if (code.length !== 4) { showToast('Enter 4-char room code'); return; }
      startP2PRoom({ isHost: false, roomCode: code, role: 'player' });
    };
    $('spectateBtn').onclick = () => {
      const code = window.PickRedP2P ? window.PickRedP2P.normalizeRoomCode($('joinRoomInput').value) : '';
      if (code.length !== 4) { showToast('Enter 4-char room code'); return; }
      startP2PRoom({ isHost: false, roomCode: code, role: 'spectator' });
    };
    $('leaveToAiBtn').onclick = () => {
      // Export remaining public stock decryption keys cleanly so AI can finish the round!
      if (p2pMpSession && transport && !p2pIsHost) {
        const remaining = p2pMpSession.plan.publicStock.slice(p2pMpSession.plan.stockCursor);
        const handover = MP.exportRemainingKeys(p2pMpSession.participants[p2pMySeat] || p2pMpSession.participants[0], remaining);
        transport.sendTo(transport.hostPeerId, { type: 'mp_key_handover', handover });
      }
      if (transport) { transport.leaveVoluntarily(); transport = null; }
      cleanupSession();
      playMode = 'solo';
      updateP2PInfo();
      showToast(t('peerHandover', { name: t('you') }));
      startNewRound({ resetRound: true });
    };
    $('disconnectBtn').onclick = () => {
      cleanupSession();
      playMode = 'solo';
      updateP2PInfo();
      renderAll();
    };

    const feltEl = $('helpFeltSelect');
    if (feltEl) {
      feltEl.onchange = e => {
        prefs.felt = e.target.value;
        savePrefs();
        applyAppearance();
      };
    }
    const fcEl = $('helpFourColor');
    if (fcEl) {
      fcEl.onchange = e => {
        prefs.fourColor = e.target.checked;
        savePrefs();
        applyAppearance();
        renderAll();
      };
    }
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.onclick = () => {
        prefs.shellTheme = btn.dataset.swatch || 'warm';
        savePrefs();
        applyShellTheme();
      };
    });
    if ($('helpShellColor')) {
      $('helpShellColor').oninput = e => {
        prefs.shellCustomColor = e.target.value;
        prefs.shellTheme = 'custom';
        savePrefs();
        applyShellTheme();
      };
    }

    $('ioBtn').onclick = () => {
      $('ioTextarea').value = gameState ? Core.exportRecord(gameState) : '';
      $('ioStatus').textContent = '';
      $('ioDialog').showModal();
    };
    $('ioCopyBtn').onclick = () => copyText($('ioTextarea').value);
    $('ioDownloadBtn').onclick = () => {
      const blob = new Blob([$('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', url);
      a.setAttribute('download', 'pick-red-record.txt');
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    $('ioImportBtn').onclick = () => {
      const res = Core.importRecord($('ioTextarea').value);
      if (!res.ok) {
        $('ioStatus').textContent = t('recordError', { err: res.error });
        return;
      }
      rules = res.state.rules;
      gameState = res.state;
      gameState.seatNames = defaultSeatNames(rules.playerCount);
      undoStack = res.snapshots.slice(0, -1);
      redoStack = [];
      roundScoreCommitted = true;
      viewingSeat = gameState.phase === 'playing' ? gameState.turn : 0;
      playMode = 'solo';
      selectedCard = gameState.step === 'flip_choose' ? gameState.pendingFlipCard : null;
      hintedAction = null;
      lastEval = null;
      $('ioStatus').textContent = t('recordLoaded');
      $('ioDialog').close();
      showToast(t('recordLoaded'));
      renderAll();
    };

    $('puzzleBtn').onclick = () => {
      renderPuzzleList();
      $('puzzleDialog').showModal();
    };

    $('shareCopyLinkBtn').onclick = () => {
      const url = $('shareUrlInput').value;
      copyText(shareResultText ? (shareResultText + '\n' + url) : url);
    };
    $('shareCopyRecordBtn').onclick = () => copyText(gameState ? Core.exportRecord(gameState) : '');
    $('shareNativeBtn').onclick = () => {
      if (navigator.share) {
        const payload = { title: t('appTitle'), url: $('shareUrlInput').value };
        if (shareResultText) payload.text = shareResultText;
        navigator.share(payload).catch(() => {});
      }
    };

    $('fatalResetBtn').onclick = () => {
      try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
      prefs = loadPrefs();
      $('fatalOverlay').hidden = true;
      startNewRound({ resetRound: true });
    };
    $('fatalReloadBtn').onclick = () => {
      $('fatalOverlay').hidden = true;
      renderAll();
    };

    document.addEventListener('keydown', e => {
      if (/INPUT|TEXTAREA|SELECT/.test(e.target?.tagName || '')) return;
      if (e.key === '?' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const hd = $('helpDialog');
        if (!hd.open) hd.showModal();
        return;
      }
      if (document.querySelector('dialog[open]')) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'z' && !e.shiftKey) {
          if (undoStack.length > 0 && !isSpectator) { e.preventDefault(); handleUndo(); }
        } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
          if (redoStack.length > 0 && !isSpectator) { e.preventDefault(); handleRedo(); }
        }
      }
    });
    window.addEventListener('pagehide', () => {
      clearTimeout(toastTimer);
      cleanupSession();
    });
  }

  function handleInitialLinks() {
    const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
    const qs = new URLSearchParams(location.search);
    if (hash.get('r')) rules = Core.decodeRules(hash.get('r'));
    const room = qs.get('room');
    if (room && typeof window.PickRedP2P !== 'undefined') {
      const code = window.PickRedP2P.normalizeRoomCode(room);
      if (code.length === 4) {
        startP2PRoom({ isHost: false, roomCode: code, role: qs.get('spectate') === '1' ? 'spectator' : 'player' });
        return true;
      }
    }
    const pzId = hash.get('puzzle');
    if (pzId) {
      startNewRound({ puzzleId: pzId, resetRound: true });
      return true;
    }
    const customP = hash.get('p');
    if (customP) {
      const st = Core.decodeCustomPuzzle(customP);
      if (st) {
        rules = st.rules;
        startNewRound({ customState: st, resetRound: true });
        return true;
      }
    }
    return false;
  }

  function init() {
    aiLevels = [prefs.aiLevel, prefs.aiLevel, prefs.aiLevel, prefs.aiLevel];
    populateLangSelect();
    applyAppearance();
    initPaneResizer();
    bindEvents();
    const handled = handleInitialLinks();
    if (!handled) startNewRound({ resetRound: true });
    applyLanguage(resolveInitialLang());
  }

  // Minimal safe read-only/E2E hook
  window.PickRedApp = {
    getState: () => ({
      phase: gameState?.phase,
      turn: gameState?.turn,
      step: gameState?.step,
      selectedCard,
      tab: activeTab,
      mode: playMode,
      room: p2pRoomCode,
      playerCount: gameState?.rules?.playerCount || 4,
      stockCount: getStockCount(gameState),
      tableCount: gameState?.table?.length || 0,
      handCount: gameState?.hands?.[viewingSeat]?.length || 0,
      undoCount: undoStack.length,
      redoCount: redoStack.length,
      rulesEncoded: Core.encodeRules(rules)
    }),
    loadPuzzle: id => startNewRound({ puzzleId: id, resetRound: true }),
    startLocalP2P: opts => {
      $('p2pTransportSelect').value = 'local';
      startP2PRoom(opts);
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
