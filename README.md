# CacheSentry

**Offline-first cache eviction policy observability workbench.** Compare LRU, LFU, FIFO, CLOCK, ARC, and S3-FIFO on deterministic workload traces - right in your browser, with zero external dependencies.

Built for **GenHacks 2026** (`https://genhacks-open.devpost.com/`).

**Live demo:** https://aariv.xyz/cachesentry/
**Repository:** https://github.com/draarivpatel-ui/cachesentry
**Video walkthrough:** https://youtu.be/ob-T5BKEf7A

---

## Scan survival race

Select **End of first scan**. At request 450, LRU holds 200 scan rows and zero hot keys. ARC holds 157 scan rows in T1 and keeps 43 hot keys in T2. Drag the playhead or use the arrow keys to inspect the trace in 10-request steps. **Replay the scan** and **Show me** restart the same race. Reduced motion opens at the final frame.

Each mark in the live cache slot strip represents one resident entry, newest first within its list. Amber marks hot keys. Blue marks rows last touched by a scan. Short gray marks distinguish other row reads, and the green bracket marks ARC's T2 list. Ghost entries take no slots. The history chart shows how many hot keys survive each of the 39 bursts.

The race uses seed 42, 10,000 requests and 200 slots per cache. **LRU records 634 hits and ARC records 1,715**, saving 1,081 modeled origin reads. The separate workload controls start on a Zipfian trace. **Inspect all 6 policies** loads the race trace into those controls and computes the miss ratio curves.

## AI assistance

This solo project used AI coding assistants for design, implementation, testing, and documentation. CacheSentry runs deterministic JavaScript simulations entirely in the browser.

## What It Does

CacheSentry is a single-page web application that lets you:

1. **Pick a workload** - Zipfian web API, database full-table scan, shifting hotspot, thundering herd/stampede, or paste your own custom trace
2. **Set cache capacity** - from 1 to 100,000 entries
3. **Run all 6 eviction policies** simultaneously on the same trace
4. **Compare results** - hit rate, miss rate, evictions, ghost hits, origin reads avoided, bytes saved, cost saved, modeled avg latency
5. **Visualize** - SVG hit-rate timeline chart, miss ratio curve (MRC) with capacity ticks and sizing recommendation, and top-20 keys hit/miss stacked bar chart
6. **Export** - JSON or Markdown report with recommendation banner and related-policy context

Everything runs **100% client-side**. No server, no external API calls, no telemetry. Works offline via service worker. Works from `file://` or any HTTP subpath. The default simulation auto-runs on page load so results are immediately visible.

## The 6 Eviction Policies

| Policy | Type | Key Idea |
|--------|------|----------|
| **LRU** | Recency | Evicts the least recently accessed key |
| **LFU** | Frequency | Evicts the least frequently accessed key (LRU tie-break). O(1) bucketed implementation. |
| **FIFO** | Insertion order | Evicts the oldest-inserted key |
| **CLOCK** | Second-chance | Circular buffer with reference bits, approximates LRU |
| **ARC** | Adaptive | Self-tuning recency/frequency balance with ghost lists (T1, T2, B1, B2) and adaptive parameter `p` (FAST 2003) |
| **S3-FIFO** | Scan-resistant | S3-FIFO **variant**: Small (10%) / Main (90%) / Ghost queues. Variant choices: uncapped small-queue frequency counter starting at 1, promotion preserves frequency, ghost admission starts at 1, ghost queue bounded by total capacity. Inspired by Yang et al., "FIFO Queues Are All You Need for Cache Eviction" (SOSP 2023) |

## The Workload Generators

4 workload generators plus custom Redis/text trace import:

| Workload | Description |
|----------|-------------|
| **Zipfian Web API** | Skewed hot keys - a few keys get most requests (realistic web/API). Alpha controls skewness. |
| **Database Full-Table Scan** | Periodic sequential scans flush the cache with one-time keys. LRU collapses; ARC and S3-FIFO resist. Scan interval clamped to >= 250. |
| **Shifting Hotspot** | Working-set phase change mid-trace. Hot keys move to a disjoint range halfway through. |
| **Thundering Herd / Stampede** | Eviction-based expiry approximation - cold keys are streamed to evict the hot set between bursts, then all hot keys are re-requested. No time-based invalidation or parallel workers are simulated. |
| **Custom Trace** | Paste simple delimited keys (one per line, comma-separated, or whitespace-separated) or Redis-style `GET key` command lines. Quoted CSV fields are rejected with a clear error. |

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
# 241 deterministic unit tests across 4 test files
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
├── sw.js                   # Service worker (offline support, network-first HTML, cachesentry-v6)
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

`npm test` passed **241/241 tests** in 36 suites across four files. `npm run check` passed **3/3 stages** with 11 syntax checks, 19 files scanned for external URLs, seven local or data URI references and `.nojekyll` present.

Coverage includes

- **Policy correctness**: hit/miss sequences, eviction order, capacity constraints, determinism, reset behavior
- **LFU O(1) timing benchmark**: n=100,000 accesses / capacity=50,000 with >10,000 evictions completes in under 1 second (was 30.8s with the old O(capacity) scan)
- **LFU differential test** (separate from the benchmark): 2,000-request traces at capacities [1, 2, 3, 5, 10, 50] with 0 hit/eviction mismatches vs a reference O(n) LFU
- **ARC internals**: T1/T2 promotion, B1/B2 ghost hits, adaptive `p` parameter (real-valued delta per Megiddo & Modha), canonical FAST 2003 Case IV `|T1|+|B1| <= c` and total `<= 2c` differential invariant tests with 0 violations and 0 mismatches, hand-computed reference traces
- **S3-FIFO variant internals**: small/main/ghost queue behavior, graduation, ghost hit promotion, second-chance with freq>0 decrement-and-reinsert, hand-computed reference traces. The implementation is a documented variant of Yang et al., "FIFO Queues Are All You Need for Cache Eviction" (SOSP 2023) - see src/policies.js for the enumerated differences.
- **CLOCK edge cases**: decimal capacity flooring regression
- **Workload generators**: determinism, length, key distribution, skew properties, phase shifts, burst patterns, Zipf alpha=0 uniform distribution regression, scanInterval >= 250 clamp
- **Custom trace parsing**: one-per-line, CSV, Redis-style command lines, mixed formats, CRLF, empty input, raw token preservation (WARN/INFO), quoted CSV rejection, prototype-key safety (__proto__/constructor/toString)
- **Simulation engine**: metric correctness, cost model math, timeline windows, MRC monotonicity, top-K heatmap with per-key hit/miss split
- **Integration**: scan resistance (ARC/S3-FIFO > LRU), all 1,001 race frames, T1/T2 membership, capacity limits and truncated scans, full pipeline (generate -> simulate -> MRC)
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
- **Offline-first**: On HTTPS or localhost, the service worker uses network-first HTML and reads only its own `cachesentry-v6` cache. Local `file://` use needs no service worker.
- **Accessible**: Skip link, ARIA labels, keyboard navigation (Ctrl+Enter to run), reduced-motion support.
- **Responsive**: The race, controls and charts adapt to narrow screens. The comparison table scrolls horizontally inside its frame.
- **Honest metrics**: Latency clearly labeled as modeled (fixed cost model), not measured. Per-key hit/miss breakdown in top-K chart.

## License

MIT License - see LICENSE file for details.

## Acknowledgments

- ARC algorithm: Megiddo & Modha, "ARC: A Self-Tuning, Low Overhead Replacement Cache" (FAST 2003)
- S3-FIFO algorithm: Yang et al., "FIFO Queues Are All You Need for Cache Eviction" (SOSP 2023). This implementation is a documented variant; see src/policies.js for the enumerated differences from the paper.
- CLOCK algorithm: Corbató, "A Paging Experiment with the Multics System" (1968)
