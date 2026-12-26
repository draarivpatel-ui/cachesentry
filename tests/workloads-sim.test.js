'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const W = require('../src/workloads.js');
const CachePolicies = require('../src/policies.js');
const CacheSim = require('../src/simulate.js');

// ---------------------------------------------------------------------------
// PRNG tests
// ---------------------------------------------------------------------------

describe(' mulberry32 PRNG', () => {
  test('same seed produces same sequence', () => {
    const a = W.mulberry32(42);
    const b = W.mulberry32(42);
    for (let i = 0; i < 100; i++) {
      assert.strictEqual(a(), b());
    }
  });

  test('different seeds produce different sequences', () => {
    const a = W.mulberry32(1);
    const b = W.mulberry32(2);
    const seqA = Array.from({ length: 10 }, () => a());
    const seqB = Array.from({ length: 10 }, () => b());
    assert.notDeepStrictEqual(seqA, seqB);
  });

  test('values are in [0, 1)', () => {
    const rand = W.mulberry32(123);
    for (let i = 0; i < 1000; i++) {
      const v = rand();
      assert.ok(v >= 0 && v < 1, 'value ' + v + ' in [0,1)');
    }
  });
});

// ---------------------------------------------------------------------------
// Zipfian workload tests
// ---------------------------------------------------------------------------

describe('Zipfian workload', () => {
  test('generates requested number of keys', () => {
    const keys = W.zipfian(42, 500, 100, 1.0);
    assert.strictEqual(keys.length, 500);
  });

  test('deterministic: same seed gives identical trace', () => {
    const a = W.zipfian(42, 1000, 100, 1.0);
    const b = W.zipfian(42, 1000, 100, 1.0);
    assert.deepStrictEqual(a, b);
  });

  test('different seeds give different traces', () => {
    const a = W.zipfian(1, 500, 100, 1.0);
    const b = W.zipfian(2, 500, 100, 1.0);
    assert.notDeepStrictEqual(a, b);
  });

  test('higher alpha means more skew (lower distinct key count in practice)', () => {
    // With high alpha, the top keys dominate. Count distinct keys in first 500.
    const lowAlpha = new Set(W.zipfian(42, 500, 1000, 0.1)).size;
    const highAlpha = new Set(W.zipfian(42, 500, 1000, 2.0)).size;
    assert.ok(highAlpha < lowAlpha, `high alpha (${highAlpha}) should have fewer distinct keys than low alpha (${lowAlpha})`);
  });

  test('all keys are within key space', () => {
    const keys = W.zipfian(42, 1000, 50, 1.0);
    keys.forEach((k) => {
      const idx = Number(k.replace('key:', ''));
      assert.ok(idx >= 0 && idx < 50, k + ' in range');
    });
  });

  test('alpha=0 approximates uniform distribution', () => {
    const keys = W.zipfian(42, 5000, 100, 0);
    const counts = {};
    keys.forEach((k) => { counts[k] = (counts[k] || 0) + 1; });
    const values = Object.values(counts);
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    const maxDeviation = Math.max(...values.map((v) => Math.abs(v - avg) / avg));
    // Uniform: no key should deviate more than 3x from the mean
    assert.ok(maxDeviation < 3, 'max deviation ' + maxDeviation.toFixed(2));
  });
});

// ---------------------------------------------------------------------------
// Full-table scan workload tests
// ---------------------------------------------------------------------------

describe('Full-table scan workload', () => {
  test('generates requested number of keys', () => {
    const keys = W.fullTableScan(42, 1000, 500, 50, 200);
    assert.strictEqual(keys.length, 1000);
  });

  test('deterministic', () => {
    const a = W.fullTableScan(42, 1000, 500, 50, 200);
    const b = W.fullTableScan(42, 1000, 500, 50, 200);
    assert.deepStrictEqual(a, b);
  });

  test('contains both hot and scan keys', () => {
    const keys = W.fullTableScan(42, 2000, 500, 50, 200);
    const hasHot = keys.some((k) => k.startsWith('hot:'));
    const hasScan = keys.some((k) => k.startsWith('row:'));
    assert.ok(hasHot, 'has hot keys');
    assert.ok(hasScan, 'has scan keys');
  });

  test('LRU collapses on scan-heavy trace (hit rate < 30%)', () => {
    const trace = W.fullTableScan(42, 5000, 5000, 50, 300);
    const sim = CacheSim.runPolicy('LRU', 100, trace);
    assert.ok(sim.hitRate < 0.30, 'LRU hitRate=' + sim.hitRate.toFixed(3) + ' should be < 0.30 on scan');
  });

  test('ARC resists scan better than LRU', () => {
    const trace = W.fullTableScan(42, 5000, 5000, 50, 300);
    const lru = CacheSim.runPolicy('LRU', 100, trace);
    const arc = CacheSim.runPolicy('ARC', 100, trace);
    assert.ok(arc.hitRate > lru.hitRate, `ARC (${arc.hitRate.toFixed(3)}) > LRU (${lru.hitRate.toFixed(3)})`);
  });

  test('S3-FIFO resists scan better than LRU', () => {
    const trace = W.fullTableScan(42, 5000, 5000, 50, 300);
    const lru = CacheSim.runPolicy('LRU', 100, trace);
    const s3 = CacheSim.runPolicy('S3-FIFO', 100, trace);
    assert.ok(s3.hitRate > lru.hitRate, `S3-FIFO (${s3.hitRate.toFixed(3)}) > LRU (${lru.hitRate.toFixed(3)})`);
  });
});

// ---------------------------------------------------------------------------
// Shifting hotspot workload tests
// ---------------------------------------------------------------------------

describe('Shifting hotspot workload', () => {
  test('generates requested number of keys', () => {
    const keys = W.shiftingHotspot(42, 1000, 500, 50);
    assert.strictEqual(keys.length, 1000);
  });

  test('deterministic', () => {
    const a = W.shiftingHotspot(42, 1000, 500, 50);
    const b = W.shiftingHotspot(42, 1000, 500, 50);
    assert.deepStrictEqual(a, b);
  });

  test('hot keys shift mid-trace (phase change detectable)', () => {
    const keys = W.shiftingHotspot(42, 2000, 1000, 100);
    const firstHalf = keys.slice(0, 1000);
    const secondHalf = keys.slice(1000);
    // Extract numeric parts of hot keys in each half
    const firstHot = new Set(firstHalf.filter((k) => k.startsWith('k:')).map((k) => Number(k.slice(2))));
    const secondHot = new Set(secondHalf.filter((k) => k.startsWith('k:')).map((k) => Number(k.slice(2))));
    // The hot regions should be mostly disjoint (phase 0: 0-500, phase 1: 500-1000)
    const firstMin = Math.min(...firstHot);
    const secondMin = Math.min(...secondHot);
    assert.ok(secondMin > firstMin, 'hotspot shifted upward');
  });
});

// ---------------------------------------------------------------------------
// Stampede workload tests
// ---------------------------------------------------------------------------

describe('Stampede workload', () => {
  test('generates requested number of keys', () => {
    const keys = W.stampede(42, 1000, 500, 80, 300);
    assert.strictEqual(keys.length, 1000);
  });

  test('deterministic', () => {
    const a = W.stampede(42, 1000, 500, 80, 300);
    const b = W.stampede(42, 1000, 500, 80, 300);
    assert.deepStrictEqual(a, b);
  });

  test('has periodic burst pattern (stampede windows)', () => {
    const keys = W.stampede(42, 900, 500, 80, 300);
    // First 80 keys of each 300-key cycle should be the sequential hot burst
    assert.strictEqual(keys[0], 'hot:0');
    assert.strictEqual(keys[1], 'hot:1');
    assert.strictEqual(keys[300], 'hot:0'); // next cycle starts with burst again
    assert.strictEqual(keys[301], 'hot:1');
  });
});

// ---------------------------------------------------------------------------
// Custom trace parsing tests
// ---------------------------------------------------------------------------

describe('Custom trace parsing', () => {
  test('parses one key per line', () => {
    const keys = W.parseCustomTrace('user:1\nuser:2\nuser:1');
    assert.deepStrictEqual(keys, ['user:1', 'user:2', 'user:1']);
  });

  test('parses CSV on one line', () => {
    const keys = W.parseCustomTrace('a,b,c,a');
    assert.deepStrictEqual(keys, ['a', 'b', 'c', 'a']);
  });

  test('parses Redis-style GET logs', () => {
    const keys = W.parseCustomTrace('GET user:42\nGET product:99\nSET user:42 "value"');
    assert.deepStrictEqual(keys, ['user:42', 'product:99', 'user:42']);
  });

  test('parses mixed whitespace-separated tokens', () => {
    const keys = W.parseCustomTrace('key1 key2  key3');
    assert.deepStrictEqual(keys, ['key1', 'key2', 'key3']);
  });

  test('skips empty lines', () => {
    const keys = W.parseCustomTrace('a\n\n\nb\n');
    assert.deepStrictEqual(keys, ['a', 'b']);
  });

  test('handles empty input', () => {
    assert.deepStrictEqual(W.parseCustomTrace(''), []);
    assert.deepStrictEqual(W.parseCustomTrace(null), []);
    assert.deepStrictEqual(W.parseCustomTrace(undefined), []);
  });

  test('handles CRLF line endings', () => {
    const keys = W.parseCustomTrace('a\r\nb\r\nc');
    assert.deepStrictEqual(keys, ['a', 'b', 'c']);
  });

  test('preserves raw tokens like WARN and INFO in plain delimited input', () => {
    // Commands are only recognized at the start of a line. On plain delimited
    // lines, every token is preserved verbatim, including WARN, INFO, GET, SET.
    const keys = W.parseCustomTrace('WARN,foo,INFO');
    assert.deepStrictEqual(keys, ['WARN', 'foo', 'INFO']);
  });

  test('preserves log-level tokens on non-command lines', () => {
    // INFO and ERROR are not commands; lines not starting with a command keep
    // all tokens including GET/SET used as data.
    const keys = W.parseCustomTrace('INFO GET user:1\nERROR GET user:2');
    assert.deepStrictEqual(keys, ['INFO', 'GET', 'user:1', 'ERROR', 'GET', 'user:2']);
  });

  test('rejects quoted CSV fields with a clear error', () => {
    assert.throws(
      () => W.parseCustomTrace('"foo,bar","baz,qux"'),
      /Quoted CSV fields are not supported/
    );
    assert.throws(
      () => W.parseCustomTrace('user:1,"quoted key"'),
      /Quoted CSV fields are not supported/
    );
  });

  test('allows quotes in command-line values (SET key "value")', () => {
    // Command lines extract only the key; values may contain quotes.
    const keys = W.parseCustomTrace('SET user:42 "hello world"');
    assert.deepStrictEqual(keys, ['user:42']);
  });
});

// ---------------------------------------------------------------------------
// Workload registry tests
// ---------------------------------------------------------------------------

describe('Workload registry', () => {
  test('has all 5 workload types', () => {
    assert.strictEqual(W.workloadNames.length, 5);
    ['zipfian', 'fullTableScan', 'shiftingHotspot', 'stampede', 'custom'].forEach((n) => {
      assert.ok(W.workloadNames.includes(n), n);
    });
  });

  test('each workload has label, description, params, generate', () => {
    W.workloadNames.forEach((n) => {
      const w = W.workloads[n];
      assert.ok(w.label, n + ' label');
      assert.ok(w.description, n + ' description');
      assert.ok(Array.isArray(w.params), n + ' params');
      assert.strictEqual(typeof w.generate, 'function', n + ' generate');
    });
  });

  test('generate via registry matches direct call', () => {
    const direct = W.zipfian(42, 500, 100, 1.0);
    const viaRegistry = W.workloads.zipfian.generate({ seed: 42, n: 500, keySpace: 100, alpha: 1.0 });
    assert.deepStrictEqual(direct, viaRegistry);
  });
});

// ---------------------------------------------------------------------------
// Simulation engine tests
// ---------------------------------------------------------------------------

describe('Simulation engine', () => {
  const trace = W.zipfian(42, 2000, 500, 1.0);

  test('runPolicy returns all required metric fields', () => {
    const r = CacheSim.runPolicy('LRU', 100, trace);
    ['policy', 'capacity', 'totalAccesses', 'hits', 'misses', 'evictions', 'ghostHits',
     'hitRate', 'missRate', 'p50LatencyMs', 'p95LatencyMs', 'avgLatencyMs',
     'costSavedMs', 'originReadsAvoided', 'bytesSaved', 'timeline', 'topKeys',
     'distinctKeys', 'finalStats', 'costModel'].forEach((f) => {
      assert.ok(f in r, 'field: ' + f);
    });
  });

  test('hits + misses = totalAccesses', () => {
    CachePolicies.policyNames.forEach((name) => {
      const r = CacheSim.runPolicy(name, 100, trace);
      assert.strictEqual(r.hits + r.misses, r.totalAccesses, name);
    });
  });

  test('hitRate + missRate = 1', () => {
    CachePolicies.policyNames.forEach((name) => {
      const r = CacheSim.runPolicy(name, 100, trace);
      assert.ok(Math.abs(r.hitRate + r.missRate - 1) < 1e-9, name);
    });
  });

  test('hitRate matches finalStats.hitRate', () => {
    CachePolicies.policyNames.forEach((name) => {
      const r = CacheSim.runPolicy(name, 100, trace);
      assert.ok(Math.abs(r.hitRate - r.finalStats.hitRate) < 1e-9, name);
    });
  });

  test('larger capacity never decreases hit rate (MRC monotonicity, per policy)', () => {
    const smallTrace = W.zipfian(42, 3000, 500, 1.0);
    CachePolicies.policyNames.forEach((name) => {
      const r50 = CacheSim.runPolicy(name, 50, smallTrace);
      const r200 = CacheSim.runPolicy(name, 200, smallTrace);
      const r800 = CacheSim.runPolicy(name, 800, smallTrace);
      assert.ok(r200.hitRate >= r50.hitRate - 1e-9, `${name}: 200>=50 (${r200.hitRate} vs ${r50.hitRate})`);
      assert.ok(r800.hitRate >= r200.hitRate - 1e-9, `${name}: 800>=200 (${r800.hitRate} vs ${r200.hitRate})`);
    });
  });

  test('capacity >= distinct keys gives 100% hit rate after warmup', () => {
    const smallTrace = W.zipfian(42, 2000, 50, 1.0); // only 50 distinct keys
    CachePolicies.policyNames.forEach((name) => {
      const r = CacheSim.runPolicy(name, 100, smallTrace); // capacity 100 > 50 distinct
      // After warmup (first 50 misses), everything hits
      assert.ok(r.hitRate > 0.95, `${name}: hitRate=${r.hitRate.toFixed(4)} > 0.95`);
    });
  });

  test('p95 latency is one of the two cost model values', () => {
    const r = CacheSim.runPolicy('LRU', 100, trace);
    const allowed = [CacheSim.COST_MODEL.cacheHitMs, CacheSim.COST_MODEL.originReadMs];
    assert.ok(allowed.includes(r.p95LatencyMs), 'p95=' + r.p95LatencyMs);
  });

  test('p95 >= p50 always', () => {
    CachePolicies.policyNames.forEach((name) => {
      const r = CacheSim.runPolicy(name, 100, trace);
      assert.ok(r.p95LatencyMs >= r.p50LatencyMs, name);
    });
  });

  test('costSavedMs = hits * (originReadMs - cacheHitMs)', () => {
    const r = CacheSim.runPolicy('LRU', 100, trace);
    const expected = r.hits * (CacheSim.COST_MODEL.originReadMs - CacheSim.COST_MODEL.cacheHitMs);
    assert.ok(Math.abs(r.costSavedMs - expected) < 1e-6);
  });

  test('bytesSaved = hits * originByteCost', () => {
    const r = CacheSim.runPolicy('LRU', 100, trace);
    assert.strictEqual(r.bytesSaved, r.hits * CacheSim.COST_MODEL.originByteCost);
  });

  test('originReadsAvoided = hits', () => {
    const r = CacheSim.runPolicy('LRU', 100, trace);
    assert.strictEqual(r.originReadsAvoided, r.hits);
  });

  test('timeline has correct number of windows', () => {
    const r = CacheSim.runPolicy('LRU', 100, trace, { timelineWindows: 20 });
    assert.strictEqual(r.timeline.length, 20);
  });

  test('timeline hit rates are in [0, 1]', () => {
    const r = CacheSim.runPolicy('LRU', 100, trace, { timelineWindows: 20 });
    r.timeline.forEach((w) => {
      assert.ok(w.hitRate >= 0 && w.hitRate <= 1);
    });
  });

  test('timeline total counts sum to trace length', () => {
    const r = CacheSim.runPolicy('LRU', 100, trace, { timelineWindows: 20 });
    const sum = r.timeline.reduce((a, w) => a + w.total, 0);
    assert.strictEqual(sum, trace.length);
  });

  test('topKeys are sorted by count descending', () => {
    const r = CacheSim.runPolicy('LRU', 100, trace);
    for (let i = 1; i < r.topKeys.length; i++) {
      assert.ok(r.topKeys[i - 1].count >= r.topKeys[i].count);
    }
  });

  test('runAll returns one result per policy', () => {
    const results = CacheSim.runAll(CachePolicies.policyNames, 100, trace);
    assert.strictEqual(results.length, 6);
    results.forEach((r, i) => {
      assert.strictEqual(r.policy, CachePolicies.policyNames[i]);
    });
  });

  test('computeMRC returns entry per capacity', () => {
    const caps = [10, 50, 100, 200];
    const mrc = CacheSim.computeMRC('LRU', trace, caps);
    assert.strictEqual(mrc.length, 4);
    mrc.forEach((m, i) => {
      assert.strictEqual(m.capacity, caps[i]);
      assert.ok(m.hitRate >= 0 && m.hitRate <= 1);
    });
  });

  test('computeAllMRCs returns data for all policies', () => {
    const caps = [10, 100, 500];
    const all = CacheSim.computeAllMRCs(CachePolicies.policyNames, trace, caps);
    CachePolicies.policyNames.forEach((name) => {
      assert.ok(all[name], name);
      assert.strictEqual(all[name].length, 3);
    });
  });

  test('MRC is monotonically non-decreasing for LRU on Zipfian', () => {
    const caps = [10, 25, 50, 100, 200, 400];
    const mrc = CacheSim.computeMRC('LRU', trace, caps);
    for (let i = 1; i < mrc.length; i++) {
      assert.ok(mrc[i].hitRate >= mrc[i - 1].hitRate - 1e-9,
        `MRC not monotonic at cap ${caps[i]}: ${mrc[i - 1].hitRate} -> ${mrc[i].hitRate}`);
    }
  });

  test('empty trace produces zeroed metrics without crashing', () => {
    const r = CacheSim.runPolicy('LRU', 100, []);
    assert.strictEqual(r.totalAccesses, 0);
    assert.strictEqual(r.hitRate, 0);
    assert.strictEqual(r.hits, 0);
    assert.strictEqual(r.misses, 0);
  });

  test('simulation is fully deterministic', () => {
    const run = () => CacheSim.runPolicy('ARC', 100, trace);
    const a = run();
    const b = run();
    assert.strictEqual(a.hitRate, b.hitRate);
    assert.strictEqual(a.hits, b.hits);
    assert.strictEqual(a.evictions, b.evictions);
    assert.strictEqual(a.ghostHits, b.ghostHits);
    assert.deepStrictEqual(a.timeline, b.timeline);
  });

  test('ARC records ghost hits on scan workload', () => {
    const scanTrace = W.fullTableScan(42, 3000, 3000, 50, 200);
    const r = CacheSim.runPolicy('ARC', 50, scanTrace);
    assert.ok(r.ghostHits > 0, 'ARC should record ghost hits on scan workload');
  });

  test('S3-FIFO records ghost hits on scan workload', () => {
    const scanTrace = W.fullTableScan(42, 3000, 3000, 50, 200);
    const r = CacheSim.runPolicy('S3-FIFO', 50, scanTrace);
    assert.ok(r.ghostHits > 0, 'S3-FIFO should record ghost hits on scan workload');
  });

  test('LRU records zero ghost hits (no ghost list)', () => {
    const r = CacheSim.runPolicy('LRU', 100, trace);
    assert.strictEqual(r.ghostHits, 0);
  });
});

// ---------------------------------------------------------------------------
// Zero external URL test (static scan of source files)
// ---------------------------------------------------------------------------

describe('Zero external URLs', () => {
  test('no http(s) URLs in core source files (except SVG namespace)', () => {
    const fs = require('fs');
    const path = require('path');
    const files = ['src/policies.js', 'src/workloads.js', 'src/simulate.js'];
    const allowed = /http:\/\/www\.w3\.org\/2000\/svg/;
    files.forEach((f) => {
      const content = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
      const matches = content.match(/https?:\/\/[^\s"'<>)]+/g) || [];
      matches.forEach((url) => {
        assert.ok(allowed.test(url), `${f}: unexpected URL ${url}`);
      });
    });
  });
});
