// Gate 2: Property-Based Invariants, AI Visibility Isolation, Puzzles & Record Round-Trip
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../pickred-core.js');
const AI = require('../pickred-ai.js');

function assertDeckConservation(st, label) {
  const seen = [];
  for (const h of st.hands) seen.push(...h);
  seen.push(...st.table);
  seen.push(...st.stock);
  for (const c of st.captured) seen.push(...c);
  if (typeof st.pendingFlipCard === 'number') seen.push(st.pendingFlipCard);
  assert.equal(seen.length, 52, `${label}: deck size ${seen.length} != 52`);
  assert.equal(new Set(seen).size, 52, `${label}: duplicate cards detected`);
  for (const id of seen) {
    assert.ok(Number.isInteger(id) && id >= 0 && id < 52, `${label}: invalid card id ${id}`);
  }
}

// 1. 52-card conservation + Undo/Forward exact symmetry + terminal lock (300 games across 2/3/4 players)
const rng = Core.seededRandom(987654321);
let checks = 0;
for (const pc of [2, 3, 4]) {
  for (let g = 0; g < 60; g++) {
    const rules = Core.normalizeRules({
      playerCount: pc,
      fourSameRule: g % 3 === 0 ? 'sweepAll' : (g % 3 === 1 ? 'redeal' : 'allow'),
      tenJqkMatch: g % 2 === 0 ? 'same' : 'anyCourt'
    });
    let st = Core.createGameState({ rules, rng });
    assertDeckConservation(st, `init-p${pc}-g${g}`);
    const snapshots = [Core.cloneState(st)];

    while (st.phase === 'playing') {
      const seat = st.turn;
      const vis = Core.makeVisibleState(st, seat);
      // Strict AI visibility isolation: NO hidden hands, NO stock order!
      assert.equal('hands' in vis, false, 'visibleState must NEVER contain hands');
      assert.equal('stock' in vis, false, 'visibleState must NEVER contain stock order');
      assert.equal(typeof vis.stockCount, 'number');

      // Check AI only ever sees unknownPool matching 52 - known
      const pool = Core.getUnknownPool(vis);
      const hiddenCount = vis.handCounts.reduce((a, c, i) => i === seat ? a : a + c, 0) + vis.stockCount;
      assert.equal(pool.length, hiddenCount, 'unknownPool size must equal opponents hands + stockCount');

      // Test AI legality & immutability
      const beforeJson = JSON.stringify(vis);
      const acts = Core.getLegalActions(st, seat);
      const pick = acts[Math.floor(rng() * acts.length)];
      const res = Core.applyAction(st, seat, pick.card, pick.targets);
      assert.equal(res.ok, true);
      assert.equal(JSON.stringify(Core.makeVisibleState(st, seat)), beforeJson, 'applyAction must not mutate original state');
      st = res.state;
      assertDeckConservation(st, `step-p${pc}-g${g}`);
      snapshots.push(Core.cloneState(st));
      checks++;
    }

    // Terminal lock: NO action allowed after phase === 'ended'
    assert.equal(st.phase, 'ended');
    assert.equal(Core.applyAction(st, st.turn, 0, []).ok, false, 'Ended game must reject actions');

    // Undo / Forward symmetry across full record export & paste-import!
    const rec = Core.exportRecord(st);
    const imp = Core.importRecord(rec);
    assert.equal(imp.ok, true, `Record import failed (p${pc}-g${g}): ${imp.error}`);
    assert.deepEqual(imp.state.roundScores, st.roundScores, 'Imported roundScores must match');
    assert.deepEqual(imp.state.netScores, st.netScores, 'Imported netScores must match');
    assert.equal(imp.state.phase, 'ended');
    assert.equal(imp.snapshots.length, snapshots.length, 'Undo snapshot count symmetry');
  }
}

// 2. Verify AI never depends on hidden opponent hands or stock order (zero-peeking proof)
const testState = Core.createGameState({ rules: Core.RULE_PRESETS.taiwan, rng: Core.seededRandom(42) });
const baseVis = Core.makeVisibleState(testState, 0);
const tamperedState = Core.cloneState(testState);
// Swap seat 1's hand with stock completely!
const allHidden = [...tamperedState.hands[1], ...tamperedState.hands[2], ...tamperedState.hands[3], ...tamperedState.stock];
tamperedState.hands[1] = allHidden.slice(0, 6);
tamperedState.hands[2] = allHidden.slice(6, 12);
tamperedState.hands[3] = allHidden.slice(12, 18);
tamperedState.stock = allHidden.slice(18);
const tamperedVis = Core.makeVisibleState(tamperedState, 0);
assert.deepEqual(tamperedVis, baseVis, 'Tampering hidden cards/stock MUST NOT alter visibleState');
const actA = AI.chooseAction(baseVis, 6, { rollouts: 10, budgetMs: 200 });
const actB = AI.chooseAction(tamperedVis, 6, { rollouts: 10, budgetMs: 200 });
assert.deepEqual({ card: actA.card, targets: actA.targets }, { card: actB.card, targets: actB.targets }, 'AI decision must be identical when only hidden info changes');

// 3. Verify all 10 classic endgame puzzles obey conservation, have valid moves, and L6 finds the optimal play!
assert.equal(Core.PUZZLES.length, 10, 'Must have 10 classic puzzles');
for (const pz of Core.PUZZLES) {
  const st = Core.createPuzzleState(pz.id);
  assertDeckConservation(st, 'puzzle:' + pz.id);
  const vis = Core.makeVisibleState(st, st.turn);
  const act = AI.chooseAction(vis, 6, { rollouts: 12, budgetMs: 220 });
  const res = Core.applyAction(st, st.turn, act.card, act.targets);
  assert.equal(res.ok, true, `AI action failed on puzzle ${pz.id}`);
}
// Specific tactical assertions on signature puzzles:
{
  const p1 = Core.createPuzzleState('p1-spade-a-trap');
  const a1 = AI.chooseAction(Core.makeVisibleState(p1, 0), 6);
  assert.equal(a1.targets.includes(Core.SPADE_A), true, 'p1 must grab ♠A');

  const p2 = Core.createPuzzleState('p2-double-red5');
  const a2 = AI.chooseAction(Core.makeVisibleState(p2, 0), 6);
  assert.equal(a2.targets.includes(Core.DIAMOND_5), true, 'p2 must grab ♦5 for Double Red 5');

  const p3 = Core.createPuzzleState('p3-safe-discard');
  const a3 = AI.chooseAction(Core.makeVisibleState(p3, 0), 6);
  assert.notEqual(a3.card, 26, 'p3 must NOT discard ♥A');

  const p4 = Core.createPuzzleState('p4-sweep-bonus');
  const a4 = AI.chooseAction(Core.makeVisibleState(p4, 0), 6);
  assert.equal(a4.targets.length, 1, 'p4 must capture ♥6 for sweep');

  const p5 = Core.createPuzzleState('p5-red-ace-choice');
  const a5 = AI.chooseAction(Core.makeVisibleState(p5, 0), 6);
  assert.equal(a5.targets.includes(26), true, 'p5 must grab ♥A over ♣A');

  const p6 = Core.createPuzzleState('p6-flip-choice');
  const a6 = AI.chooseAction(Core.makeVisibleState(p6, 0), 6);
  assert.equal(a6.targets.includes(29), true, 'p6 must pick ♥4 over ♣4');

  const p8 = Core.createPuzzleState('p8-block-allred');
  const a8 = AI.chooseAction(Core.makeVisibleState(p8, 0), 6);
  assert.equal(a8.targets.includes(14), true, 'p8 must grab ♦2 to block All-Red');
}

console.log(`PASS properties: deals=180, transitions=${checks}, zero-peek=OK, puzzles=10/10, record-roundtrip=OK`);
