# Pick Red (`pick-red`) v001 — Quality Audit Report

Date: 2026-12-25
Version: `v001`
Repository: `peterkuo/pick-red`
Live URL: `https://peterkuo.github.io/pick-red/`

## 10-Item Poker Constitution Checklist
1. **Flexible 2–4 player seats (1–4 Humans + AI Lv.1–6 backfill)**: PASS (`solo`, `local`, `p2p`; 2P=12 / 3P=8 / 4P=6 cards).
2. **Undo / Forward iron law**: PASS (AI always grants freely; human-to-human uses Request → Accept/Decline; UI strictly uses `↶ 悔棋 │ ↷ 前進`, zero occurrences of `重做`).
3. **Zero-trust Mental Poker (SRA) + progressive stock flip**: PASS (257-bit safe prime $Q_p$, one-shot hand dealing + `flipNextPublicCard()` per-turn stock decryption, post-round proof verification, 4-char room code + SVG QR, up to 8 read-only spectators, 90s reconnect window, voluntary handover of remaining stock keys to AI, transparent host-delegated AI notice).
4. **Human-ceiling AI + zero peeking + L1–L6 calibration**: PASS (strict `visibleState` isolation, Bayesian unseen pool, exact 1-step flip EV, discard risk, CRN multi-world lookahead, endgame exact search).
5. **Real-time Evaluation (`◎ Eval`)**: PASS (EV ranking, risky discard & live ♠A warnings, `opponentLevel`-calibrated win rate, multiplayer consent policy with zero `讓子`).
6. **Rule variants synced end-to-end**: PASS (4 presets + fine toggles synced across URL `#r=...`, records `RULES:`, puzzles, P2P, and AI).
7. **Records, showdown, paste-to-restore & puzzles**: PASS (`PICK-RED-RECORD v1` export/download + manual paste restore, post-round showdown, 10 classic endgame puzzles with shareable links & QR).
8. **Dual-pane desktop + 4-tab mobile + anti-peek curtain**: PASS (`1280×800` dual-pane with `記牌 / 紀錄 / 評估` side tabs; `390×844` full-viewport table + 4 bottom tabs preserving selection, 0px overflow; fullscreen Pass & Play curtain).
9. **Pure SVG cards, 4-color suits, eye-care felts & scoreboard**: PASS (zero external images/CDN, live 52-card 4×13 tracker highlighting key red cards & ♠A, solo/multi separated cumulative scoreboard).
10. **Pure casual entertainment boundary**: PASS (virtual scores only, zero real money/gambling).

## 6 Mandatory Quality Gates Summary

| Gate | Command | Result |
| --- | --- | --- |
| 1. Differential vs Reference Model | `node tools/test-differential.mjs` | **PASS** — `pairs=5408, configs=6, games=1200, actions=31476, sweeps=1289` + deterministic All-Red(26)/DoubleRed5/Sweep/♠A checks |
| 2. Property-Based & Zero-Peek | `node tools/test-properties.mjs` | **PASS** — `deals=180, transitions=4733, zero-peek=OK, puzzles=10/10, record-roundtrip=OK` |
| 3. Duplicate AI Calibration (L1–L6) | `node tools/calibrate-levels.mjs --deals 80` | **PASS** — 160 games/pair: L2vL1 `+7.66` (60.0%), L3vL2 `+3.77` (55.0%), L4vL3 `-0.19` (51.9%), L5vL4 `+0.38` (48.8%), L6vL5 `+1.04` (51.2%); P95: L1–L5 `≤9.5ms`, L6 `47.5ms`; `illegal=0, missedTactics=0, jitter=0` |
| 4. Targeted Mutation Testing | `node tools/test-mutation.mjs` | **PASS** — `12/12 killed (100%)` |
| 5. Crypto & P2P Adversarial | `node tools/test-crypto-p2p.mjs` | **PASS** — `safe-prime-257=OK, Qp=OK, progressive-flip(2/3/4P)=28/28, handover=OK, tamper-reject=5/5, spectator=OK` |
| 6a. Static & Kit Verification | `node --test tools/verify.mjs` | **PASS** — `16/16` (18 languages, 0 duplicate IDs, terminology guards, R042 whitelist, `offline.html`, `sw.js`, `preview.mjs`, `QrEncode`, GoatCounter, JS syntax) |
| 6b. Real Headless Edge CDP E2E | `node tools/test-e2e-edge.mjs` | **PASS** — `desktop(1280x800)=0px, mobile(390x844)=0px, 4-tabs-keep-sel=OK, match-highlight=2, qr-svg=184x184, undo/redo/io=OK, p2p-dual-tab=OK, offline-file=OK, errors=0` |

## Known Limitations / Manual Physical-Device Follow-ups
- Physical iPhone Safari / Android Chrome Home Screen installation, notch/Dynamic Island safe-area clarity, and cross-NAT public WebRTC connectivity remain to be verified manually on real devices.
- Online P2P requires the connected web version (`p2p-net.js` intentionally excluded from `offline.html`).
