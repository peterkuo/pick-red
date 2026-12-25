// Gate 5: Mental Poker (SRA) Cryptographic & Progressive Public Stock Flip Tests (Pick Red)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const Core = require('../pickred-core.js');

function testRng() {
  return n => new Uint8Array(crypto.randomBytes(n));
}

function isPrime(n, rounds = 40) {
  if (n < 2n) return false;
  for (const d of [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n]) {
    if (n === d) return true;
    if (n % d === 0n) return false;
  }
  let d = n - 1n, s = 0;
  while ((d & 1n) === 0n) { d >>= 1n; s++; }
  for (let i = 0; i < rounds; i++) {
    const a = 2n + (BigInt('0x' + crypto.randomBytes(32).toString('hex')) % (n - 3n));
    let x = MP.modPow(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    let ok = false;
    for (let r = 1; r < s; r++) {
      x = (x * x) % n;
      if (x === n - 1n) { ok = true; break; }
    }
    if (!ok) return false;
  }
  return true;
}

assert.equal(MP.P, 2n * MP.Q + 1n);
assert.equal(isPrime(MP.Q, 36), true);
assert.equal(isPrime(MP.P, 36), true);

// All 52 encodings lie in Q_p (Legendre symbol == +1)
for (const h of MP.encodeCardDeck(52)) {
  assert.equal(MP.modPow(BigInt('0x' + h), MP.Q, MP.P), 1n);
}

// Test progressive public stock flip for 2, 3, and 4 player Pick Red deals!
for (const n of [2, 3, 4]) {
  const pids = Array.from({ length: n }, (_, i) => 'P' + i);
  const hs = Core.handSizeForPlayers(n);
  const session = MP.runFullProtocol(pids, { deckSize: 52, handSize: hs, rng: testRng() });
  const hands = session.dealHands();
  assert.equal(Object.values(hands).reduce((a, h) => a + h.length, 0), 24);
  assert.equal(session.plan.publicStock.length, 28); // 4 opening table cards + 24 progressive stock cards!

  const table4 = [];
  for (let i = 0; i < 4; i++) table4.push(session.flipNextPublicCard().card);
  const stock24 = [];
  for (let i = 0; i < 24; i++) stock24.push(session.flipNextPublicCard().card);
  assert.equal(session.flipNextPublicCard(), null, 'No card may remain after 28 flips');

  const all52 = [...Object.values(hands).flat(), ...table4, ...stock24];
  assert.equal(new Set(all52).size, 52, `All 52 unique cards accounted for (${n}P)`);
  assert.equal(MP.verifyProofBundle(session.buildProofBundle()).ok, true);
}

// Verify voluntary leave handover lets remaining players unlock remaining stock cards!
const s4 = MP.runFullProtocol(['P0', 'P1', 'P2', 'P3'], { deckSize: 52, handSize: 6, rng: testRng() });
s4.dealHands();
for (let i = 0; i < 6; i++) s4.flipNextPublicCard(); // 4 table + 2 turns flipped
const remainingSlots = s4.plan.publicStock.slice(6);
const handover = MP.exportRemainingKeys(s4.participants[2], remainingSlots);
const aiStandIn = { deckSize: 52, cardKeys: [] };
MP.importSeatKeys(aiStandIn, handover);
const lookup = MP.buildCardLookup(52);
for (const slot of remainingSlots) {
  const ds = [
    s4.participants[0].cardKeys[slot].d,
    s4.participants[1].cardKeys[slot].d,
    aiStandIn.cardKeys[slot].d,
    s4.participants[3].cardKeys[slot].d
  ];
  const card = MP.unsealSlotCard(s4.relockedDeck, slot, ds, lookup);
  assert.ok(card >= 0 && card < 52);
}

// Partial keys MUST fail to decrypt unflipped stock card
const sealedSlot = remainingSlots[0];
const only3 = [s4.participants[0].cardKeys[sealedSlot].d, s4.participants[1].cardKeys[sealedSlot].d, s4.participants[3].cardKeys[sealedSlot].d];
assert.throws(() => MP.unsealSlotCard(s4.relockedDeck, sealedSlot, only3, lookup));

// Adversarial tamper checks (all 5 must reject)
const proof = s4.buildProofBundle();
const bad1 = structuredClone(proof); bad1.primeHex = 'ff'; assert.equal(MP.verifyProofBundle(bad1).ok, false);
const bad2 = structuredClone(proof); bad2.participants[0].outerKey.e = '3'; assert.equal(MP.verifyProofBundle(bad2).ok, false);
const bad3 = structuredClone(proof); bad3.shuffleTranscript[1][0] = bad3.shuffleTranscript[1][1]; assert.equal(MP.verifyProofBundle(bad3).ok, false);
const bad4 = structuredClone(proof); const tmp = bad4.relockTranscript[2][0]; bad4.relockTranscript[2][0] = bad4.relockTranscript[2][1]; bad4.relockTranscript[2][1] = tmp; assert.equal(MP.verifyProofBundle(bad4).ok, false);
const bad5 = structuredClone(proof); bad5.participants[1].cardKeys[3].d = bad5.participants[1].cardKeys[4].d; assert.equal(MP.verifyProofBundle(bad5).ok, false);

// Spectator filter MUST block private keys & handovers
assert.equal(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'private', d: 'aa' }), null);
assert.equal(MP.sanitizeForSpectator({ type: 'mp_hand_private', hand: [1, 2] }), null);
assert.equal(MP.sanitizeForSpectator({ type: 'mp_key_handover', handover: {} }), null);
assert.ok(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'public', card: 5 }));

console.log('PASS crypto-p2p: safe-prime-257=OK, Qp=OK, progressive-flip(2/3/4P)=28/28, handover=OK, tamper-reject=5/5, spectator=OK');
