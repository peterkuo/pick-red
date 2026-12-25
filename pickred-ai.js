/*
 * Pick Red (撿紅點) — Human-Ceiling AI & Evaluation Engine (Lv.1 – Lv.6)
 * Strictly isolated to visibleState (NEVER peeks at hidden opponent hands or stock order!).
 * Techniques:
 *   - Exact Bayesian unseen-card pool tracking
 *   - Immediate capture + Double Red 5 + Sweep + All-Red blocking heuristics
 *   - Exact 1-step stock-flip Expected Value (EV) over unknownPool
 *   - Discard danger (next-player snatch risk) & hand pairing synergy
 *   - CRN (Common Random Numbers) multi-world lookahead for L5 & L6
 *   - Endgame exact search when stock is empty & few cards remain
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const PC = root.PokerCards || (typeof require === 'function' ? require('./poker-cards.js') : null);
  const Core = root.PickRedCore || (typeof require === 'function' ? require('./pickred-core.js') : null);

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function seededRng(seed) {
    let s = (seed >>> 0) || 1;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Compute immediate point gain including bonus deltas for capturing (card + targets)
  function captureGain(card, targets, vis, seat, rules) {
    const r = rules || vis.rules;
    const isCapture = targets.length > 0;
    if (!isCapture) return { pts: 0, bonus: 0, total: 0, swept: false, triggersDouble5: false, blocksAllRed: false, advancesAllRed: false };

    let pts = Core.cardPoints(card, r);
    let capturedRedsNow = Core.isRed(card) ? 1 : 0;
    let hasNewD5 = card === Core.DIAMOND_5;
    let hasNewH5 = card === Core.HEART_5;

    for (const t of targets) {
      pts += Core.cardPoints(t, r);
      if (Core.isRed(t)) capturedRedsNow++;
      if (t === Core.DIAMOND_5) hasNewD5 = true;
      if (t === Core.HEART_5) hasNewH5 = true;
    }

    let bonus = 0;
    const myCap = vis.captured[seat] || [];
    const iHaveD5 = myCap.includes(Core.DIAMOND_5);
    const iHaveH5 = myCap.includes(Core.HEART_5);
    const willHaveD5 = iHaveD5 || hasNewD5;
    const willHaveH5 = iHaveH5 || hasNewH5;
    let triggersDouble5 = false;
    if (r.doubleRed5 && !(iHaveD5 && iHaveH5) && willHaveD5 && willHaveH5) {
      bonus += 30;
      triggersDouble5 = true;
    }

    const swept = vis.table.length === targets.length;
    if (swept && r.sweepBonus) bonus += 10;

    // All-Red attack & defense valuation
    let blocksAllRed = false;
    let advancesAllRed = false;
    if (r.allRedBonus && capturedRedsNow > 0) {
      let maxOppReds = 0;
      const myReds = myCap.filter(c => Core.isRed(c)).length;
      for (let s = 0; s < r.playerCount; s++) {
        if (s === seat) continue;
        const cnt = (vis.captured[s] || []).filter(c => Core.isRed(c)).length;
        if (cnt > maxOppReds) maxOppReds = cnt;
      }
      if (myReds === 0 && maxOppReds >= 16) {
        bonus += 45; // huge defensive value breaking opponent's All-Red!
        blocksAllRed = true;
      } else if (myReds + capturedRedsNow === 26) {
        bonus += 50;
        advancesAllRed = true;
      } else if (maxOppReds === 0 && myReds >= 14) {
        bonus += 8; // keep pressure on All-Red
        advancesAllRed = true;
      }
    }

    return { pts, bonus, total: pts + bonus, swept, triggersDouble5, blocksAllRed, advancesAllRed };
  }

  // How dangerous is leaving card `c` exposed on the table given `unknownPool`?
  function exposureRisk(c, unknownPool, vis, seat, rules) {
    if (!unknownPool.length) return 0;
    const r = rules || vis.rules;
    const cp = Core.cardPoints(c, r);
    const matchesInPool = [];
    for (const u of unknownPool) {
      if (Core.canMatchPair(c, u, r)) matchesInPool.push(u);
    }
    if (!matchesInPool.length) {
      // Zero danger! Nobody can capture this card unless matched by future discard or leftover.
      return 0;
    }
    // Probability that an opponent holds at least one matching card in their hand
    const oppCardsTotal = vis.handCounts.reduce((acc, cnt, idx) => idx === seat ? acc : acc + cnt, 0);
    const m = matchesInPool.length;
    const nPool = unknownPool.length;
    const pSnatch = oppCardsTotal <= 0 ? 0 : Math.min(1, 1 - Math.pow(Math.max(0, (nPool - m) / nPool), Math.min(oppCardsTotal, nPool)));
    const avgPartnerPts = matchesInPool.reduce((acc, u) => acc + Core.cardPoints(u, r), 0) / m;

    // Extra hazard if leaving D5/H5 while an opponent already holds the other red 5
    let d5Risk = 0;
    if (r.doubleRed5 && (c === Core.DIAMOND_5 || c === Core.HEART_5)) {
      const other = c === Core.DIAMOND_5 ? Core.HEART_5 : Core.DIAMOND_5;
      for (let s = 0; s < r.playerCount; s++) {
        if (s !== seat && (vis.captured[s] || []).includes(other)) d5Risk = 26;
      }
    }

    // Extra hazard if card is a red card and an opponent threatens All-Red
    let allRedRisk = 0;
    if (r.allRedBonus && Core.isRed(c)) {
      for (let s = 0; s < r.playerCount; s++) {
        if (s === seat) continue;
        const cnt = (vis.captured[s] || []).filter(x => Core.isRed(x)).length;
        if (cnt >= 16) allRedRisk = 20;
      }
    }

    // Slight danger for high-value black card that allows capturing high red? No, black cards expose matching partner's points
    const highThreat = cp > 0 ? cp : 0.4;
    return pSnatch * (highThreat + avgPartnerPts * 0.52 + d5Risk + allRedRisk);
  }

  // Exact 1-step expectation of the mandatory stock flip right after playing a hand action
  function exactFlipEV(nextTable, playedCard, poolAfterHand, vis, seat, rules) {
    if (vis.stockCount <= 0 || !poolAfterHand.length) return 0;
    const r = rules || vis.rules;
    let sum = 0;
    for (let i = 0; i < poolAfterHand.length; i++) {
      const fc = poolAfterHand[i];
      const opts = Core.legalTargetsForCard(fc, nextTable, r);
      if (opts.length === 1 && opts[0].length === 0) {
        // Unmatched flip lands on table: penalize slight exposure of fc
        sum -= Core.cardPoints(fc, r) * 0.14;
      } else {
        // Take best target among legal matches
        let best = -Infinity;
        for (const tList of opts) {
          const g = captureGain(fc, tList, {
            rules: r, table: nextTable, captured: vis.captured, handCounts: vis.handCounts
          }, seat, r);
          const sc = g.total - (tList.length === 0 ? 0 : 0);
          if (sc > best) best = sc;
        }
        sum += best;
      }
    }
    return sum / poolAfterHand.length;
  }

  // Hand retention synergy: penalize burning a versatile low-point card that keeps options for remaining red cards on table/in pool
  function handSynergyAfter(handAfter, tableAfter, poolAfter, rules) {
    let syn = 0;
    for (const c of handAfter) {
      let tableMatchVal = 0;
      for (const t of tableAfter) {
        if (Core.canMatchPair(c, t, rules)) {
          tableMatchVal = Math.max(tableMatchVal, Core.cardPoints(c, rules) + Core.cardPoints(t, rules));
        }
      }
      if (tableMatchVal > 0) {
        syn += tableMatchVal * 0.22;
      } else {
        // Count partners left in unknown pool
        let livePartners = 0;
        let redPartnerVal = 0;
        for (const u of poolAfter) {
          if (Core.canMatchPair(c, u, rules)) {
            livePartners++;
            redPartnerVal = Math.max(redPartnerVal, Core.cardPoints(u, rules));
          }
        }
        if (livePartners > 0) {
          syn += Math.min(livePartners, 3) * 0.45 + redPartnerVal * 0.08;
        }
      }
    }
    return syn;
  }

  // Exact tactical score for a single candidate action at a requested tier (1..6)
  function scoreAction(vis, action, seat, tier, unknownPool) {
    const r = vis.rules;
    const g = captureGain(action.card, action.targets, vis, seat, r);

    if (action.kind === 'flip') {
      // Flip choice: optimize immediate capture gain + table safety after removal
      let s = g.total;
      if (tier >= 4 && action.targets.length > 0) {
        const remTable = vis.table.filter(c => !action.targets.includes(c));
        const remRisk = remTable.reduce((acc, t) => acc + exposureRisk(t, unknownPool, vis, seat, r), 0);
        s -= remRisk * 0.35;
        // Also bonus if removing a card frees up synergy with own hand
        s += handSynergyAfter(vis.myHand, remTable, unknownPool, r) * 0.25;
      }
      return { score: s, gain: g, risk: 0, flipEv: 0 };
    }

    // Hand action
    if (tier === 1) {
      // Beginner: grabs anything barely, slight preference for red cards, ignores risks
      return { score: action.targets.length ? (4 + g.pts * 0.35) : 0, gain: g, risk: 0, flipEv: 0 };
    }
    if (tier === 2) {
      // Casual: pure greedy immediate card points (no bonus awareness, no discard risk)
      return { score: g.pts, gain: g, risk: 0, flipEv: 0 };
    }

    const nextTable = action.targets.length === 0
      ? [...vis.table, action.card]
      : vis.table.filter(c => !action.targets.includes(c));
    const handAfter = vis.myHand.filter(c => c !== action.card);

    if (tier === 3) {
      // Intermediate: immediate pts + bonuses + crude discard avoidance (doesn't compute exact Bayesian pool or flip EV)
      const crudeRisk = action.targets.length === 0 ? (Core.cardPoints(action.card, r) * 0.65) : 0;
      const keepRedPenalty = (action.targets.length === 0 && Core.isKeyCard(action.card, r)) ? 4 : 0;
      return { score: g.total - crudeRisk - keepRedPenalty, gain: g, risk: crudeRisk, flipEv: 0 };
    }

    // Tier 4+: Exact Bayesian pool, exact discard snatch risk, flip EV, hand synergy & table denial
    const poolAfter = unknownPool;
    const myDiscardRisk = action.targets.length === 0
      ? exposureRisk(action.card, poolAfter, vis, seat, r)
      : 0;
    const tableRiskDelta = nextTable.reduce((acc, t) => acc + exposureRisk(t, poolAfter, vis, seat, r), 0)
      - vis.table.reduce((acc, t) => acc + exposureRisk(t, poolAfter, vis, seat, r), 0);

    // Clear algorithmic separation: L4 uses lightweight flip EV, L5/L6 compute exact flip EV + CRN multi-world lookahead
    const flipWeight = tier >= 5 ? 0.92 : 0.35;
    const flipEv = exactFlipEV(nextTable, action.card, poolAfter, vis, seat, r);
    const syn = handSynergyAfter(handAfter, nextTable, poolAfter, r);

    let baitPenalty = 0;
    if (action.targets.length === 0 && tier >= 5) {
      for (const u of poolAfter) {
        if (Core.canMatchPair(action.card, u, r) && Core.cardPoints(u, r) >= 20) {
          baitPenalty += Core.cardPoints(u, r) * 0.25;
        }
      }
    }
    const total = g.total - myDiscardRisk * (tier >= 5 ? 0.85 : 0.55) - Math.max(0, tableRiskDelta) * 0.18 + flipEv * flipWeight + syn * (tier >= 5 ? 0.65 : 0.35) - baitPenalty;
    return { score: total, gain: g, risk: myDiscardRisk + baitPenalty, flipEv };
  }

  // Construct a determinized hidden-information world STRICTLY from visibleState + unknownPool
  function sampleDeterminization(vis, seat, pool, rng) {
    const shuffled = pool.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = shuffled[i];
      shuffled[i] = shuffled[j];
      shuffled[j] = tmp;
    }
    const n = vis.rules.playerCount;
    const hands = [];
    let cursor = 0;
    for (let s = 0; s < n; s++) {
      if (s === seat) {
        hands.push(vis.myHand.slice());
      } else {
        const cnt = vis.handCounts[s];
        hands.push(shuffled.slice(cursor, cursor + cnt));
        cursor += cnt;
      }
    }
    const stock = shuffled.slice(cursor, cursor + vis.stockCount);
    return Core.createGameState({
      rules: vis.rules,
      hands,
      table: vis.table.slice(),
      stock,
      captured: vis.captured.map(c => c.slice()),
      sweeps: vis.sweeps.slice(),
      lastCapturer: vis.lastCapturer,
      turn: vis.turn,
      starter: vis.turn,
      step: vis.step,
      pendingFlipCard: vis.pendingFlipCard,
      skipInitialSnap: true
    });
  }

  // Fast rollout policy (Tier 4 greedy-Bayesian) inside CRN determinization
  function rolloutValue(simState, rootSeat, maxPlies) {
    let st = simState;
    let plies = 0;
    while (st.phase === 'playing' && plies < maxPlies) {
      const s = st.turn;
      const acts = Core.getLegalActions(st, s);
      if (!acts.length) break;
      const vis = Core.makeVisibleState(st, s);
      const pool = Core.getUnknownPool(vis);
      let best = acts[0], bestSc = -Infinity;
      for (const a of acts) {
        const sc = scoreAction(vis, a, s, 4, pool).score;
        if (sc > bestSc) { bestSc = sc; best = a; }
      }
      const res = Core.applyAction(st, s, best.card, best.targets);
      if (!res.ok) break;
      st = res.state;
      plies++;
    }
    const r = st.rules;
    const mySc = st.roundScores[rootSeat];
    let bestOpp = -Infinity;
    let oppSum = 0;
    for (let s = 0; s < r.playerCount; s++) {
      if (s === rootSeat) continue;
      oppSum += st.roundScores[s];
      if (st.roundScores[s] > bestOpp) bestOpp = st.roundScores[s];
    }
    const avgOpp = oppSum / Math.max(1, r.playerCount - 1);
    // Combined margin vs average opponent + vs leader (crucial for both 2p and 4p!)
    return (mySc - avgOpp) * 0.6 + (mySc - bestOpp) * 0.4;
  }

  // Exact endgame minimax/expectimax when stock === 0 and total remaining cards <= 6
  function exactEndgameValue(st, rootSeat, depth) {
    if (st.phase === 'ended' || depth <= 0) {
      const r = st.rules;
      const mySc = st.roundScores[rootSeat];
      let bestOpp = -Infinity, oppSum = 0;
      for (let s = 0; s < r.playerCount; s++) {
        if (s === rootSeat) continue;
        oppSum += st.roundScores[s];
        if (st.roundScores[s] > bestOpp) bestOpp = st.roundScores[s];
      }
      return (mySc - oppSum / Math.max(1, r.playerCount - 1)) * 0.6 + (mySc - bestOpp) * 0.4;
    }
    const s = st.turn;
    const acts = Core.getLegalActions(st, s);
    if (!acts.length) return 0;
    const isMax = s === rootSeat;
    let best = isMax ? -Infinity : Infinity;
    for (const a of acts) {
      const res = Core.applyAction(st, s, a.card, a.targets);
      if (!res.ok) continue;
      const val = exactEndgameValue(res.state, rootSeat, depth - 1);
      if (isMax ? (val > best) : (val < best)) best = val;
    }
    return best;
  }

  function rankActionsWithEngine(vis, level, opts) {
    const o = opts || {};
    const seat = vis.turn;
    const lvl = clamp(Number(level) || 4, 1, 6);
    const rules = vis.rules;
    const acts = Core.getLegalActions({
      phase: vis.phase,
      turn: vis.turn,
      step: vis.step,
      pendingFlipCard: vis.pendingFlipCard,
      hands: Array.from({ length: rules.playerCount }, (_, i) => i === seat ? vis.myHand : []),
      table: vis.table,
      rules
    }, seat);

    if (!acts.length) return [];
    if (acts.length === 1) {
      const s0 = scoreAction(vis, acts[0], seat, 4, Core.getUnknownPool(vis));
      return [{ action: acts[0], score: s0.score, gain: s0.gain, risk: s0.risk, flipEv: s0.flipEv, evDelta: 0 }];
    }

    const pool = Core.getUnknownPool(vis);
    const scored = acts.map(action => {
      const s = scoreAction(vis, action, seat, lvl, pool);
      return { action, score: s.score, gain: s.gain, risk: s.risk, flipEv: s.flipEv };
    });

    // Controlled noise ONLY for L1 & L2 (never L3..L6!)
    if (lvl <= 2) {
      const rng = seededRng(o.seed != null ? o.seed : Math.floor(Math.random() * 1e9));
      const noiseScale = lvl === 1 ? 18 : 3.5;
      for (const item of scored) item.score += (rng() - 0.5) * noiseScale;
      scored.sort((a, b) => b.score - a.score);
      return scored;
    }

    scored.sort((a, b) => b.score - a.score);

    // L3 & L4: pure deterministic fast heuristic / Bayesian exact 1-step flip EV
    if (lvl <= 4) return scored;

    // L5 & L6: CRN (Common Random Numbers) multi-world lookahead + Exact Endgame Search!
    const tStart = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const budgetMs = o.budgetMs || (lvl === 6 ? 260 : 120);
    const worldCount = o.rollouts || (lvl === 6 ? 16 : 8);
    const topK = Math.min(scored.length, lvl === 6 ? 7 : 5);
    const candidates = scored.slice(0, topK);

    // Check if stock is empty & total opponent + own cards tiny -> Exact Endgame Search!
    const totalHandCards = vis.handCounts.reduce((a, b) => a + b, 0);
    const useExactEndgame = vis.stockCount === 0 && totalHandCards <= 6 && pool.length === totalHandCards - vis.myHand.length;

    // Deterministic seed derived strictly from public state so L5/L6 have ZERO jitter!
    let detSeed = 2166136261;
    const hashNums = [rules.playerCount, seat, vis.stockCount, vis.table.length, ...vis.table, ...vis.myHand, ...pool];
    for (const x of hashNums) detSeed = Math.imul(detSeed ^ (x + 17), 16777619) >>> 0;
    const crnRng = seededRng(detSeed);

    const worlds = [];
    if (useExactEndgame && pool.length <= 2) {
      // Enumerate exact unique world(s)!
      worlds.push(sampleDeterminization(vis, seat, pool, crnRng));
      if (pool.length === 2) worlds.push(sampleDeterminization(vis, seat, [pool[1], pool[0]], crnRng));
    } else {
      for (let w = 0; w < worldCount; w++) {
        worlds.push(sampleDeterminization(vis, seat, pool, crnRng));
      }
    }

    const maxPlies = lvl === 6 ? 12 : 6;
    for (const cand of candidates) {
      let sum = 0;
      let done = 0;
      for (let w = 0; w < worlds.length; w++) {
        const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        if (w > 0 && now - tStart > budgetMs) break;
        const sim0 = worlds[w];
        const res = Core.applyAction(sim0, seat, cand.action.card, cand.action.targets);
        if (!res.ok) continue;
        if (useExactEndgame && worlds.length <= 2) {
          sum += exactEndgameValue(res.state, seat, 8);
        } else {
          sum += rolloutValue(res.state, seat, maxPlies);
        }
        done++;
      }
      const crnVal = done > 0 ? (sum / done) : cand.score;
      // Blend CRN lookahead score with exact Bayesian heuristic for stability
      cand.score = lvl === 6 ? (crnVal * 0.72 + cand.score * 0.28) : (crnVal * 0.55 + cand.score * 0.45);
      cand.crnUsed = done;
    }

    candidates.sort((a, b) => b.score - a.score);
    const tail = scored.slice(topK).map(x => Object.assign({}, x, { score: Math.min(x.score, candidates[candidates.length - 1].score - 0.1) }));
    return [...candidates, ...tail];
  }

  function chooseAction(vis, level, opts) {
    const ranked = rankActionsWithEngine(vis, level, opts);
    if (!ranked.length) return { kind: 'hand', card: -1, targets: [], score: 0 };
    const top = ranked[0];
    return Object.assign({}, top.action, { score: top.score, gain: top.gain });
  }

  // Real-time Position Evaluation ("◎ 評估") calibrated to opponentLevel
  function evaluatePosition(vis, opts) {
    const o = opts || {};
    const seat = vis.viewerSeat != null ? vis.viewerSeat : vis.turn;
    const oppLevel = clamp(Number(o.opponentLevel) || 3, 1, 6);
    const pool = Core.getUnknownPool(vis);
    const ranked = rankActionsWithEngine(vis, 6, { rollouts: o.rollouts || 8, budgetMs: o.budgetMs || 160 });

    if (!ranked.length) {
      return {
        winRate: 0.5,
        opponentLevel: oppLevel,
        bestAction: null,
        topMoves: [],
        warnings: [],
        remainingRedPts: 0,
        remainingKeyCards: []
      };
    }

    const r = vis.rules;
    const mySc = vis.roundScores[seat] || 0;
    const maxOppSc = Math.max(...vis.roundScores.filter((_, i) => i !== seat), 0);
    const scoreDiff = mySc - maxOppSc;
    const remainingRedPts = pool.reduce((a, c) => a + Core.cardPoints(c, r), 0);
    const best = ranked[0];

    // Calibrate expected win rate against opponentLevel strength factor
    const oppSkillEdge = (oppLevel - 3) * 0.28; // higher opponent lowers projected win prob
    const evProj = scoreDiff + best.gain.total * 0.45 + (best.flipEv || 0) * 0.35;
    const scale = Math.max(24, remainingRedPts * 0.55 + 18);
    const rawLogit = (evProj / scale) * 2.1 - oppSkillEdge;
    const winRate = clamp(1 / (1 + Math.exp(-rawLogit)), 0.04, 0.96);

    const warnings = [];
    if (best.action.targets.length === 0 && Core.isKeyCard(best.action.card, r) && best.risk > 2) {
      warnings.push({ type: 'riskDiscard', card: best.action.card, pts: Core.cardPoints(best.action.card, r), risk: Math.round(best.risk) });
    }
    if (vis.table.some(c => c === Core.SPADE_A) && r.spadeA > 0) {
      warnings.push({ type: 'spadeALive', card: Core.SPADE_A, pts: r.spadeA });
    }

    const remainingKeyCards = pool.filter(c => Core.isKeyCard(c, r));
    const topMoves = ranked.slice(0, 5).map(item => {
      const reason = item.gain.triggersDouble5 ? 'doubleRed5'
        : item.gain.blocksAllRed ? 'blockAllRed'
          : item.gain.swept ? 'sweep'
            : item.action.targets.length > 1 ? 'multiCapture'
              : item.action.targets.length === 1 ? (item.gain.total >= 20 ? 'bigCapture' : 'capture')
                : (item.risk < 1 ? 'safeDiscard' : 'riskDiscard');
      return {
        kind: item.action.kind,
        card: item.action.card,
        targets: item.action.targets.slice(),
        expectedPts: Number(item.score.toFixed(1)),
        immediatePts: item.gain.total,
        risk: Number((item.risk || 0).toFixed(1)),
        flipEv: Number((item.flipEv || 0).toFixed(1)),
        reason
      };
    });

    return {
      winRate,
      opponentLevel: oppLevel,
      bestAction: topMoves[0],
      topMoves,
      warnings,
      remainingRedPts,
      remainingKeyCards,
      unseenCount: pool.length
    };
  }

  const api = {
    captureGain,
    exposureRisk,
    exactFlipEV,
    rankActionsWithEngine,
    chooseAction,
    evaluatePosition
  };

  root.PickRedAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
