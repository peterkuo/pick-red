// Gate 4: Isolated Targeted Mutation Testing (12 P0/P1 Mutants — 100% MUST BE KILLED)
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve('.');
const coreSrc = readFileSync(join(root, 'pickred-core.js'), 'utf8');
const aiSrc = readFileSync(join(root, 'pickred-ai.js'), 'utf8');

const MUTANTS = [
  { id: 'M01-spadeA-zero', file: 'core', from: 'if (id === SPADE_A) return r.spadeA;', to: 'if (id === SPADE_A) return 0;' },
  { id: 'M02-sum10-offby1', file: 'core', from: 'return (fa + 1) + (fb + 1) === 10;', to: 'return (fa + 1) + (fb + 1) === 9;' },
  { id: 'M03-redA-value', file: 'core', from: 'if (face === 0) return r.redAce;', to: 'if (face === 0) return 10;' },
  { id: 'M04-doubleRed5-drop', file: 'core', from: 'bonus += 30;\n        bonuses[s].push(\'doubleRed5\');', to: 'bonus += 0;\n        bonuses[s].push(\'doubleRed5\');' },
  { id: 'M05-sweep-bonus-drop', file: 'core', from: 'bonus += sweeps[s] * 10;', to: 'bonus += 0;' },
  { id: 'M06-allRed-drop', file: 'core', from: 'bonus += 50;\n        bonuses[s].push(\'allRed\');', to: 'bonus += 0;\n        bonuses[s].push(\'allRed\');' },
  { id: 'M07-court-match-break', file: 'core', from: 'if (r.tenJqkMatch === \'anyCourt\' && fa >= 10 && fb >= 10) return true;', to: 'if (false) return true;' },
  { id: 'M08-leftover-skip', file: 'core', from: 'if (st.table.length > 0 && st.rules.endLeftover === \'lastCapturer\' && st.lastCapturer !== null)', to: 'if (false)' },
  { id: 'M09-leak-stock-in-vis', file: 'core', from: 'stockCount: typeof st.stockCount === \'number\' ? st.stockCount : st.stock.length,', to: 'stock: st.stock.slice(), stockCount: typeof st.stockCount === \'number\' ? st.stockCount : st.stock.length,' },
  { id: 'M10-turn-order-stuck', file: 'core', from: 'st.turn = (st.turn + 1) % r.playerCount;', to: 'st.turn = st.turn;' },
  { id: 'M11-red10-points-wrong', file: 'core', from: 'return 10; // 10, J, Q, K', to: 'return 9; // mutated' },
  { id: 'M12-threshold-bias', file: 'core', from: 'const netScores = roundScores.map(sc => sc - threshold);', to: 'const netScores = roundScores.map(sc => sc - threshold + 1);' }
];

let killed = 0;
const survivors = [];

for (const m of MUTANTS) {
  const dir = mkdtempSync(join(tmpdir(), 'prd-mut-'));
  try {
    copyFileSync(join(root, 'poker-cards.js'), join(dir, 'poker-cards.js'));
    copyFileSync(join(root, 'tools', 'test-differential.mjs'), join(dir, 'test-differential.mjs'));
    copyFileSync(join(root, 'tools', 'test-properties.mjs'), join(dir, 'test-properties.mjs'));
    // Adjust relative requires in temp tests
    const diffFixed = readFileSync(join(dir, 'test-differential.mjs'), 'utf8').replace('../pickred-core.js', './pickred-core.js');
    const propFixed = readFileSync(join(dir, 'test-properties.mjs'), 'utf8')
      .replace('../pickred-core.js', './pickred-core.js')
      .replace('../pickred-ai.js', './pickred-ai.js');
    writeFileSync(join(dir, 'test-differential.mjs'), diffFixed);
    writeFileSync(join(dir, 'test-properties.mjs'), propFixed);

    const src = m.file === 'core' ? coreSrc : aiSrc;
    assert.ok(src.includes(m.from), `Mutant anchor missing: ${m.id}`);
    const mutated = src.replace(m.from, m.to);
    writeFileSync(join(dir, 'pickred-core.js'), m.file === 'core' ? mutated : coreSrc);
    writeFileSync(join(dir, 'pickred-ai.js'), m.file === 'ai' ? mutated : aiSrc);

    let failed = false;
    try {
      execFileSync(process.execPath, [join(dir, 'test-differential.mjs')], { stdio: 'ignore', timeout: 15000 });
      execFileSync(process.execPath, [join(dir, 'test-properties.mjs')], { stdio: 'ignore', timeout: 15000 });
    } catch {
      failed = true;
    }
    if (failed) killed++;
    else survivors.push(m.id);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (survivors.length > 0) {
  console.error('FAIL mutation: survivors =', survivors.join(', '));
  process.exit(1);
}
console.log(`PASS mutation: ${killed}/${MUTANTS.length} killed (100%)`);
