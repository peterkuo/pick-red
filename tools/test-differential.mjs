// Gate 1: Independent Reference Model Differential Verification
// Re-implements Pick Red matching, capture, sweep, double-red-5, all-red, and net scoring
// completely independently from pickred-core.js, then compares thousands of games across variants.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../pickred-core.js');

// ---- Independent Reference Model (zero code shared with pickred-core.js) ----
function refSuit(id) { return Math.floor(id / 13); } // 0=C,1=D,2=H,3=S
function refFace(id) { return id % 13; }           // 0=A,1=2..8=9,9=10,10=J,11=Q,12=K
function refIsRed(id) { return refSuit(id) === 1 || refSuit(id) === 2; }

function refPoints(id, r) {
  if (id === 39) return r.spadeA;
  if (!refIsRed(id)) return 0;
  const f = refFace(id);
  if (f === 0) return r.redAce;
  if (f >= 1 && f <= 8) return f + 1;
  return 10;
}

function refCanMatch(a, b, r) {
  if (a === b) return false;
  const fa = refFace(a), fb = refFace(b);
  if (fa <= 8 && fb <= 8) return (fa + 1) + (fb + 1) === 10;
  if (fa >= 9 && fb >= 9) {
    if (r.tenJqkMatch === 'anyCourt' && fa >= 10 && fb >= 10) return true;
    return fa === fb;
  }
  return false;
}

function refThreshold(r) {
  if (r.thresholdMode === '70_50_40') return [0, 0, 70, 50, 40][r.playerCount];
  if (r.thresholdMode === '60_40_30') return [0, 0, 60, 40, 30][r.playerCount];
  if (r.thresholdMode === '100_70_50') return [0, 0, 100, 70, 50][r.playerCount];
  let sum = 0;
  for (let i = 0; i < 52; i++) sum += refPoints(i, r);
  return Math.round(sum / r.playerCount);
}

function refScores(captured, sweeps, r) {
  const n = captured.length;
  const th = refThreshold(r);
  const totals = [];
  const nets = [];
  for (let s = 0; s < n; s++) {
    let pts = 0, reds = 0, d5 = false, h5 = false;
    for (const c of captured[s]) {
      pts += refPoints(c, r);
      if (refIsRed(c)) reds++;
      if (c === 17) d5 = true;
      if (c === 30) h5 = true;
    }
    if (r.doubleRed5 && d5 && h5) pts += 30;
    if (r.sweepBonus) pts += sweeps[s] * 10;
    if (r.allRedBonus && reds === 26) pts += 50;
    totals.push(pts);
    nets.push(pts - th);
  }
  return { th, totals, nets };
}

// 1. Exhaustive pair-matching check across ALL 52x52 card pairs for both tenJqkMatch modes
let pairChecks = 0;
for (const tenJqkMatch of ['same', 'anyCourt']) {
  const r = Core.normalizeRules({ tenJqkMatch });
  for (let a = 0; a < 52; a++) {
    for (let b = 0; b < 52; b++) {
      assert.equal(Core.canMatchPair(a, b, r), refCanMatch(a, b, r), `Pair mismatch ${a},${b} (${tenJqkMatch})`);
      pairChecks++;
    }
  }
}

// 2. Rules encode/decode round-trip across diverse combinations
const configs = [
  Core.RULE_PRESETS.taiwan,
  Core.RULE_PRESETS.pureRed,
  Core.RULE_PRESETS.bonusHeavy,
  Core.RULE_PRESETS.casual,
  { playerCount: 3, thresholdMode: '70_50_40', spadeA: 20, redAce: 10, doubleRed5: true, sweepBonus: false, allRedBonus: true, fourSameRule: 'sweepAll', tenJqkMatch: 'anyCourt', endLeftover: 'discard' },
  { playerCount: 2, thresholdMode: '100_70_50', spadeA: 10, redAce: 20, doubleRed5: false, sweepBonus: true, allRedBonus: false, fourSameRule: 'allow', tenJqkMatch: 'same', endLeftover: 'lastCapturer' }
];
for (const cfg of configs) {
  const norm = Core.normalizeRules(cfg);
  const enc = Core.encodeRules(norm);
  const dec = Core.decodeRules(enc);
  assert.deepEqual(dec, norm, 'Rule encode/decode mismatch: ' + enc);
  assert.equal(Core.thresholdForRules(norm), refThreshold(norm));
}

// 3. Verify card points total across all spadeA / redAce settings
for (const spadeA of [0, 10, 20, 30]) {
  for (const redAce of [10, 20]) {
    const r = Core.normalizeRules({ spadeA, redAce });
    const expected = 2 * redAce + 2 * (2 + 3 + 4 + 5 + 6 + 7 + 8 + 9) + 8 * 10 + spadeA;
    assert.equal(Core.baseDeckTotal(r), expected);
    for (let c = 0; c < 52; c++) assert.equal(Core.cardPoints(c, r), refPoints(c, r));
  }
}

// 4. Full-game differential simulation (1200 random games across all 6 rule variants)
const rng = Core.seededRandom(20261225);
let totalGames = 0;
let totalActions = 0;
let totalSweeps = 0;

for (const cfg of configs) {
  const rules = Core.normalizeRules(cfg);
  for (let g = 0; g < 200; g++) {
    let st = Core.createGameState({ rules, rng });
    // Mirror state in reference model
    const n = rules.playerCount;
    const refCap = st.captured.map(c => c.slice());
    const refSwp = new Array(n).fill(0);
    let refTbl = st.table.slice();
    let refLastCap = null;

    let steps = 0;
    while (st.phase === 'playing' && steps < 200) {
      const seat = st.turn;
      const acts = Core.getLegalActions(st, seat);
      assert.ok(acts.length > 0, 'Must always have >=1 legal action');
      const pick = acts[Math.floor(rng() * acts.length)];
      const prevHistLen = st.history.length;
      const res = Core.applyAction(st, seat, pick.card, pick.targets);
      assert.equal(res.ok, true, 'Legal action must succeed: ' + res.error);
      st = res.state;
      totalActions++;

      // Replay new history entries against reference model
      for (let h = prevHistLen; h < st.history.length; h++) {
        const ev = st.history[h];
        if (ev.action === 'leftover') {
          for (const tid of ev.targets) {
            const idx = refTbl.indexOf(tid);
            assert.ok(idx !== -1);
            refTbl.splice(idx, 1);
            refCap[ev.seat].push(tid);
          }
          continue;
        }
        if (ev.targets.length === 0) {
          refTbl.push(ev.card);
        } else {
          for (const tid of ev.targets) {
            assert.equal(refCanMatch(ev.card, tid, rules), true, 'Invalid capture pair in history');
            const idx = refTbl.indexOf(tid);
            assert.ok(idx !== -1, 'Target missing from reference table');
            refTbl.splice(idx, 1);
          }
          refCap[ev.seat].push(ev.card, ...ev.targets);
          refLastCap = ev.seat;
          if (refTbl.length === 0) { refSwp[ev.seat]++; totalSweeps++; }
        }
      }
      steps++;
    }

    assert.equal(st.phase, 'ended', 'Game must terminate cleanly');
    if (rules.endLeftover === 'lastCapturer' && st.lastCapturer !== null) {
      assert.equal(st.table.length, 0, 'Leftover table cards must be claimed when endLeftover=lastCapturer');
    }
    const expected = refScores(refCap, refSwp, rules);
    assert.deepEqual(st.roundScores, expected.totals, 'Round score mismatch vs reference');
    assert.deepEqual(st.netScores, expected.nets, 'Net score mismatch vs reference');
    assert.equal(st.lastCapturer, refLastCap);
    totalGames++;
  }
}

// 5. Explicit deterministic bonus edge verification (All-Red 26, Double Red 5, Sweep, Spade A)
{
  const allReds = [];
  for (let id = 0; id < 52; id++) if (refIsRed(id)) allReds.push(id);
  const allBlacks = [];
  for (let id = 0; id < 52; id++) if (!refIsRed(id)) allBlacks.push(id);
  assert.equal(allReds.length, 26);
  const rOn = Core.normalizeRules({ playerCount: 2, spadeA: 30, redAce: 20, doubleRed5: true, sweepBonus: true, allRedBonus: true });
  const bOn = Core.computeSeatBreakdown([allReds, allBlacks], [2, 0], rOn);
  const expOn = refScores([allReds, allBlacks], [2, 0], rOn);
  assert.deepEqual(bOn.roundScores, expOn.totals, 'All-Red + DoubleRed5 + Sweep bonus mismatch');
  assert.ok(bOn.bonuses[0].includes('allRed') && bOn.bonuses[0].includes('doubleRed5'));
  assert.equal(bOn.roundScores[0], 208 + 30 + 20 + 50, 'All-Red winner must total 308');
  assert.equal(bOn.roundScores[1], 30, 'Opponent with ♠A only must total 30');
}

console.log(`PASS differential: pairs=${pairChecks}, configs=${configs.length}, games=${totalGames}, actions=${totalActions}, sweeps=${totalSweeps}`);
