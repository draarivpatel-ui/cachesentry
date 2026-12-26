# CacheSentry - Devpost Submission Pack

**Hackathon:** GenHacks 2026 (`https://genhacks-open.devpost.com/`)
**Deadline:** December 26, 4:00 PM CST
**Project:** CacheSentry - Offline-first cache eviction policy observability workbench
**Live demo:** https://aariv.xyz/cachesentry/
**Video:** https://youtu.be/LvZOoqyH4HQ

---

## Verified Test Results

All counts below were verified by running the commands in this repository.

### Unit Tests

```bash
$ npm test
# node --test tests/

ℹ tests 219
ℹ suites 33
ℹ pass 219
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

**Result: 219/219 tests pass (100%).**

### Test Breakdown by File

| Test File | Tests | Coverage |
|-----------|-------|----------|
| `tests/policies.test.js` | 80 | All 6 eviction policies + cross-policy invariants + scan resistance + edge-case regressions + LFU O(1) benchmark & differential tests + canonical ARC FAST 2003 differential/invariant & hand-computed reference traces |
| `tests/workloads.test.js` | 44 | PRNG, all 4 workload generators + custom trace import, custom trace parsing, registry + Zipf alpha=0 & scanInterval >= 250 regressions |
| `tests/workloads-sim.test.js` | 57 | Workload+simulation integration, MRC monotonicity, zero-external-URL scan |
| `tests/simulate.test.js` | 38 | Simulation engine, cost model, timeline, MRC, top-K heatmap, scan-race model |
| **Total** | **219** | |

### LFU Performance Benchmark

```bash
$ node -e "... benchmark ..."
# LFU n=100,000 capacity=50,000 (15,260 evictions): regression test requires completion in under 1 second
# Previous O(capacity) scan implementation: 30.8s freeze
```

**Result: O(1) bucketed LFU eliminates the 30.8s freeze. 100,000 accesses at capacity 50,000 with 15,260 evictions complete in under 1 second, with 0 hit/eviction mismatches against a reference O(n) LFU.**

### Pre-Submission Checks

```bash
$ npm run check
# node scripts/check.js

[1/3] Syntax check (node --check)
  PASS  scripts/check.js
  PASS  scripts/qa-inject.js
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
Offline-first cache eviction observability workbench - compare LRU, LFU, FIFO, CLOCK, ARC, and S3-FIFO on deterministic workload traces, right in your browser.
```

### Description
```
CacheSentry is a zero-dependency, offline-first web application for comparing cache eviction policies. It runs 6 deterministic eviction engines (LRU, LFU, FIFO, CLOCK, ARC, S3-FIFO) against 4 realistic workload trace generators plus custom Redis/text trace import (Zipfian web API, database full-table scan, shifting hotspot, thundering herd/stampede, custom paste) and visualizes the results with SVG charts - all client-side, with no external API calls.

KEY FEATURES:
- 6 eviction policies: LRU, LFU (O(1) bucketed), FIFO, CLOCK, ARC (adaptive with ghost lists, FAST 2003), S3-FIFO (scan-resistant, SOSP 2023)
- 4 workload generators plus custom Redis/text trace import with seeded PRNG - fully deterministic and reproducible
- SVG miss ratio curve (MRC) plotting true miss ratio (1 - hit rate) with capacity tick labels and knee-finder sizing recommendation
- Hit-rate timeline charts
- Top 20 keys hit/miss split stacked bar chart
- Recommendation banner with real production config mapping (Redis allkeys-lru, ZFS ARC, etc.)
- Animated LRU vs ARC scan comparison (on the 10,000-request, 200-entry full-table scan, LRU gets 634 hits vs ARC 1,715 hits, saving 1,081 origin reads) plus guided manual Next/Prev walkthrough showing LRU collapse under scan vs ARC/S3-FIFO resistance
- JSON and Markdown report export with recommendation included
- Light/dark theme, responsive mobile layout
- PWA with service worker (network-first HTML, cache v4) - works offline, from file:// or any HTTP subpath
- Zero external dependencies, zero external requests
- Default simulation auto-runs on page load

TECHNICAL HIGHLIGHTS:
- 219 deterministic unit tests (100% pass rate) using Node.js built-in test runner
- O(1) bucketed LFU: 100,000 accesses at capacity 50,000 (15,260 evictions) in under 1 second (was 30.8s freeze), 0 mismatches vs reference O(n) LFU
- Faithful ARC implementation per Megiddo & Modha FAST 2003 (real-valued p adaptation, exact Case IV invariants |T1|+|B1| <= c and total <= 2c with 0 violations and 0 mismatches)
- Faithful S3-FIFO implementation per SOSP 2023 (freq>0 second chance, frequency capped at 3)
- Hand-computed reference trace tests for ARC and S3-FIFO
- Pre-submission check script: syntax validation + zero-external-URL scan + .nojekyll verification
- UMD-style modules work in both browser and Node.js
- Cost model: origin read = 2.0ms, cache hit = 0.05ms, 1KB/entry (clearly labeled as simulation)
- Honest latency labeling: modeled latency from fixed cost model, not measured percentiles
- Scan resistance demonstrated: ARC and S3-FIFO outperform LRU on the deterministic full-table-scan workloads covered by regression tests
- Regression tests for S3-FIFO ghost-hit eviction, CLOCK decimal capacity, Zipf alpha=0, and scanInterval >= 250 clamp

AI ASSISTANCE DISCLOSURE:
This project was developed with AI assistance in compliance with GenHacks rules. The following AI coding tools were used: Mistral Vibe (agentic coding CLI by Mistral AI), Claude (AI assistant by Anthropic), Gemini (AI assistant by Google), and Devin (AI software engineering agent by Cognition). This is a solo-developer submission. An automated test suite of 219 deterministic unit tests validates correctness. 219/219 unit tests pass.

RUN IT:
Live demo: https://aariv.xyz/cachesentry/
Or open index.html in any modern browser - no build step, no server required.
Or: npx serve . / python3 -m http.server / GitHub Pages (with .nojekyll)

TEST IT:
npm test       # 219 tests, 100% pass
npm run check  # syntax + zero-external-URLs + .nojekyll
```

### Built With
```
JavaScript, HTML5, CSS3, SVG, Node.js (testing), Service Worker API, Web Manifest API
```

### Category / Track
```
AI, Agentic Systems, Cybersecurity, and Dev Tools
```

---

## File Manifest

| File | Purpose |
|------|---------|
| `index.html` | Single-page app shell |
| `styles.css` | Light/dark theme, responsive layout |
| `manifest.webmanifest` | PWA manifest |
| `sw.js` | Service worker for offline support (cache v4, network-first HTML, prefix-scoped deletion) |
| `.nojekyll` | GitHub Pages compatibility |
| `package.json` | npm scripts (test, check) |
| `LICENSE` | MIT License |
| `src/policies.js` | 6 eviction engines (803 lines) |
| `src/workloads.js` | 4 workload generators + trace parser (322 lines) |
| `src/simulate.js` | Simulation runner + metrics (181 lines) |
| `src/app.js` | UI logic + SVG charts + export + scan race + guided walkthrough (1004 lines) |
| `scripts/check.js` | Pre-submission validation |
| `scripts/qa-inject.js` | Headless Chromium browser QA script |
| `scripts/qa-harness.html` | Browser QA harness page |
| `tests/policies.test.js` | 80 policy tests (1218 lines) |
| `tests/workloads.test.js` | 44 workload tests (362 lines) |
| `tests/workloads-sim.test.js` | 57 integration tests (468 lines) |
| `tests/simulate.test.js` | 38 simulation tests (378 lines) |
| `README.md` | Documentation + AI disclosure |
| `DEVPOST_SUBMISSION_PACK.md` | This file |

**Total: ~3,450 lines of application code + ~2,430 lines of tests + 219 tests.**

---

## Demo Script (for judges)

1. Open https://aariv.xyz/cachesentry/ (or `index.html` locally) in a browser
2. Results auto-load on page open (default Zipfian simulation), with the LRU vs ARC scan comparison playing at the top
3. Click **"Show me"** - 4 narrated steps with manual Next/Prev buttons:
   - Step 1: Full-table scan - LRU collapses (LRU row highlighted)
   - Step 2: Same trace - S3-FIFO & ARC resist (both highlighted, MRC auto-computed with sizing recommendation)
   - Step 3: Thundering herd - real miss storm (LRU vs LFU highlighted)
   - Step 4: Zipfian baseline - all policies shine (control)
4. Read the **recommendation banner** at the top of results (includes production config mapping)
5. Try switching workloads manually using the dropdown
6. Click **"Compute MRC"** to see the miss ratio curve with capacity ticks and sizing recommendation
7. View the **Top 20 Keys (Hits vs Misses)** stacked bar chart
8. Click **"Export JSON Report"** or **"Export Markdown Report"**
9. Toggle light/dark theme using the button in the header
10. Resize to mobile width to see the responsive layout

---

## Verification Commands

```bash
# Clone and verify
git clone <repo-url>
cd cachesentry-genhacks

# Run all tests (expect 219/219 pass)
npm test

# Run pre-submission checks (expect all PASS)
npm run check

# Open the app
open index.html          # macOS
start index.html         # Windows
xdg-open index.html      # Linux
```
