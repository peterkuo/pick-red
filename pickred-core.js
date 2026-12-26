/*
 * Pick Red (撿紅點 / 拾紅點) — Pure Deterministic Game Core Engine
 * Card IDs follow shared PokerCards model:
 *   suit = Math.floor(id / 13) (0=♣, 1=♦, 2=♥, 3=♠)
 *   face = id % 13 (0=A, 1=2, ..., 8=9, 9=10, 10=J, 11=Q, 12=K)
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const PC = root.PokerCards || (typeof require === 'function' ? require('./poker-cards.js') : null);

  const SPADE_A = 39; // suit 3, face 0
  const DIAMOND_5 = 17; // suit 1, face 4
  const HEART_5 = 30; // suit 2, face 4

  const RULE_PRESETS = {
    taiwan: {
      preset: 'taiwan',
      playerCount: 4,
      thresholdMode: 'fair',
      spadeA: 30,
      redAce: 20,
      doubleRed5: true,
      sweepBonus: true,
      allRedBonus: true,
      fourSameRule: 'redeal',
      tenJqkMatch: 'same',
      endLeftover: 'lastCapturer'
    },
    pureRed: {
      preset: 'pureRed',
      playerCount: 4,
      thresholdMode: '70_50_40',
      spadeA: 0,
      redAce: 20,
      doubleRed5: true,
      sweepBonus: true,
      allRedBonus: true,
      fourSameRule: 'redeal',
      tenJqkMatch: 'same',
      endLeftover: 'lastCapturer'
    },
    bonusHeavy: {
      preset: 'bonusHeavy',
      playerCount: 4,
      thresholdMode: '60_40_30',
      spadeA: 30,
      redAce: 20,
      doubleRed5: true,
      sweepBonus: true,
      allRedBonus: true,
      fourSameRule: 'sweepAll',
      tenJqkMatch: 'same',
      endLeftover: 'lastCapturer'
    },
    casual: {
      preset: 'casual',
      playerCount: 2,
      thresholdMode: '60_40_30',
      spadeA: 10,
      redAce: 20,
      doubleRed5: false,
      sweepBonus: true,
      allRedBonus: false,
      fourSameRule: 'allow',
      tenJqkMatch: 'anyCourt',
      endLeftover: 'lastCapturer'
    }
  };

  const DEFAULT_RULES = Object.assign({}, RULE_PRESETS.taiwan);

  function normalizeRules(input) {
    const r = Object.assign({}, DEFAULT_RULES, input || {});
    r.playerCount = [2, 3, 4].includes(Number(r.playerCount)) ? Number(r.playerCount) : 4;
    r.thresholdMode = ['fair', '70_50_40', '60_40_30', '100_70_50'].includes(r.thresholdMode) ? r.thresholdMode : 'fair';
    r.spadeA = [0, 10, 20, 30].includes(Number(r.spadeA)) ? Number(r.spadeA) : 30;
    r.redAce = [10, 20].includes(Number(r.redAce)) ? Number(r.redAce) : 20;
    r.doubleRed5 = Boolean(r.doubleRed5);
    r.sweepBonus = Boolean(r.sweepBonus);
    r.allRedBonus = Boolean(r.allRedBonus);
    r.fourSameRule = ['redeal', 'allow', 'sweepAll'].includes(r.fourSameRule) ? r.fourSameRule : 'redeal';
    r.tenJqkMatch = ['same', 'anyCourt'].includes(r.tenJqkMatch) ? r.tenJqkMatch : 'same';
    r.endLeftover = ['lastCapturer', 'discard'].includes(r.endLeftover) ? r.endLeftover : 'lastCapturer';

    // Infer preset name if exact match
    let matched = 'custom';
    for (const [k, p] of Object.entries(RULE_PRESETS)) {
      if (
        p.playerCount === r.playerCount &&
        p.thresholdMode === r.thresholdMode &&
        p.spadeA === r.spadeA &&
        p.redAce === r.redAce &&
        p.doubleRed5 === r.doubleRed5 &&
        p.sweepBonus === r.sweepBonus &&
        p.allRedBonus === r.allRedBonus &&
        p.fourSameRule === r.fourSameRule &&
        p.tenJqkMatch === r.tenJqkMatch &&
        p.endLeftover === r.endLeftover
      ) { matched = k; break; }
    }
    r.preset = matched;
    return r;
  }

  // Short URL/record rule encoding (fully synchronized across links, records, puzzles, P2P, AI)
  function encodeRules(input) {
    const r = normalizeRules(input);
    const thMap = { fair: 'f', '70_50_40': '7', '60_40_30': '6', '100_70_50': '1' };
    const fsMap = { redeal: 'r', allow: 'a', sweepAll: 's' };
    const tjMap = { same: 's', anyCourt: 'c' };
    const elMap = { lastCapturer: 'l', discard: 'd' };
    return [
      r.playerCount,
      r.spadeA,
      r.redAce,
      thMap[r.thresholdMode] || 'f',
      (r.doubleRed5 ? '1' : '0') + (r.sweepBonus ? '1' : '0') + (r.allRedBonus ? '1' : '0'),
      fsMap[r.fourSameRule] || 'r',
      tjMap[r.tenJqkMatch] || 's',
      elMap[r.endLeftover] || 'l'
    ].join('-');
  }

  function decodeRules(str) {
    if (typeof str !== 'string' || !str.trim()) return normalizeRules(DEFAULT_RULES);
    if (RULE_PRESETS[str]) return normalizeRules(RULE_PRESETS[str]);
    const parts = str.trim().split('-');
    if (parts.length < 8) return normalizeRules(DEFAULT_RULES);
    const thRev = { f: 'fair', '7': '70_50_40', '6': '60_40_30', '1': '100_70_50' };
    const fsRev = { r: 'redeal', a: 'allow', s: 'sweepAll' };
    const tjRev = { s: 'same', c: 'anyCourt' };
    const elRev = { l: 'lastCapturer', d: 'discard' };
    const flags = parts[4] || '111';
    return normalizeRules({
      playerCount: Number(parts[0]),
      spadeA: Number(parts[1]),
      redAce: Number(parts[2]),
      thresholdMode: thRev[parts[3]] || 'fair',
      doubleRed5: flags[0] === '1',
      sweepBonus: flags[1] === '1',
      allRedBonus: flags[2] === '1',
      fourSameRule: fsRev[parts[5]] || 'redeal',
      tenJqkMatch: tjRev[parts[6]] || 'same',
      endLeftover: elRev[parts[7]] || 'lastCapturer'
    });
  }

  function handSizeForPlayers(n) {
    if (n === 2) return 12;
    if (n === 3) return 8;
    return 6;
  }

  function isRed(id) {
    const s = PC.suitOf(id);
    return s === 1 || s === 2;
  }

  function isKeyCard(id, rules) {
    const r = rules || DEFAULT_RULES;
    if (id === SPADE_A && r.spadeA > 0) return true;
    const f = PC.faceOf(id);
    return isRed(id) && (f === 0 || f === 8 || f >= 9);
  }

  function cardPoints(id, rules) {
    if (id < 0 || id > 51) return 0;
    const r = rules || DEFAULT_RULES;
    if (id === SPADE_A) return r.spadeA;
    if (!isRed(id)) return 0;
    const face = PC.faceOf(id);
    if (face === 0) return r.redAce;
    if (face <= 8) return face + 1; // 2..9 face value
    return 10; // 10, J, Q, K
  }

  function baseDeckTotal(rules) {
    let sum = 0;
    for (let id = 0; id < 52; id++) sum += cardPoints(id, rules);
    return sum;
  }

  function thresholdForRules(rules) {
    const r = normalizeRules(rules);
    if (r.thresholdMode === '70_50_40') return r.playerCount === 2 ? 70 : (r.playerCount === 3 ? 50 : 40);
    if (r.thresholdMode === '60_40_30') return r.playerCount === 2 ? 60 : (r.playerCount === 3 ? 40 : 30);
    if (r.thresholdMode === '100_70_50') return r.playerCount === 2 ? 100 : (r.playerCount === 3 ? 70 : 50);
    // 'fair' baseline = rounded equal share of deck base points
    return Math.round(baseDeckTotal(r) / r.playerCount);
  }

  // Can cardA match cardB to form a legal capture pair?
  function canMatchPair(cardA, cardB, rules) {
    if (cardA < 0 || cardB < 0 || cardA > 51 || cardB > 51 || cardA === cardB) return false;
    const r = rules || DEFAULT_RULES;
    const fa = PC.faceOf(cardA); // 0=A(1), ..., 8=9, 9=10, 10=J, 11=Q, 12=K
    const fb = PC.faceOf(cardB);
    if (fa <= 8 && fb <= 8) {
      return (fa + 1) + (fb + 1) === 10;
    }
    if (fa >= 9 && fb >= 9) {
      if (r.tenJqkMatch === 'anyCourt' && fa >= 10 && fb >= 10) return true;
      return fa === fb;
    }
    return false;
  }

  function findMatches(card, tableCards, rules) {
    const out = [];
    for (const t of tableCards) {
      if (canMatchPair(card, t, rules)) out.push(t);
    }
    return out;
  }

  // Legal target combinations when playing or flipping `card` against `tableCards`.
  // Returns array of target-id arrays: [[]] for discard (when no matches exist),
  // or [[t1], [t2], ...] (plus [[t1,t2,t3]] if fourSameRule==='sweepAll' and 3 same-rank matches exist).
  function legalTargetsForCard(card, tableCards, rules) {
    const r = rules || DEFAULT_RULES;
    const matches = findMatches(card, tableCards, r);
    if (matches.length === 0) return [[]];
    const opts = [];
    if (r.fourSameRule === 'sweepAll' && matches.length >= 3) {
      const byFace = new Map();
      for (const m of matches) {
        const f = PC.faceOf(m);
        if (!byFace.has(f)) byFace.set(f, []);
        byFace.get(f).push(m);
      }
      for (const [, grp] of byFace) {
        if (grp.length === 3) {
          opts.push(grp.slice().sort((a, b) => a - b));
        }
      }
    }
    for (const m of matches) opts.push([m]);
    return opts;
  }

  function getLegalActions(state, seat) {
    if (!state || state.phase !== 'playing' || state.turn !== seat) return [];
    const actions = [];
    if (state.step === 'flip_choose') {
      const fc = state.pendingFlipCard;
      const targetOpts = legalTargetsForCard(fc, state.table, state.rules);
      for (const targets of targetOpts) {
        actions.push({ kind: 'flip', card: fc, targets });
      }
      return actions;
    }
    const hand = state.hands[seat] || [];
    for (const card of hand) {
      const targetOpts = legalTargetsForCard(card, state.table, state.rules);
      for (const targets of targetOpts) {
        actions.push({ kind: 'hand', card, targets });
      }
    }
    return actions;
  }

  function seededRandom(seed) {
    let s = (seed >>> 0) || 1;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleDeck(rng) {
    const rand = rng || Math.random;
    const deck = Array.from({ length: 52 }, (_, i) => i);
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = deck[i];
      deck[i] = deck[j];
      deck[j] = tmp;
    }
    return deck;
  }

  function hasFourSameRank(cards) {
    if (cards.length < 4) return false;
    const counts = new Map();
    for (const c of cards) {
      const f = PC.faceOf(c);
      counts.set(f, (counts.get(f) || 0) + 1);
      if (counts.get(f) >= 4) return true;
    }
    return false;
  }

  function sortCards(cards, mode) {
    const copy = cards.slice();
    if (mode === 'suit') {
      return copy.sort((a, b) => (PC.suitOf(a) - PC.suitOf(b)) || (PC.faceOf(a) - PC.faceOf(b)));
    }
    if (mode === 'points') {
      return copy.sort((a, b) => (cardPoints(b, DEFAULT_RULES) - cardPoints(a, DEFAULT_RULES)) || (PC.faceOf(a) - PC.faceOf(b)) || (PC.suitOf(b) - PC.suitOf(a)));
    }
    return copy.sort((a, b) => (PC.faceOf(a) - PC.faceOf(b)) || (PC.suitOf(a) - PC.suitOf(b)));
  }

  function cloneState(st) {
    return {
      rules: Object.assign({}, st.rules),
      phase: st.phase,
      roundNo: st.roundNo,
      turn: st.turn,
      starter: st.starter,
      step: st.step,
      pendingFlipCard: st.pendingFlipCard,
      hands: st.hands.map(h => h.slice()),
      table: st.table.slice(),
      stock: st.stock.slice(),
      captured: st.captured.map(c => c.slice()),
      sweeps: st.sweeps.slice(),
      lastCapturer: st.lastCapturer,
      lastFlip: st.lastFlip ? Object.assign({}, st.lastFlip, { targets: st.lastFlip.targets.slice() }) : null,
      history: st.history.map(h => Object.assign({}, h, { targets: h.targets.slice() })),
      roundScores: st.roundScores.slice(),
      baseScores: st.baseScores.slice(),
      bonusScores: st.bonusScores.slice(),
      redCounts: st.redCounts.slice(),
      netScores: st.netScores.slice(),
      bonuses: st.bonuses.map(b => b.slice()),
      winners: st.winners.slice(),
      seatTypes: st.seatTypes.slice(),
      aiLevels: st.aiLevels.slice(),
      seatNames: st.seatNames.slice(),
      assistPolicy: st.assistPolicy,
      cryptoProofVerified: st.cryptoProofVerified,
      puzzleId: st.puzzleId || null,
      redeals: st.redeals || 0,
      seq: typeof st.seq === 'number' ? st.seq : 0,
      controllerEpoch: typeof st.controllerEpoch === 'number' ? st.controllerEpoch : 0,
      processedReqIds: Array.isArray(st.processedReqIds) ? st.processedReqIds.slice(-64) : [],
      initialSnapshot: st.initialSnapshot || null
    };
  }

  function computeSeatBreakdown(captured, sweeps, rules) {
    const r = normalizeRules(rules);
    const n = captured.length;
    const baseScores = new Array(n).fill(0);
    const bonusScores = new Array(n).fill(0);
    const redCounts = new Array(n).fill(0);
    const bonuses = Array.from({ length: n }, () => []);
    const roundScores = new Array(n).fill(0);

    for (let s = 0; s < n; s++) {
      let base = 0;
      let reds = 0;
      let hasD5 = false;
      let hasH5 = false;
      for (const id of captured[s]) {
        base += cardPoints(id, r);
        if (isRed(id)) reds++;
        if (id === DIAMOND_5) hasD5 = true;
        if (id === HEART_5) hasH5 = true;
      }
      baseScores[s] = base;
      redCounts[s] = reds;
      let bonus = 0;
      if (r.doubleRed5 && hasD5 && hasH5) {
        bonus += 30;
        bonuses[s].push('doubleRed5');
      }
      if (r.sweepBonus && sweeps[s] > 0) {
        bonus += sweeps[s] * 10;
        bonuses[s].push('sweep:' + sweeps[s]);
      }
      if (r.allRedBonus && reds === 26) {
        bonus += 50;
        bonuses[s].push('allRed');
      }
      bonusScores[s] = bonus;
      roundScores[s] = base + bonus;
    }

    const threshold = thresholdForRules(r);
    const netScores = roundScores.map(sc => sc - threshold);
    const maxScore = Math.max(...roundScores);
    const winners = [];
    for (let s = 0; s < n; s++) if (roundScores[s] === maxScore) winners.push(s);

    return { threshold, baseScores, bonusScores, redCounts, bonuses, roundScores, netScores, winners };
  }

  function refreshLiveScores(st) {
    const b = computeSeatBreakdown(st.captured, st.sweeps, st.rules);
    st.baseScores = b.baseScores;
    st.bonusScores = b.bonusScores;
    st.redCounts = b.redCounts;
    st.bonuses = b.bonuses;
    st.roundScores = b.roundScores;
    st.netScores = b.netScores;
    st.winners = b.winners;
  }

  function finalizeIfEnded(st) {
    const allHandsEmpty = st.hands.every(h => h.length === 0);
    if (!allHandsEmpty || st.step === 'flip_choose') return;
    // Leftover table cards
    if (st.table.length > 0 && st.rules.endLeftover === 'lastCapturer' && st.lastCapturer !== null) {
      const lc = st.lastCapturer;
      st.captured[lc].push(...st.table);
      st.history.push({ action: 'leftover', seat: lc, card: -1, targets: st.table.slice(), swept: false, pts: st.table.reduce((a, c) => a + cardPoints(c, st.rules), 0) });
      st.table = [];
    }
    st.phase = 'ended';
    refreshLiveScores(st);
  }

  function createGameState(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const n = rules.playerCount;
    const hs = handSizeForPlayers(n);

    let hands, table, stock, redeals = 0;
    if (o.hands && o.table && o.stock) {
      hands = o.hands.map(h => h.slice());
      table = o.table.slice();
      stock = o.stock.slice();
    } else {
      const rng = o.rng || Math.random;
      let ok = false;
      while (!ok) {
        const deck = shuffleDeck(rng);
        hands = Array.from({ length: n }, () => []);
        let cursor = 0;
        for (let r = 0; r < hs; r++) {
          for (let s = 0; s < n; s++) hands[s].push(deck[cursor++]);
        }
        table = deck.slice(cursor, cursor + 4);
        cursor += 4;
        stock = deck.slice(cursor);
        if (rules.fourSameRule === 'redeal' && hasFourSameRank(table) && redeals < 10) {
          redeals++;
        } else {
          ok = true;
        }
      }
    }

    const starter = (typeof o.starter === 'number' && o.starter >= 0 && o.starter < n) ? o.starter : 0;
    const seatTypes = Array.from({ length: n }, (_, i) => (o.seatTypes && o.seatTypes[i]) || (i === 0 ? 'human' : 'ai'));
    const aiLevels = Array.from({ length: n }, (_, i) => (o.aiLevels && o.aiLevels[i]) || 3);
    const seatNames = Array.from({ length: n }, (_, i) => (o.seatNames && o.seatNames[i]) || ('P' + (i + 1)));

    const st = {
      rules,
      phase: o.phase || 'playing',
      roundNo: o.roundNo || 1,
      turn: (typeof o.turn === 'number' && o.turn >= 0 && o.turn < n) ? o.turn : starter,
      starter,
      step: o.step || 'hand',
      pendingFlipCard: (typeof o.pendingFlipCard === 'number') ? o.pendingFlipCard : null,
      hands,
      table,
      stock,
      captured: o.captured ? o.captured.map(c => c.slice()) : Array.from({ length: n }, () => []),
      sweeps: o.sweeps ? o.sweeps.slice() : new Array(n).fill(0),
      lastCapturer: (typeof o.lastCapturer === 'number') ? o.lastCapturer : null,
      lastFlip: null,
      history: o.history ? o.history.slice() : [],
      roundScores: new Array(n).fill(0),
      baseScores: new Array(n).fill(0),
      bonusScores: new Array(n).fill(0),
      redCounts: new Array(n).fill(0),
      netScores: new Array(n).fill(0),
      bonuses: Array.from({ length: n }, () => []),
      winners: [],
      seatTypes,
      aiLevels,
      seatNames,
      assistPolicy: o.assistPolicy || 'off',
      cryptoProofVerified: o.cryptoProofVerified ?? null,
      puzzleId: o.puzzleId || null,
      redeals,
      seq: typeof o.seq === 'number' ? o.seq : 0,
      controllerEpoch: typeof o.controllerEpoch === 'number' ? o.controllerEpoch : 0,
      processedReqIds: Array.isArray(o.processedReqIds) ? o.processedReqIds.slice(-64) : [],
      initialSnapshot: null
    };
    refreshLiveScores(st);
    if (!o.skipInitialSnap) {
      st.initialSnapshot = {
        rules: encodeRules(st.rules),
        starter: st.starter,
        turn: st.turn,
        step: st.step,
        pendingFlipCard: st.pendingFlipCard,
        hands: st.hands.map(h => h.slice()),
        table: st.table.slice(),
        stock: st.stock.slice(),
        captured: st.captured.map(c => c.slice()),
        sweeps: st.sweeps.slice(),
        lastCapturer: st.lastCapturer
      };
    }
    return st;
  }

  function arraysEqualUnordered(a, b) {
    if (a.length !== b.length) return false;
    const sa = a.slice().sort((x, y) => x - y);
    const sb = b.slice().sort((x, y) => x - y);
    return sa.every((v, i) => v === sb[i]);
  }

  // Strictly validate and apply a single action:
  //   kind='hand': player plays `card` from hand against `targets` (or [] to discard),
  //                then automatically flips next stock card unless `opts.deferFlip` or `stock` empty.
  //   kind='flip': player resolves `pendingFlipCard` by choosing `targets`.
  //   `opts.forcedFlipCard`: optional card ID decrypted externally via Mental Poker SRA!
  function applyAction(state, seat, card, targets, opts) {
    const o = opts || {};
    if (!state) return { ok: false, error: 'round_ended' };
    if (typeof o.controllerEpoch === 'number' && o.controllerEpoch !== (state.controllerEpoch || 0)) {
      return { ok: true, state: cloneState(state), ignored: 'stale_epoch' };
    }
    if (typeof o.seq === 'number' && o.seq < (state.seq || 0)) {
      return { ok: true, state: cloneState(state), ignored: 'stale_seq' };
    }
    if (typeof o.reqId === 'string' && o.reqId && Array.isArray(state.processedReqIds) && state.processedReqIds.includes(o.reqId)) {
      return { ok: true, state: cloneState(state), ignored: 'duplicate_req' };
    }
    if (state.phase !== 'playing') return { ok: false, error: 'round_ended' };
    if (seat !== state.turn) return { ok: false, error: 'not_your_turn' };
    const tList = Array.isArray(targets) ? targets.slice() : [];
    const st = cloneState(state);
    const r = st.rules;

    if (st.step === 'flip_choose') {
      const fc = st.pendingFlipCard;
      if (card !== fc) return { ok: false, error: 'must_resolve_flip' };
      const legal = legalTargetsForCard(fc, st.table, r);
      const validOpt = legal.find(opt => arraysEqualUnordered(opt, tList));
      if (!validOpt) return { ok: false, error: 'invalid_target' };

      st.pendingFlipCard = null;
      st.step = 'hand';
      resolveCardPlacement(st, seat, fc, validOpt, 'flip');
      st.turn = (st.turn + 1) % r.playerCount;
      st.seq = (st.seq || 0) + 1;
      if (typeof o.reqId === 'string' && o.reqId) {
        st.processedReqIds.push(o.reqId);
        if (st.processedReqIds.length > 64) st.processedReqIds = st.processedReqIds.slice(-64);
      }
      refreshLiveScores(st);
      finalizeIfEnded(st);
      return { ok: true, state: st };
    }

    // step === 'hand'
    const hand = st.hands[seat];
    const idx = hand.indexOf(card);
    if (idx === -1) return { ok: false, error: 'card_not_in_hand' };
    const legal = legalTargetsForCard(card, st.table, r);
    const validOpt = legal.find(opt => arraysEqualUnordered(opt, tList));
    if (!validOpt) return { ok: false, error: 'invalid_target' };

    hand.splice(idx, 1);
    resolveCardPlacement(st, seat, card, validOpt, 'hand');

    // Auto-flip stock card
    let flipCard = null;
    if (typeof o.forcedFlipCard === 'number' && o.forcedFlipCard >= 0 && o.forcedFlipCard <= 51) {
      const fi = st.stock.indexOf(o.forcedFlipCard);
      if (fi !== -1) st.stock.splice(fi, 1);
      else if (st.stock.length > 0 && st.stock[0] < 0) st.stock.shift();
      flipCard = o.forcedFlipCard;
    } else if (st.stock.length > 0 && !o.deferFlip) {
      flipCard = st.stock.shift();
    }

    if (flipCard !== null) {
      const flipOpts = legalTargetsForCard(flipCard, st.table, r);
      if (flipOpts.length === 1) {
        // Unambiguous: either discard ([]), single match ([t]), or forced sweepAll ([t1,t2,t3])
        resolveCardPlacement(st, seat, flipCard, flipOpts[0], 'flip');
        st.turn = (st.turn + 1) % r.playerCount;
      } else {
        // Multiple legal targets on flipped card -> let player/AI choose!
        st.step = 'flip_choose';
        st.pendingFlipCard = flipCard;
        st.lastFlip = { seat, card: flipCard, targets: [], swept: false, pts: 0, pending: true };
      }
    } else {
      st.turn = (st.turn + 1) % r.playerCount;
    }

    st.seq = (st.seq || 0) + 1;
    if (typeof o.reqId === 'string' && o.reqId) {
      st.processedReqIds.push(o.reqId);
      if (st.processedReqIds.length > 64) st.processedReqIds = st.processedReqIds.slice(-64);
    }
    refreshLiveScores(st);
    finalizeIfEnded(st);
    return { ok: true, state: st };
  }

  function resolveCardPlacement(st, seat, card, targets, actionKind) {
    const r = st.rules;
    if (targets.length === 0) {
      st.table.push(card);
      const entry = { action: actionKind, seat, card, targets: [], swept: false, pts: 0 };
      st.history.push(entry);
      if (actionKind === 'flip') st.lastFlip = Object.assign({}, entry, { pending: false });
      return;
    }
    // Remove targets from table
    let pts = cardPoints(card, r);
    for (const tid of targets) {
      const ti = st.table.indexOf(tid);
      if (ti !== -1) st.table.splice(ti, 1);
      pts += cardPoints(tid, r);
    }
    st.captured[seat].push(card, ...targets);
    st.lastCapturer = seat;

    let swept = false;
    // Sweep bonus: clearing the table when playing/flipping (ignore very last empty board if already 0)
    if (st.table.length === 0 && r.sweepBonus) {
      st.sweeps[seat]++;
      swept = true;
      pts += 10;
    }

    const entry = { action: actionKind, seat, card, targets: targets.slice(), swept, pts };
    st.history.push(entry);
    if (actionKind === 'flip') st.lastFlip = Object.assign({}, entry, { pending: false });
  }

  // Strictly isolated public/own view for AI & Evaluation (NEVER exposes opponents' hands or stock order!)
  function makeVisibleState(st, viewerSeat) {
    const n = st.rules.playerCount;
    return {
      rules: Object.assign({}, st.rules),
      phase: st.phase,
      roundNo: st.roundNo,
      turn: st.turn,
      step: st.step,
      pendingFlipCard: st.pendingFlipCard,
      viewerSeat,
      myHand: (viewerSeat >= 0 && viewerSeat < n && st.hands[viewerSeat]) ? st.hands[viewerSeat].slice() : [],
      handCounts: st.hands.map(h => h.length),
      table: st.table.slice(),
      stockCount: typeof st.stockCount === 'number' ? st.stockCount : st.stock.length,
      captured: st.captured.map(c => c.slice()),
      sweeps: st.sweeps.slice(),
      lastCapturer: st.lastCapturer,
      roundScores: st.roundScores.slice(),
      netScores: st.netScores.slice(),
      history: st.history.map(h => Object.assign({}, h, { targets: h.targets.slice() })),
      seatTypes: st.seatTypes.slice(),
      aiLevels: st.aiLevels.slice()
    };
  }

  // Strictly isolated snapshot sanitizer for P2P network broadcast & spectators (#8, #11, #13, #14)
  function sanitizeStateForPlayer(st, viewerSeat) {
    const n = st.rules.playerCount;
    const isEnded = st.phase === 'ended';
    const vSeat = typeof viewerSeat === 'number' ? viewerSeat : -1;
    const stockCount = typeof st.stockCount === 'number' ? st.stockCount : (Array.isArray(st.stock) ? st.stock.length : 0);
    return {
      rules: Object.assign({}, st.rules),
      phase: st.phase,
      roundNo: st.roundNo,
      turn: st.turn,
      starter: st.starter,
      step: st.step,
      pendingFlipCard: st.pendingFlipCard,
      seq: typeof st.seq === 'number' ? st.seq : 0,
      controllerEpoch: typeof st.controllerEpoch === 'number' ? st.controllerEpoch : 0,
      hands: st.hands.map((h, s) => (isEnded || (vSeat >= 0 && vSeat < n && s === vSeat)) ? h.slice() : new Array(h.length).fill(-1)),
      handCounts: st.hands.map(h => h.length),
      table: st.table.slice(),
      stock: [],
      stockCount,
      captured: st.captured.map(c => c.slice()),
      sweeps: st.sweeps.slice(),
      lastCapturer: st.lastCapturer,
      lastFlip: st.lastFlip ? Object.assign({}, st.lastFlip, { targets: st.lastFlip.targets.slice() }) : null,
      history: st.history.map(h => Object.assign({}, h, { targets: h.targets.slice() })),
      roundScores: st.roundScores.slice(),
      baseScores: st.baseScores.slice(),
      bonusScores: st.bonusScores.slice(),
      redCounts: st.redCounts.slice(),
      netScores: st.netScores.slice(),
      bonuses: st.bonuses.map(b => b.slice()),
      winners: st.winners.slice(),
      seatTypes: st.seatTypes.slice(),
      aiLevels: st.aiLevels.slice(),
      seatNames: st.seatNames.slice(),
      assistPolicy: st.assistPolicy,
      cryptoProofVerified: st.cryptoProofVerified,
      puzzleId: st.puzzleId || null,
      redeals: st.redeals || 0
    };
  }

  // Compute exact unknown card pool for Bayesian counting from visibleState
  function getUnknownPool(vis) {
    const known = new Set();
    for (const c of vis.myHand) known.add(c);
    for (const c of vis.table) known.add(c);
    if (typeof vis.pendingFlipCard === 'number') known.add(vis.pendingFlipCard);
    for (const pile of vis.captured) {
      for (const c of pile) known.add(c);
    }
    const pool = [];
    for (let id = 0; id < 52; id++) {
      if (!known.has(id)) pool.push(id);
    }
    return pool;
  }

  // Helper to build a valid 52-card puzzle with exact remaining deck allocation
  function buildPuzzleState(spec) {
    const rules = normalizeRules(spec.rules || RULE_PRESETS.taiwan);
    const n = rules.playerCount;
    const used = new Set();
    const take = list => (list || []).map(s => {
      const id = typeof s === 'number' ? s : PC.parseCard(s);
      if (id < 0 || used.has(id)) throw new Error('Bad puzzle card ' + s + ' in ' + spec.id);
      used.add(id);
      return id;
    });
    const hands = Array.from({ length: n }, (_, i) => take(spec.hands[i]));
    const table = take(spec.table);
    const stock = take(spec.stock);
    const captured = Array.from({ length: n }, (_, i) => take((spec.captured && spec.captured[i]) || []));
    const pendingFlipCard = spec.pendingFlipCard != null ? take([spec.pendingFlipCard])[0] : null;

    // Distribute remaining cards into opponents' captured piles so 52-card conservation holds 100%
    // For p8-block-allred, put remaining non-red cards in opponent and keep player 0 at 0 reds until they grab D2!
    const leftovers = [];
    for (let id = 0; id < 52; id++) if (!used.has(id)) leftovers.push(id);
    for (let i = 0; i < leftovers.length; i++) {
      const c = leftovers[i];
      if (spec.keepZeroRedFor && spec.keepZeroRedFor.includes(0) && isRed(c)) {
        captured[1 % n].push(c);
      } else {
        captured[(i + 1) % n].push(c);
      }
    }

    return createGameState({
      rules,
      hands,
      table,
      stock,
      captured,
      sweeps: spec.sweeps || new Array(n).fill(0),
      lastCapturer: spec.lastCapturer != null ? spec.lastCapturer : 0,
      turn: spec.turn || 0,
      starter: spec.turn || 0,
      step: spec.step || 'hand',
      pendingFlipCard,
      puzzleId: spec.id,
      seatNames: Array.from({ length: n }, (_, i) => 'P' + (i + 1))
    });
  }

  // 10 Classic Pick Red Endgame / Tactical Puzzles
  const PUZZLES = [
    {
      id: 'p1-spade-a-trap',
      titleKey: 'pz1Title',
      goalKey: 'pz1Goal',
      hintKey: 'pz1Hint',
      rules: { playerCount: 2, spadeA: 30, redAce: 20, doubleRed5: true, sweepBonus: true, allRedBonus: true },
      turn: 0,
      hands: [['S9', 'H2'], ['C9', 'D8']],
      table: ['SA', 'D9', 'C3'],
      stock: ['C4', 'S5'],
      captured: [[], []]
    },
    {
      id: 'p2-double-red5',
      titleKey: 'pz2Title',
      goalKey: 'pz2Goal',
      hintKey: 'pz2Hint',
      rules: { playerCount: 2, spadeA: 30, redAce: 20, doubleRed5: true, sweepBonus: true, allRedBonus: true },
      turn: 0,
      hands: [['S5'], ['C2']],
      table: ['D5', 'C5', 'S8'],
      stock: [],
      captured: [['H5'], []]
    },
    {
      id: 'p3-safe-discard',
      titleKey: 'pz3Title',
      goalKey: 'pz3Goal',
      hintKey: 'pz3Hint',
      rules: { playerCount: 2, spadeA: 30, redAce: 20, doubleRed5: true, sweepBonus: true, allRedBonus: true },
      turn: 0,
      hands: [['HA', 'C3'], ['C9', 'D8']],
      table: ['S2', 'SQ'],
      stock: [],
      captured: [['C7', 'D7', 'H7'], ['S9', 'D9', 'H9']]
    },
    {
      id: 'p4-sweep-bonus',
      titleKey: 'pz4Title',
      goalKey: 'pz4Goal',
      hintKey: 'pz4Hint',
      rules: { playerCount: 2, spadeA: 30, redAce: 20, doubleRed5: true, sweepBonus: true, allRedBonus: true },
      turn: 0,
      hands: [['D4', 'C7'], ['S6', 'H8']],
      table: ['H6'],
      stock: ['C2'],
      captured: [[], []]
    },
    {
      id: 'p5-red-ace-choice',
      titleKey: 'pz5Title',
      goalKey: 'pz5Goal',
      hintKey: 'pz5Hint',
      rules: { playerCount: 2, spadeA: 30, redAce: 20, doubleRed5: true, sweepBonus: true, allRedBonus: true },
      turn: 0,
      hands: [['C9'], ['D2']],
      table: ['HA', 'CA', 'SQ'],
      stock: [],
      captured: [[], []]
    },
    {
      id: 'p6-flip-choice',
      titleKey: 'pz6Title',
      goalKey: 'pz6Goal',
      hintKey: 'pz6Hint',
      rules: { playerCount: 2, spadeA: 30, redAce: 20, doubleRed5: true, sweepBonus: true, allRedBonus: true },
      turn: 0,
      step: 'flip_choose',
      pendingFlipCard: 'S6',
      hands: [['C2'], ['D3']],
      table: ['H4', 'C4', 'CK'],
      stock: [],
      captured: [[], []]
    },
    {
      id: 'p7-last-stock-mate',
      titleKey: 'pz7Title',
      goalKey: 'pz7Goal',
      hintKey: 'pz7Hint',
      rules: { playerCount: 2, spadeA: 30, redAce: 20, doubleRed5: true, sweepBonus: true, allRedBonus: true },
      turn: 0,
      hands: [['HK', 'S2'], ['CK', 'H8']],
      table: ['DK', 'C8'],
      stock: ['SQ'],
      captured: [[], []]
    },
    {
      id: 'p8-block-allred',
      titleKey: 'pz8Title',
      goalKey: 'pz8Goal',
      hintKey: 'pz8Hint',
      rules: { playerCount: 2, spadeA: 30, redAce: 20, doubleRed5: true, sweepBonus: true, allRedBonus: true },
      turn: 0,
      keepZeroRedFor: [0],
      hands: [['S8', 'C3'], ['H7', 'D3']],
      table: ['D2', 'C2', 'SJ'],
      stock: [],
      captured: [[], ['HA', 'H2', 'H3', 'H4', 'H5', 'H6', 'H8', 'H9', 'H10', 'HJ', 'HQ', 'HK', 'DA', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'DJ', 'DQ', 'DK']]
    },
    {
      id: 'p9-two-player-sprint',
      titleKey: 'pz9Title',
      goalKey: 'pz9Goal',
      hintKey: 'pz9Hint',
      rules: { playerCount: 2, spadeA: 30, redAce: 20, doubleRed5: true, sweepBonus: true, allRedBonus: true, thresholdMode: '70_50_40' },
      turn: 0,
      hands: [['H10', 'D9'], ['S10', 'C9']],
      table: ['D10', 'SA', 'C4'],
      stock: [],
      captured: [['HA', 'HK', 'HQ', 'HJ'], ['DA', 'H9']]
    },
    {
      id: 'p10-ten-jqk-endgame',
      titleKey: 'pz10Title',
      goalKey: 'pz10Goal',
      hintKey: 'pz10Hint',
      rules: { playerCount: 4, spadeA: 30, redAce: 20, doubleRed5: true, sweepBonus: true, allRedBonus: true },
      turn: 0,
      hands: [['CJ', 'HQ'], ['SJ', 'SQ'], ['C6', 'D6'], ['S7', 'H7']],
      table: ['HJ', 'DJ', 'CQ'],
      stock: [],
      captured: [[], [], [], []]
    }
  ];

  function createPuzzleState(id) {
    const spec = PUZZLES.find(p => p.id === id) || PUZZLES[0];
    return buildPuzzleState(spec);
  }

  // Record Export / Import ("PICK-RED-RECORD v1") with full paste-to-restore replay!
  function exportRecord(state) {
    const init = state.initialSnapshot || {
      rules: encodeRules(state.rules),
      starter: state.starter,
      turn: state.starter,
      step: 'hand',
      pendingFlipCard: null,
      hands: state.hands,
      table: state.table,
      stock: state.stock,
      captured: state.captured,
      sweeps: state.sweeps,
      lastCapturer: state.lastCapturer
    };
    const lines = [
      'PICK-RED-RECORD v1',
      'RULES: ' + init.rules,
      'STARTER: ' + init.starter,
      'TABLE: ' + init.table.map(c => PC.cardCode(c)).join(','),
      'STOCK: ' + init.stock.map(c => PC.cardCode(c)).join(',')
    ];
    for (let s = 0; s < init.hands.length; s++) {
      lines.push('HAND' + s + ': ' + init.hands[s].map(c => PC.cardCode(c)).join(','));
      if (init.captured && init.captured[s] && init.captured[s].length) {
        lines.push('CAP' + s + ': ' + init.captured[s].map(c => PC.cardCode(c)).join(','));
      }
    }
    if (init.step === 'flip_choose' && init.pendingFlipCard != null) {
      lines.push('PENDING: ' + PC.cardCode(init.pendingFlipCard));
    }
    if (init.sweeps && init.sweeps.some(x => x > 0)) lines.push('SWEEPS: ' + init.sweeps.join(','));
    if (init.lastCapturer !== null && init.lastCapturer !== undefined) lines.push('LASTCAP: ' + init.lastCapturer);
    if (state.puzzleId) lines.push('PUZZLE: ' + state.puzzleId);
    lines.push('MOVES:');
    for (const h of state.history) {
      if (h.action === 'leftover') continue;
      const prefix = h.action === 'flip' ? 'F' : 'H';
      const tgt = h.targets.length ? ':' + h.targets.map(c => PC.cardCode(c)).join(',') : '';
      lines.push(`${prefix}:${h.seat}:${PC.cardCode(h.card)}${tgt}`);
    }
    return lines.join('\n');
  }

  function parseCardList(str) {
    if (!str || !str.trim()) return [];
    return str.trim().split(',').map(s => PC.parseCard(s.trim())).filter(id => id >= 0);
  }

  function importRecord(text) {
    if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'empty' };
    const lines = text.replaceAll('\r\n', '\n').split('\n').map(l => l.trim()).filter(Boolean);
    if (!/^PICK-RED-RECORD v1$/i.test(lines[0])) return { ok: false, error: 'bad_header' };

    let rules = normalizeRules(DEFAULT_RULES);
    let starter = 0;
    let table = [];
    let stock = [];
    let sweeps = [];
    let lastCapturer = null;
    let pendingFlipCard = null;
    let puzzleId = null;
    const handsMap = new Map();
    const capMap = new Map();
    let inMoves = false;
    const moveLines = [];

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (line === 'MOVES:') { inMoves = true; continue; }
      if (inMoves) { moveLines.push(line); continue; }
      const sep = line.indexOf(':');
      if (sep === -1) continue;
      const k = line.slice(0, sep).trim().toUpperCase();
      const v = line.slice(sep + 1).trim();
      if (k === 'RULES') rules = decodeRules(v);
      else if (k === 'STARTER') starter = Number(v) || 0;
      else if (k === 'TABLE') table = parseCardList(v);
      else if (k === 'STOCK') stock = parseCardList(v);
      else if (k === 'SWEEPS') sweeps = v.split(',').map(x => Number(x) || 0);
      else if (k === 'LASTCAP') lastCapturer = v === 'null' ? null : Number(v);
      else if (k === 'PENDING') pendingFlipCard = PC.parseCard(v);
      else if (k === 'PUZZLE') puzzleId = v;
      else if (k.startsWith('HAND')) handsMap.set(Number(k.slice(4)), parseCardList(v));
      else if (k.startsWith('CAP')) capMap.set(Number(k.slice(3)), parseCardList(v));
    }

    const n = rules.playerCount;
    const hands = Array.from({ length: n }, (_, s) => handsMap.get(s) || []);
    const captured = Array.from({ length: n }, (_, s) => capMap.get(s) || []);
    const st0 = createGameState({
      rules,
      hands,
      table,
      stock,
      captured,
      sweeps: sweeps.length === n ? sweeps : new Array(n).fill(0),
      lastCapturer,
      starter,
      turn: starter,
      step: pendingFlipCard != null && pendingFlipCard >= 0 ? 'flip_choose' : 'hand',
      pendingFlipCard: pendingFlipCard != null && pendingFlipCard >= 0 ? pendingFlipCard : null,
      puzzleId
    });

    const snapshots = [cloneState(st0)];
    let cur = st0;
    for (const ml of moveLines) {
      const parts = ml.split(':');
      if (parts.length < 3) continue;
      const kind = parts[0].toUpperCase();
      const seat = Number(parts[1]);
      const card = PC.parseCard(parts[2]);
      const targets = parts[3] ? parseCardList(parts[3]) : [];
      if (kind === 'F' && cur.step === 'hand') {
        // Flip events automatically occurred right after 'H' when unambiguous; skip auto-flips!
        continue;
      }
      const res = applyAction(cur, seat, card, targets, {
        deferFlip: false
      });
      if (!res.ok) return { ok: false, error: 'replay_error:' + res.error + '@' + ml };
      cur = res.state;
      snapshots.push(cloneState(cur));
    }
    return { ok: true, state: cur, snapshots };
  }

  // Custom puzzle share code helper (#p=...)
  function encodeCustomPuzzle(state) {
    return encodeURIComponent(btoa(unescape(encodeURIComponent(exportRecord(state)))));
  }

  function decodeCustomPuzzle(encoded) {
    try {
      const raw = decodeURIComponent(escape(atob(decodeURIComponent(encoded))));
      const res = importRecord(raw);
      return res.ok ? res.state : null;
    } catch {
      return null;
    }
  }

  const api = {
    SPADE_A,
    DIAMOND_5,
    HEART_5,
    RULE_PRESETS,
    DEFAULT_RULES,
    normalizeRules,
    encodeRules,
    decodeRules,
    handSizeForPlayers,
    isRed,
    isKeyCard,
    cardPoints,
    baseDeckTotal,
    thresholdForRules,
    canMatchPair,
    findMatches,
    legalTargetsForCard,
    getLegalActions,
    seededRandom,
    shuffleDeck,
    hasFourSameRank,
    sortCards,
    cloneState,
    computeSeatBreakdown,
    createGameState,
    applyAction,
    makeVisibleState,
    sanitizeStateForPlayer,
    getUnknownPool,
    PUZZLES,
    createPuzzleState,
    exportRecord,
    importRecord,
    encodeCustomPuzzle,
    decodeCustomPuzzle
  };

  root.PickRedCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
