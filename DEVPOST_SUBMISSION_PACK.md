# CacheSentry — Devpost Submission Pack

**Hackathon:** GenHacks 2026 (`https://genhacks-open.devpost.com/`)
**Deadline:** December 26, 4:00 PM CST
**Project:** CacheSentry — Offline-first cache eviction policy observability workbench

---

## Verified Test Results

All counts below were verified by running the commands in this repository.

### Unit Tests

```bash
$ npm test
# node --test tests/

ℹ tests 204
ℹ suites 29
ℹ pass 204
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

**Result: 204/204 tests pass (100%).**

### Test Breakdown by File

| Test File | Tests | Coverage |
|-----------|-------|----------|
| `tests/policies.test.js` | 69 | All 6 eviction policies + cross-policy invariants + scan resistance |
| `tests/workloads.test.js` | 42 | PRNG, all 5 workload generators, custom trace parsing, registry |
| `tests/workloads-sim.test.js` | 57 | Workload+simulation integration, MRC monotonicity, zero-external-URL scan |
| `tests/simulate.test.js` | 36 | Simulation engine, cost model, timeline, MRC, top-K heatmap |
| **Total** | **204** | |

### Pre-Submission Checks

```bash
$ npm run check
# node scripts/check.js

[1/3] Syntax check (node --check)
  PASS  scripts/check.js
  PASS  src/app.js
  PASS  src/policies.js
  PASS  src/simulate.js
  PASS  src/workloads.js
  PASS  sw.js
  PASS  tests/policies.test.js
  PASS  tests/simulate.test.js
  PASS  tests/workloads-sim.test.js
  PASS  tests/workloads.test.js

[2/3] Zero external URL check
  PASS  No external URLs found in 19 files
  PASS  index.html: all 7 script/link refs are local or data: URIs

[3/3] .nojekyll check
  PASS  .nojekyll exists (GitHub Pages will serve _-prefixed files)

CHECK PASSED: syntax OK, zero external URLs, .nojekyll present.
```

**Result: All checks pass.**

---

## Devpost Submission Fields

### Project Name
```
CacheSentry
```

### Tagline
```
Offline-first cache eviction observability workbench — compare LRU, LFU, FIFO, CLOCK, ARC, and S3-FIFO on deterministic workload traces, right in your browser.
```

### Description
```
CacheSentry is a zero-dependency, offline-first web application for comparing cache eviction policies. It runs 6 deterministic eviction engines (LRU, LFU, FIFO, CLOCK, ARC, S3-FIFO) against 5 realistic workload trace generators (Zipfian web API, database full-table scan, shifting hotspot, thundering herd/stampede, custom paste) and visualizes the results with SVG charts — all client-side, with no external API calls.

KEY FEATURES:
• 6 eviction policies: LRU, LFU, FIFO, CLOCK, ARC (adaptive with ghost lists), S3-FIFO (scan-resistant, SOSP 2023)
• 5 workload generators with seeded PRNG — fully deterministic and reproducible
• SVG miss ratio curve (MRC) and hit-rate timeline charts
• Key access heatmap (top 50 keys)
• Guided 1-click judge demo showing LRU collapse under scan vs ARC/S3-FIFO resistance
• JSON and Markdown report export
• Light/dark theme, responsive mobile layout
• PWA with service worker — works offline, from file:// or any HTTP subpath
• Zero external dependencies, zero external requests

TECHNICAL HIGHLIGHTS:
• 204 deterministic unit tests (100% pass rate) using Node.js built-in test runner
• Pre-submission check script: syntax validation + zero-external-URL scan + .nojekyll verification
• UMD-style modules work in both browser and Node.js
• Cost model: origin read = 2.0ms, cache hit = 0.05ms, 1KB/entry (clearly labeled as simulation)
• Scan resistance proven: ARC and S3-FIFO consistently outperform LRU on full-table-scan workloads

AI ASSISTANCE DISCLOSURE:
This project was developed with AI assistance in compliance with GenHacks rules. All code was reviewed and verified by the human submitter. 204/204 unit tests pass.

RUN IT:
Open index.html in any modern browser — no build step, no server required.
Or: npx serve . / python3 -m http.server / GitHub Pages (with .nojekyll)

TEST IT:
npm test       # 204 tests, 100% pass
npm run check  # syntax + zero-external-URLs + .nojekyll
```

### Built With
```
JavaScript, HTML5, CSS3, SVG, Node.js (testing), Service Worker API, Web Manifest API
```

### Category / Track
```
(Select the appropriate GenHacks track — e.g., "Best Developer Tool" or "Open Innovation")
```

---

## File Manifest

| File | Purpose |
|------|---------|
| `index.html` | Single-page app shell |
| `styles.css` | Light/dark theme, responsive layout |
| `manifest.webmanifest` | PWA manifest |
| `sw.js` | Service worker for offline support |
| `.nojekyll` | GitHub Pages compatibility |
| `package.json` | npm scripts (test, check) |
| `src/policies.js` | 6 eviction engines (~760 lines) |
| `src/workloads.js` | 5 workload generators + trace parser (~280 lines) |
| `src/simulate.js` | Simulation runner + metrics (~165 lines) |
| `src/app.js` | UI logic + SVG charts + export (~590 lines) |
| `scripts/check.js` | Pre-submission validation |
| `scripts/qa-inject.js` | Headless Chromium browser QA script |
| `scripts/qa-harness.html` | Browser QA harness page |
| `tests/policies.test.js` | 69 policy tests |
| `tests/workloads.test.js` | 42 workload tests |
| `tests/workloads-sim.test.js` | 57 integration tests |
| `tests/simulate.test.js` | 36 simulation tests |
| `README.md` | Documentation + AI disclosure |
| `DEVPOST_SUBMISSION_PACK.md` | This file |

**Total: ~2,000 lines of code + 204 tests.**

---

## Demo Script (for judges)

1. Open `index.html` in a browser
2. Click **"Run Guided Demo"** — watches 4 narrated steps:
   - Step 1: Full-table scan vs LRU (watch LRU collapse)
   - Step 2: ARC & S3-FIFO resist the same scan (compare hit rates)
   - Step 3: Thundering herd / stampede impact
   - Step 4: Zipfian baseline (all policies perform well)
3. Try switching workloads manually using the dropdown
4. Click **"Compute MRC"** to see the miss ratio curve
5. Click **"Export JSON Report"** or **"Export Markdown Report"**
6. Toggle light/dark theme using the button in the header
7. Resize to mobile width to see the responsive layout

---

## Verification Commands

```bash
# Clone and verify
git clone <repo-url>
cd cachesentry-genhacks

# Run all tests (expect 204/204 pass)
npm test

# Run pre-submission checks (expect all PASS)
npm run check

# Open the app
open index.html          # macOS
start index.html         # Windows
xdg-open index.html      # Linux
```
