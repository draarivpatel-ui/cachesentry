# CacheSentry - Devpost Submission Pack

**Hackathon:** GenHacks 2026 (`https://genhacks-open.devpost.com/`)
**Deadline:** December 26, 4:00 PM CST
**Project:** CacheSentry - Offline-first cache eviction policy observability workbench
**Live demo:** https://aariv.xyz/cachesentry/
**Repository:** https://github.com/draarivpatel-ui/cachesentry
**Video:** https://youtu.be/ob-T5BKEf7A

---

## Verified Test Results

All counts below were verified by running the commands in this repository.

### Unit Tests

```bash
$ npm test
# node --test tests/

ℹ tests 241
ℹ suites 36
ℹ pass 241
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

**Result: 241/241 tests pass (100%).**

### Test Breakdown by File

| Test File | Tests | Coverage |
|-----------|-------|----------|
| `tests/policies.test.js` | 80 | All 6 eviction policies + cross-policy invariants + scan resistance + edge-case regressions + LFU O(1) benchmark & differential tests + canonical ARC FAST 2003 differential/invariant & hand-computed reference traces |
| `tests/workloads.test.js` | 47 | PRNG, all 4 workload generators + custom trace import, custom trace parsing (raw token preservation, quoted CSV rejection), registry + Zipf alpha=0 & scanInterval >= 250 regressions |
| `tests/workloads-sim.test.js` | 60 | Workload+simulation integration, MRC monotonicity, zero-external-URL scan, raw token preservation, quoted CSV rejection |
| `tests/simulate.test.js` | 54 | Simulation engine, cost model, timeline, MRC, top-K heatmap, scan-race totals, occupancy snapshots, ARC T1/T2 split, prototype-key safety, guided narration accuracy, input validation |
| **Total** | **241** | |

### LFU Performance Benchmark (timing only)

```bash
$ node --test tests/policies.test.js --test-name-pattern="benchmark"
# LFU n=100,000 capacity=50,000 with >10,000 evictions: must complete in under 1 second
# Previous O(capacity) scan implementation: 30.8s freeze
```

**Result: O(1) bucketed LFU eliminates the 30.8s freeze. 100,000 accesses at capacity 50,000 with >10,000 evictions complete in under 1 second.**

### LFU Differential Test (separate from the benchmark)

```bash
$ node --test tests/policies.test.js --test-name-pattern="differential"
# 2,000-request traces at capacities [1, 2, 3, 5, 10, 50]
# Compared against a reference O(n) LFU implementation
```

**Result: 0 hit/eviction mismatches against a reference O(n) LFU across 2,000-request traces at capacities [1, 2, 3, 5, 10, 50].**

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

**3/3 stages passed** with 11 syntax checks, 19 files scanned, seven local or data URI references and `.nojekyll` present.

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
- 6 eviction policies: LRU, LFU (O(1) bucketed), FIFO, CLOCK, ARC (adaptive with ghost lists, FAST 2003), S3-FIFO variant (scan-resistant, inspired by Yang et al. SOSP 2023)
- 4 workload generators plus custom delimited trace import with seeded PRNG - fully deterministic and reproducible
- SVG miss ratio curve (MRC) plotting true miss ratio (1 - hit rate) with capacity tick labels and smallest-sampled-capacity sizing recommendation
- Hit-rate timeline charts
- Top 20 keys hit/miss split stacked bar chart
- Recommendation banner with related-policy context (not production equivalents; Redis uses approximate LRU/LFU). Winner and recommendation are suppressed when policies tie.
- Live cache slot strips show LRU losing every hot key during the first scan while ARC keeps 43 hot keys in T2. Scrub the history of 39 bursts, replay the trace or start a four-step walkthrough.
- Over the same 10,000 requests with 200 slots per cache, LRU records 634 hits and ARC records 1,715. The difference saves 1,081 modeled origin reads.
- JSON and Markdown report export with recommendation included (exports disabled when results are stale)
- Light/dark theme, responsive mobile layout
- Offline app shell on HTTPS or localhost, with network-first HTML and cache lookups scoped to cachesentry-v6. Local file:// use needs no service worker.
- Zero external dependencies, zero external requests
- Default simulation auto-runs on page load

TECHNICAL HIGHLIGHTS:
- 241 deterministic unit tests (100% pass rate) using Node.js built-in test runner
- O(1) bucketed LFU timing benchmark: 100,000 accesses at capacity 50,000 with >10,000 evictions in under 1 second (was 30.8s freeze)
- LFU differential test (separate): 2,000-request traces at capacities [1, 2, 3, 5, 10, 50] with 0 mismatches vs reference O(n) LFU
- Faithful ARC implementation per Megiddo & Modha FAST 2003 (real-valued p adaptation, exact Case IV invariants |T1|+|B1| <= c and total <= 2c with 0 violations and 0 mismatches)
- S3-FIFO variant with documented differences from Yang et al., "FIFO Queues Are All You Need for Cache Eviction" (SOSP 2023): uncapped small-queue frequency counter, frequency-preserving promotion, ghost admission at freq 1, ghost queue bounded by total capacity
- Hand-computed reference trace tests for ARC and S3-FIFO
- Guided walkthrough narrations verified against computed results by unit tests
- Strict input validation: integer-only capacities and counts, domain bounds, stale-result detection
- Prototype-key safe per-key accounting (__proto__, constructor, toString counted correctly)
- Pre-submission check script: syntax validation + zero-external-URL scan + .nojekyll verification
- UMD-style modules work in both browser and Node.js
- Cost model: origin read = 2.0ms, cache hit = 0.05ms, 1KB/entry (clearly labeled as simulation)
- Honest latency labeling: modeled latency from fixed cost model, not measured percentiles
- Scan resistance demonstrated: ARC and S3-FIFO outperform LRU on the deterministic full-table-scan workloads covered by regression tests
- Regression tests for S3-FIFO ghost-hit eviction, CLOCK decimal capacity, Zipf alpha=0, and scanInterval >= 250 clamp

AI ASSISTANCE DISCLOSURE:
This solo project used AI coding assistants for design, implementation, testing, and documentation. CacheSentry runs deterministic JavaScript simulations entirely in the browser.

RUN IT:
Live demo: https://aariv.xyz/cachesentry/
Or open index.html in any modern browser - no build step, no server required.
Or: npx serve . / python3 -m http.server / GitHub Pages (with .nojekyll)

TEST IT:
npm test       # 241 tests, 100% pass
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
| `sw.js` | Service worker for offline support (cachesentry-v6, network-first HTML, prefix-scoped deletion) |
| `.nojekyll` | GitHub Pages compatibility |
| `package.json` | npm scripts (test, check) |
| `LICENSE` | MIT License |
| `src/policies.js` | 6 eviction engines |
| `src/workloads.js` | 4 workload generators + trace parser |
| `src/simulate.js` | Simulation runner, metrics and resident slot snapshots |
| `src/app.js` | UI logic + SVG charts + export + scan race + guided walkthrough |
| `scripts/check.js` | Pre-submission validation |
| `scripts/qa-inject.js` | Headless Chromium browser QA script |
| `scripts/qa-harness.html` | Browser QA harness page |
| `tests/policies.test.js` | 80 policy tests |
| `tests/workloads.test.js` | 47 workload tests |
| `tests/workloads-sim.test.js` | 60 integration tests |
| `tests/simulate.test.js` | 54 simulation tests |
| `README.md` | Documentation + AI disclosure |
| `DEVPOST_SUBMISSION_PACK.md` | This file |

---

## Demo Script (for judges)

1. Open https://aariv.xyz/cachesentry/ (or `index.html` locally) in a browser
2. Watch the race, then select **End of first scan**. At request 450, all 200 LRU slots hold scan rows. ARC has 157 rows in T1 and 43 hot keys in T2. Drag the playhead to explore the 1,001 snapshots or select **Replay the scan**.
3. Select **Show me** to replay the scan and open the guided walkthrough. Use Next and Previous to move between four steps.
   - Step 1: Full-table scan - LRU collapses (LRU row highlighted; LRU 634 vs ARC 1,715 hits)
   - Step 2: Same trace - S3-FIFO & ARC resist (both highlighted, MRC auto-computed with sizing recommendation)
   - Step 3: Thundering herd - all six policies tie at 0 hits (eviction-based expiry approximation; no winner shown on tie)
   - Step 4: Zipfian baseline - measured spread (LFU 7,392 vs FIFO 6,407 hits)
4. Read the **recommendation banner** at the top of results (includes related-policy context; suppressed on ties)
5. Try switching workloads manually using the dropdown
6. Select **Run Simulation**, then **Compute MRC** for a sizing recommendation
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

# Run all tests (expect 241/241 pass)
npm test

# Run pre-submission checks (expect all PASS)
npm run check

# Open the app
open index.html          # macOS
start index.html         # Windows
xdg-open index.html      # Linux
```
