/**
 * Pick Red (撿紅點) — 1,000-game headless state-machine & invariant stress test
 * Runs against real pickred-core.js + pickred-ai.js + sanitizeStateForPlayer
 * via shared-invariants.mjs (KNOWN_BUGS #1–#14).
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const Core = require('../pickred-core.js');

const RULE_ROTATION = [
  Core.RULE_PRESETS.taiwan,
  Core.RULE_PRESETS.pureRed,
  Core.RULE_PRESETS.bonusHeavy,
  Core.RULE_PRESETS.casual,
  {
    playerCount: 3,
    thresholdMode: '70_50_40',
    spadeA: 20,
    redAce: 10,
    doubleRed5: true,
    sweepBonus: false,
    allRedBonus: true,
    fourSameRule: 'sweepAll',
    tenJqkMatch: 'anyCourt',
    endLeftover: 'discard'
  },
  {
    playerCount: 2,
    thresholdMode: '100_70_50',
    spadeA: 10,
    redAce: 20,
    doubleRed5: false,
    sweepBonus: true,
    allRedBonus: false,
    fourSameRule: 'allow',
    tenJqkMatch: 'same',
    endLeftover: 'lastCapturer'
  }
];

function assertCardConservation(state) {
  const seen = [];
  for (const h of state.hands) seen.push(...h);
  seen.push(...state.table);
  seen.push(...state.stock);
  for (const c of state.captured) seen.push(...c);
  if (typeof state.pendingFlipCard === 'number') seen.push(state.pendingFlipCard);
  assert.equal(seen.length, 52, `Expected 52 cards, got ${seen.length}`);
  assert.equal(new Set(seen).size, 52, 'Duplicate card detected');
  for (const id of seen) {
    assert.ok(Number.isInteger(id) && id >= 0 && id < 52, `Invalid card id: ${id}`);
  }
  return seen.length;
}

const adapter = {
  createGame(seed) {
    const rules = RULE_ROTATION[seed % RULE_ROTATION.length];
    const rng = Core.seededRandom(seed * 7919 + 17);
    const n = rules.playerCount;
    const seatTypes = Array.from({ length: n }, (_, s) => (s === 0 ? 'human' : (s % 2 === 1 ? 'ai' : 'human')));
    return Core.createGameState({ rules, rng, seatTypes, starter: seed % n, turn: seed % n });
  },

  isGameOver(state) {
    return state.phase === 'ended';
  },

  getCurrentActor(state) {
    return state.turn;
  },

  getTotalResources(state) {
    // 52-card strict integer conservation check
    let count = state.table.length + state.stock.length + (typeof state.pendingFlipCard === 'number' ? 1 : 0);
    for (const h of state.hands) count += h.length;
    for (const c of state.captured) count += c.length;
    return count;
  },

  generateRandomAction(state, actorId, rngSeed) {
    const acts = Core.getLegalActions(state, actorId);
    assert.ok(acts.length > 0, `[#1 狀態機死鎖] 座位 ${actorId} 無合法動作但遊戲未結束 (step=${state.step})`);
    const rng = Core.seededRandom(rngSeed);
    const pick = acts[Math.floor(rng() * acts.length)];
    return { seat: actorId, card: pick.card, targets: pick.targets };
  },

  applyAction(state, action) {
    const opts = {};
    if (typeof action.reqId === 'string') opts.reqId = action.reqId;
    if (typeof action.seq === 'number') opts.seq = action.seq;
    if (typeof action.controllerEpoch === 'number') opts.controllerEpoch = action.controllerEpoch;
    const res = Core.applyAction(state, action.seat, action.card, action.targets, opts);
    assert.equal(res.ok, true, `applyAction failed unexpectedly: ${res.error}`);
    return res.state;
  },

  simulateReconnectTakeover(state, actorId) {
    // Simulate human disconnect -> AI takeover -> reconnect incrementing controllerEpoch
    const next = Core.cloneState(state);
    const prevEpoch = next.controllerEpoch || 0;
    next.seatTypes[actorId] = next.seatTypes[actorId] === 'human' ? 'ai' : 'human';
    next.controllerEpoch = prevEpoch + 1;

    // Verify stale AI action from previous epoch is safely discarded
    const acts = Core.getLegalActions(next, actorId);
    if (acts.length > 0) {
      const stale = Core.applyAction(next, actorId, acts[0].card, acts[0].targets, {
        controllerEpoch: prevEpoch,
        reqId: `stale_epoch_${prevEpoch}_${next.seq}`
      });
      assert.equal(stale.ok, true);
      assert.equal(stale.ignored, 'stale_epoch', '[#3 真人/AI 切換] 舊 controllerEpoch 動作未被丟棄');
      assert.equal(JSON.stringify(stale.state), JSON.stringify(next));
    }
    return next;
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, actorId) {
    const payload = Core.sanitizeStateForPlayer(state, actorId);
    // Strict side-channel & opponent hand isolation checks (#8, #11, #13, #14)
    assert.equal(Array.isArray(payload.stock) && payload.stock.length === 0, true, 'sanitized stock must be empty array');
    assert.equal(payload.stockCount, state.stock.length, 'sanitized stockCount must match true stock length');
    assert.equal('initialSnapshot' in payload, false, 'sanitized payload must drop initialSnapshot');
    assert.equal('processedReqIds' in payload, false, 'sanitized payload must drop processedReqIds');
    assert.equal('undoStack' in payload, false, 'sanitized payload must drop undoStack');
    assert.equal('redoStack' in payload, false, 'sanitized payload must drop redoStack');
    assert.equal('seed' in payload, false, 'sanitized payload must drop seed');

    if (state.phase !== 'ended') {
      for (let s = 0; s < payload.hands.length; s++) {
        if (s !== actorId) {
          assert.equal(
            payload.hands[s].every((c) => c === -1),
            true,
            `[#8 資訊隔離洩漏] 座位 ${actorId} 看到座位 ${s} 的手牌`
          );
        }
      }
      // Also check spectator view (viewerSeat = -1)
      const spec = Core.sanitizeStateForPlayer(state, -1);
      for (let s = 0; s < spec.hands.length; s++) {
        assert.equal(spec.hands[s].every((c) => c === -1), true, 'Spectator leaked hidden hand');
      }
    }

    // Verify makeVisibleState honors stockCount even when stock array is emptied (#14)
    const visFromSanitized = Core.makeVisibleState(payload, actorId);
    assert.equal(visFromSanitized.stockCount, state.stock.length, '[#14] makeVisibleState must preserve stockCount');
    return payload;
  },

  deriveUIState(state, actorId) {
    // Pure read-only derivation matching app.js render state
    const vis = Core.makeVisibleState(state, actorId);
    const legal = Core.getLegalActions(state, actorId);
    const stockCount = typeof state.stockCount === 'number' ? state.stockCount : state.stock.length;
    return {
      phase: state.phase,
      turn: state.turn,
      stockCount,
      legalCount: legal.length,
      myHandLen: vis.myHand.length
    };
  },

  checkCustomInvariants(state) {
    assertCardConservation(state);
    assert.ok(Array.isArray(state.processedReqIds) && state.processedReqIds.length <= 64, 'processedReqIds window overflow');
    const th = Core.thresholdForRules(state.rules);
    const n = state.rules.playerCount;
    for (let s = 0; s < n; s++) {
      assert.equal(Number.isInteger(state.baseScores[s]), true);
      assert.equal(Number.isInteger(state.bonusScores[s]), true);
      assert.equal(state.roundScores[s], state.baseScores[s] + state.bonusScores[s], 'roundScores != base + bonus');
      assert.equal(state.netScores[s], state.roundScores[s] - th, 'netScores != roundScores - threshold');
    }
    if (state.phase === 'ended') {
      assert.equal(state.step, 'hand', 'Ended game must not remain in flip_choose');
      assert.equal(state.pendingFlipCard, null, 'Ended game must clear pendingFlipCard');
      assert.equal(state.hands.every((h) => h.length === 0), true, 'Ended game must have empty hands');
      if (state.rules.endLeftover === 'lastCapturer' && state.lastCapturer !== null) {
        assert.equal(state.table.length, 0, 'Leftover table cards must be swept to lastCapturer');
      }
      assert.ok(state.winners.length >= 1, 'Ended game must have >= 1 winner');
    }
  },

  cleanup() {
    if (typeof globalThis.gc === 'function') globalThis.gc();
  }
};

// Focused P2P placeholder-stock + forcedFlipCard non-mutation guard
{
  const base = Core.createGameState({ rules: Core.RULE_PRESETS.taiwan, rng: Core.seededRandom(12345) });
  const realStock = base.stock.slice();
  const hostState = Core.cloneState(base);
  hostState.stock = realStock.map((_, i) => -(i + 1)); // sealed Mental Poker placeholders
  const beforeLen = hostState.stock.length;
  const acts = Core.getLegalActions(hostState, hostState.turn);
  const badRes = Core.applyAction(hostState, (hostState.turn + 1) % 4, acts[0].card, acts[0].targets);
  assert.equal(badRes.ok, false);
  assert.equal(hostState.stock.length, beforeLen, 'Failed action must not mutate sealed stock');

  const okRes = Core.applyAction(hostState, hostState.turn, acts[0].card, acts[0].targets, {
    forcedFlipCard: realStock[0],
    reqId: 'p2p_flip_1'
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.state.stock.length, beforeLen - 1, 'forcedFlipCard must consume 1 sealed slot');
  assert.equal(hostState.stock.length, beforeLen, 'Original hostState.stock must remain unmutated');
}

// Execute 1,000-game stress test
runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 120,
  baseSeed: 20261226,
  allowedStates: ['playing', 'ended'],
  allowNegativeChips: true,
  maxHeapGrowthMB: 40,
  secretKeys: ['holeCards', 'hand', 'seed', 'deck', 'wall', 'stock', 'uraInd', 'rinshan', 'swapSelected', 'initialSnapshot', 'processedReqIds', 'undoStack', 'redoStack'],
  label: 'pick-red'
});
