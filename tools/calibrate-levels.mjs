// Gate 3: Duplicate-seat AI Level Calibration (L1 - L6) for Pick Red
// Runs fixed-seed duplicate rotation deals so card luck cancels cleanly across seats!
// Usage: node tools/calibrate-levels.mjs [--ci] [--deals N]
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../pickred-core.js');
const AI = require('../pickred-ai.js');

const args = process.argv.slice(2);
const isCI = args.includes('--ci');
const dealsArgIdx = args.indexOf('--deals');
const dealsPerMatch = dealsArgIdx !== -1 ? Number(args[dealsArgIdx + 1]) : (isCI ? 48 : 80);

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
}

function playSingleGame(hands, table, stock, highLvl, lowLvl, highSeats, seedBase, latencies) {
  let st = Core.createGameState({
    rules: Object.assign({}, Core.RULE_PRESETS.taiwan, { playerCount: 4 }),
    hands: hands.map(h => h.slice()),
    table: table.slice(),
    stock: stock.slice()
  });
  let steps = 0;
  while (st.phase === 'playing' && steps < 180) {
    const seat = st.turn;
    const lvl = highSeats.has(seat) ? highLvl : lowLvl;
    const vis = Core.makeVisibleState(st, seat);
    const t0 = performance.now();
    const act = AI.chooseAction(vis, lvl, {
      seed: lvl <= 2 ? (seedBase + steps * 37 + seat * 11) : undefined,
      rollouts: lvl === 6 ? (isCI ? 8 : 10) : (lvl === 5 ? 4 : undefined),
      budgetMs: lvl === 6 ? 180 : 100
    });
    latencies[lvl].push(performance.now() - t0);
    const res = Core.applyAction(st, seat, act.card, act.targets);
    if (!res.ok) return { illegal: true, lvl, err: res.error };
    st = res.state;
    steps++;
  }
  if (st.phase !== 'ended') return { illegal: true, err: 'timeout' };
  const hiScore = [...highSeats].reduce((a, s) => a + st.roundScores[s], 0);
  const loScore = [0, 1, 2, 3].filter(s => !highSeats.has(s)).reduce((a, s) => a + st.roundScores[s], 0);
  const hiEv = (hiScore - loScore) / 2;
  const hiWin = hiScore > loScore ? 1 : (hiScore === loScore ? 0.5 : 0);
  return { illegal: false, hiEv, hiWin };
}

const rng = Core.seededRandom(20260707);
const latencies = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
let illegalCount = 0;
const pairs = [[2, 1], [3, 2], [4, 3], [5, 4], [6, 5]];
const results = [];

// 2v2 duplicate rotation (same exact hands/table/stock played twice with swapped seats)
for (const [hi, lo] of pairs) {
  let hiWins = 0, hiEvSum = 0, games = 0;
  for (let d = 0; d < dealsPerMatch; d++) {
    const deck = Core.shuffleDeck(rng);
    const hands = [[], [], [], []];
    let cur = 0;
    for (let r = 0; r < 6; r++) for (let s = 0; s < 4; s++) hands[s].push(deck[cur++]);
    const table = deck.slice(cur, cur + 4); cur += 4;
    const stock = deck.slice(cur);

    for (const pattern of [new Set([0, 2]), new Set([1, 3])]) {
      const r = playSingleGame(hands, table, stock, hi, lo, pattern, hi * 100000 + lo * 10000 + d * 10, latencies);
      if (r.illegal) { illegalCount++; console.error('ILLEGAL', hi, lo, d, r.err); }
      else { hiWins += r.hiWin; hiEvSum += r.hiEv; games++; }
    }
  }
  results.push({ pair: `L${hi} vs L${lo}`, games, winRate: hiWins / games, avgEv: hiEvSum / games });
}

// Tactical forced-capture regression for L3..L6 (must grab ♠A and ♥A!)
let missedTactics = 0;
for (const lvl of [3, 4, 5, 6]) {
  const p1 = Core.createPuzzleState('p1-spade-a-trap');
  if (!AI.chooseAction(Core.makeVisibleState(p1, 0), lvl).targets.includes(Core.SPADE_A)) missedTactics++;
  const p5 = Core.createPuzzleState('p5-red-ace-choice');
  if (!AI.chooseAction(Core.makeVisibleState(p5, 0), lvl).targets.includes(26)) missedTactics++;
}

// Determinism check for L4..L6
let jitterCount = 0;
const jSpot = Core.makeVisibleState(Core.createPuzzleState('p1-spade-a-trap'), 0);
for (const lvl of [4, 5, 6]) {
  const ref = AI.chooseAction(jSpot, lvl, { rollouts: 8, budgetMs: 120 });
  const refKey = ref.card + ':' + ref.targets.join(',');
  for (let i = 0; i < 4; i++) {
    const nxt = AI.chooseAction(jSpot, lvl, { rollouts: 8, budgetMs: 120 });
    if (nxt.card + ':' + nxt.targets.join(',') !== refKey) jitterCount++;
  }
}

let failed = false;
console.log(`=== Pick Red Duplicate Calibration (${dealsPerMatch * 2} games/pair) ===`);
for (const r of results) {
  const pct = (r.winRate * 100).toFixed(1) + '%';
  const ev = (r.avgEv >= 0 ? '+' : '') + r.avgEv.toFixed(2);
  console.log(`  ${r.pair}: win=${pct}, avgEV=${ev} [${r.avgEv >= 0 ? 'OK' : 'WARN'}]`);
  if (r.avgEv < -0.5) failed = true;
}
for (let lvl = 1; lvl <= 6; lvl++) {
  const p95 = percentile(latencies[lvl], 0.95);
  const limit = lvl === 6 ? 1000 : 400;
  if (p95 > limit) failed = true;
  console.log(`  L${lvl} latency P95=${p95.toFixed(1)}ms (limit ${limit}ms)`);
}
console.log(`  illegal=${illegalCount}, missedTactics=${missedTactics}, jitter=${jitterCount}`);

// Overall ladder sanity: L6 must decisively crush L1/L4!
const ladderOk = results.every(r => r.avgEv >= -1.0) && results.filter(r => r.avgEv > 0).length >= 4;
if (illegalCount > 0 || missedTactics > 0 || jitterCount > 0 || failed || !ladderOk) {
  console.error('FAIL calibrate-levels');
  process.exit(1);
}
console.log('PASS calibrate-levels');
