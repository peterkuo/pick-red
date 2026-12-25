# Pick Red

Play live: **https://peterkuo.github.io/pick-red/**

Source code: **https://github.com/peterkuo/pick-red**

Public app directory: **https://peterkuo.github.io/webApps/**

Pick Red (撿紅點) is a free, zero-dependency, offline-ready 2–4 player Taiwanese fishing card game. Built on the shared TaiOne poker family architecture (`big-two` template), it features Bayesian card tracking, smart Lv.1–6 AI, real-time evaluation, full rule variants, 10 classic endgame puzzles, and zero-trust Mental Poker P2P with progressive stock-card flipping.

## Features
- **Dynamic 2–4 player table (1–4 Humans + AI backfill)**: Solo vs AI, Pass & Play (with fullscreen anti-peek curtain), and Online P2P mixed rooms with Lv.1–6 AI difficulty.
- **Matching & Stock Flip**: Select a hand card to auto-highlight legal matches on the table (`1–9` sum to `10`; `10/J/Q/K` match rank). Choose your target when multiple matches exist, or discard if none. Each play automatically flips one card from the stock pile.
- **Live 52-Card Tracker**: 4×13 matrix showing unseen / in-hand / on-table / captured states (highlighting unseen key red cards and ♠A), plus per-player captured reds breakdown and bonus tags.
- **Undo / Forward rule**: AI opponents always accept undo freely; human-to-human games use a consent prompt (**↶ Undo │ ↷ Forward**).
- **Zero-trust Mental Poker P2P**: Pure JS `BigInt` SRA commutative encryption over a 257-bit safe prime group ($Q_p$) for one-shot hand dealing **plus progressive `flipNextPublicCard()` stock-pile decryption**, post-round proof verification, 4-char room code + SVG QR, up to 8 read-only spectators, 90s reconnect window, voluntary leave key handover to AI, and transparent host-delegated AI notice. Zero external CDN scripts.
- **Human-Ceiling AI (Lv.1–6) & ◎ Evaluation**: Strictly isolated to `visibleState` (zero peeking at hidden cards or stock order). Bayesian unseen pool tracking, exact 1-step stock-flip expected value, discard snatch risk, CRN multi-world lookahead, and endgame exact search. Real-time evaluation shows EV rankings, risky-discard warnings, and `opponentLevel`-calibrated win rates.
- **Rule Variants (fully synced)**: Presets (`Taiwan`, `Pure Red`, `Sweep & Quad`, `Casual 2P`) and toggles for player count (2/3/4 → 12/8/6 cards), threshold (`fair`, `70/50/40`, `60/40/30`, `100/70/50`), ♠A (0/10/20/30), Red A (10/20), Double Red 5 (+30), Sweep (+10), All 26 Reds (+50), 4-of-a-kind handling, 10/J/Q/K matching, and leftover cards. Encoded into URL hashes, records, puzzles, P2P rooms, and AI.
- **Records & Endgame Puzzles**: Scrollable play log, post-round showdown, text record export/download + paste-to-restore (`PICK-RED-RECORD v1`), and 10 classic endgame puzzles with shareable links & QR.
- **Pure SVG Cards & Comfort Themes**: Crisp large corner indices, geometric J/Q/K emblems, classic/4-color suits (colorblind-friendly), and 4 eye-care table felts (Pine, Linen, Navy, Dark).
- **Responsive Layout**: Single-page dual-pane desktop (`1280×800`); full-viewport card table with 4 lightweight bottom tabs on mobile (`390×844`) preserving selected cards with 0px horizontal overflow.
- **18 Languages & Offline Ready**: Full 18-language detection (`en`, `zh-TW`, `zh-CN`, `ja`, `ko`, `es`, `pt`, `fr`, `de`, `it`, `ru`, `tr`, `ar`, `hi`, `bn`, `id`, `vi`, `th`), RTL support, Service Worker update isolation, and single-file `offline.html` (`Ctrl+S` / `⌘S`).

## Install & Updates
- **iPhone / iPad (Safari)**: Share → Add to Home Screen → Add.
- **Android (Chrome)**: Menu `⋮` → Install app or Add to Home screen.
- **Browser / Catalog**: Automatically checks for updates on load.
- **Installed Home Screen App**: Updates manually via **? → Check for updates and install**.
- **Offline HTML**: Fixed snapshot saved locally (`Ctrl+S` / `⌘S` or **?** menu). Online P2P requires the connected web version; solo, Pass & Play, puzzles, records, and AI run fully offline.

## Privacy & Entertainment Boundary
- Purely casual free entertainment using virtual scores only (no real money, deposits, or gambling).
- Scores and preferences are saved locally in your browser (`localStorage`, solo and multiplayer separated).
- Online page views on `https://peterkuo.github.io/pick-red/` are counted anonymously via GoatCounter (`https://taione.goatcounter.com/count`) without URL parameters, hashes, room codes, or gameplay data. Local, preview, and offline copies send zero analytics.

## Author & License
I write under the pen name **TaiOne**, which sounds like Taiwan. If these little tools make your day a bit easier, I hope they’ll bring Taiwan a little closer to your heart.

Released under the [MIT License](./LICENSE).

## Development & Verification
```sh
node tools/prepare-preview.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-crypto-p2p.mjs
node tools/test-mutation.mjs
node tools/calibrate-levels.mjs --deals 80
node tools/test-e2e-edge.mjs
```
