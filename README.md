# CacheSentry

**Offline-first cache eviction policy observability workbench.** Compare LRU, LFU, FIFO, CLOCK, ARC, and S3-FIFO on deterministic workload traces - right in your browser, with zero external dependencies.

Built for **GenHacks 2026** (`https://genhacks-open.devpost.com/`).

**Live demo:** https://aariv.xyz/cachesentry/
**Video walkthrough:** https://youtu.be/LvZOoqyH4HQ

---

## AI-Assistance Disclosure (GenHacks Rule Compliance)

> **This project was developed with AI assistance.** In compliance with GenHacks rules, we disclose that the following AI coding tools were used to help design, implement, test, and document this project:
>
> - **Mistral Vibe** (agentic coding CLI by Mistral AI)
> - **Claude** (AI assistant by Anthropic)
> - **Gemini** (AI assistant by Google)
> - **Devin** (AI software engineering agent by Cognition)
>
> The project is a solo-developer submission. An automated test suite of 219 deterministic unit tests validates correctness of the simulation engines, workload generators, and policy implementations. All test counts in this document were verified by running `npm test` in this repository.

---

## What It Does

CacheSentry is a single-page web application that lets you:

1. **Pick a workload** - Zipfian web API, database full-table scan, shifting hotspot, thundering herd/stampede, or paste your own custom trace
2. **Set cache capacity** - from 1 to 100,000 entries
3. **Run all 6 eviction policies** simultaneously on the same trace
4. **Compare results** - hit rate, miss rate, evictions, ghost hits, origin reads avoided, bytes saved, cost saved, modeled avg latency
5. **Visualize** - SVG hit-rate timeline chart, miss ratio curve (MRC) with capacity ticks and sizing recommendation, and top-20 keys hit/miss stacked bar chart
6. **Export** - JSON or Markdown report with recommendation banner and production config mapping
7. **Compare LRU and ARC on a scan** - animated landing comparison (on the 10,000-request, 200-entry full-table scan, LRU gets 634 hits vs ARC 1,715 hits, saving 1,081 origin reads), then a manual step-through guided walkthrough showing LRU collapse under scan vs ARC/S3-FIFO resistance

Everything runs **100% client-side**. No server, no external API calls, no telemetry. Works offline via service worker. Works from `file://` or any HTTP subpath. The default simulation auto-runs on page load so results are immediately visible.

## The 6 Eviction Policies

| Policy | Type | Key Idea |
|--------|------|----------|
| **LRU** | Recency | Evicts the least recently accessed key |
| **LFU** | Frequency | Evicts the least frequently accessed key (LRU tie-break). O(1) bucketed implementation. |
| **FIFO** | Insertion order | Evicts the oldest-inserted key |
| **CLOCK** | Second-chance | Circular buffer with reference bits, approximates LRU |
| **ARC** | Adaptive | Self-tuning recency/frequency balance with ghost lists (T1, T2, B1, B2) and adaptive parameter `p` (FAST 2003) |
| **S3-FIFO** | Scan-resistant | Small (10%) / Main (90%) / Ghost queues; frequency counters capped at 3 prevent scan pollution (SOSP 2023) |

## The Workload Generators

4 workload generators plus custom Redis/text trace import:

| Workload | Description |
|----------|-------------|
| **Zipfian Web API** | Skewed hot keys - a few keys get most requests (realistic web/API). Alpha controls skewness. |
| **Database Full-Table Scan** | Periodic sequential scans flush the cache with one-time keys. LRU collapses; ARC and S3-FIFO resist. Scan interval clamped to >= 250. |
| **Shifting Hotspot** | Working-set phase change mid-trace. Hot keys move to a disjoint range halfway through. |
| **Thundering Herd / Stampede** | TTL expiry burst - cold keys flush the hot set between bursts, then all hot keys are re-requested at once, causing a real miss storm. |
| **Custom Trace** | Paste your own key sequence, CSV, or Redis-style `GET key` logs. |

All generators use a seeded PRNG (mulberry32) - same seed + same parameters always produces the identical trace.

## Cost Model

All latency and cost figures are **deterministic simulation outputs** from a fixed hit/miss cost model, not live telemetry:

| Metric | Value |
|--------|-------|
| Origin read latency | 2.0 ms per miss |
| Cache hit latency | 0.05 ms per hit |
| Bytes per entry | 1 KB (1024 bytes) |
| Origin bytes per miss | 1 KB (1024 bytes) |

**Honest latency labeling:** Modeled latency is a two-value step function (every access costs either 0.05ms or 2.0ms). Mean latency is the informative metric. p50/p95 "percentiles" can only ever be one of the two cost values and are not measured tail latencies.

## Quick Start

### Option 1: Open directly (no build, no server)

Open `index.html` in any modern browser. Works from `file://`.

### Option 2: Serve over HTTP

```bash
# Any static file server works. Examples:
npx serve .
# or
python3 -m http.server 8080
# or
php -S localhost:8080
```

Then open `http://localhost:8080` (or the subpath where you placed the files).

### Option 3: Deploy to GitHub Pages

1. Push this repo to GitHub
2. Enable GitHub Pages in repo Settings -> Pages -> Deploy from branch -> `main` / `root`
3. The `.nojekyll` file ensures all files are served correctly

## Development

### Prerequisites

- Node.js >= 18.0.0 (for running tests and checks only - the app itself needs nothing)

### Run Tests

```bash
npm test
# Runs: node --test tests/
# 219 deterministic unit tests across 4 test files
```

### Run Pre-Submission Checks

```bash
npm run check
# 1. Syntax-checks all JavaScript files (node --check)
# 2. Verifies zero external URLs are loaded
# 3. Verifies .nojekyll exists
```

### Project Structure

```
cachesentry-genhacks/
├── index.html              # Single-page app shell
├── styles.css              # Light/dark theme, responsive layout
├── manifest.webmanifest    # PWA manifest
├── sw.js                   # Service worker (offline support, network-first HTML, cache v4)
├── .nojekyll               # GitHub Pages: serve all files
├── package.json            # npm test / npm run check
├── LICENSE                 # MIT License
├── src/
│   ├── policies.js         # 6 eviction engines (LRU, LFU O(1), FIFO, CLOCK, ARC, S3-FIFO)
│   ├── workloads.js        # 4 workload generators + custom trace parser
│   ├── simulate.js         # Simulation runner, metrics, MRC computation
│   └── app.js              # UI logic, SVG charts, export, guided walkthrough
├── scripts/
│   ├── check.js            # Pre-submission validation script
│   ├── qa-inject.js        # Headless Chromium browser QA script
│   └── qa-harness.html     # Browser QA harness page
├── tests/
│   ├── policies.test.js    # Policy tests + cross-policy invariants + edge-case regressions + LFU benchmark + hand-computed ARC/S3-FIFO references
│   ├── workloads.test.js   # PRNG, generators, custom trace parsing, registry
│   ├── workloads-sim.test.js # Workload+simulation integration
│   └── simulate.test.js    # Simulation engine, MRC, cost model, scan-race model
├── README.md               # This file
└── DEVPOST_SUBMISSION_PACK.md # Submission metadata and verified test counts
```

## Testing

**219 deterministic unit tests, 100% pass rate.** Tests cover:

- **Policy correctness**: hit/miss sequences, eviction order, capacity constraints, determinism, reset behavior
- **LFU O(1) benchmark & differential tests**: n=100,000 / capacity=50,000 with >15,000 evictions completes in under 1 second (was 30.8s with the old O(capacity) scan); 0 hit/eviction mismatches vs reference O(n) LFU across capacities [1, 2, 3, 5, 10, 50]
- **ARC internals**: T1/T2 promotion, B1/B2 ghost hits, adaptive `p` parameter (real-valued delta per Megiddo & Modha), canonical FAST 2003 Case IV `|T1|+|B1| <= c` and total `<= 2c` differential invariant tests with 0 violations and 0 mismatches, hand-computed reference traces
- **S3-FIFO internals**: small/main/ghost queue behavior, graduation, ghost hit promotion, frequency capping at 3, second-chance with freq>0 decrement-and-reinsert (SOSP 2023), hand-computed reference traces
- **CLOCK edge cases**: decimal capacity flooring regression
- **Workload generators**: determinism, length, key distribution, skew properties, phase shifts, burst patterns, Zipf alpha=0 uniform distribution regression, scanInterval >= 250 clamp
- **Custom trace parsing**: one-per-line, CSV, Redis-style logs, mixed formats, CRLF, empty input
- **Simulation engine**: metric correctness, cost model math, timeline windows, MRC monotonicity, top-K heatmap with per-key hit/miss split
- **Integration**: scan resistance (ARC/S3-FIFO > LRU), scan-race frame totals, full pipeline (generate -> simulate -> MRC)
- **Zero external URLs**: static scan of source files

## Browser Support

- Chrome/Edge 90+
- Firefox 90+
- Safari 14+
- Works on desktop and mobile (responsive layout)
- Light and dark themes (follows `prefers-color-scheme`, manual toggle available)

## Design Decisions

- **Zero dependencies**: No frameworks, no build step, no external requests. Pure vanilla JS, HTML, CSS.
- **Deterministic**: Same inputs always produce same outputs. Seeded PRNG for all workload generation.
- **UMD-style modules**: Source files work in both browser (via `<script>` tags) and Node.js (via `require()`).
- **Offline-first**: Service worker caches the app shell with network-first strategy for HTML. Works from `file://` protocol.
- **Accessible**: Skip link, ARIA labels, keyboard navigation (Ctrl+Enter to run), reduced-motion support.
- **Responsive**: Mobile-first CSS with breakpoints at 768px and 480px.
- **Honest metrics**: Latency clearly labeled as modeled (fixed cost model), not measured. Per-key hit/miss breakdown in top-K chart.

## License

MIT License - see LICENSE file for details.

## Acknowledgments

- ARC algorithm: Megiddo & Modha, "ARC: A Self-Tuning, Low Overhead Replacement Cache" (FAST 2003)
- S3-FIFO algorithm: Yang et al., "S3-FIFO: A Simple, Efficient, and Scan-Resistant Cache Replacement Policy" (SOSP 2023)
- CLOCK algorithm: Corbató, "A Paging Experiment with the Multics System" (1968)
