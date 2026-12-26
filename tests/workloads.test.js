'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const W = require('../src/workloads.js');

// ---------------------------------------------------------------------------
// mulberry32 PRNG
// ---------------------------------------------------------------------------

describe('mulberry32 PRNG', () => {
  test('same seed produces same sequence', () => {
    const r1 = W.mulberry32(42);
    const r2 = W.mulberry32(42);
    const s1 = Array.from({ length: 10 }, () => r1());
    const s2 = Array.from({ length: 10 }, () => r2());
    assert.deepStrictEqual(s1, s2);
  });

  test('different seeds produce different sequences', () => {
    const r1 = W.mulberry32(1);
    const r2 = W.mulberry32(2);
    const s1 = Array.from({ length: 10 }, () => r1());
    const s2 = Array.from({ length: 10 }, () => r2());
    assert.notDeepStrictEqual(s1, s2);
  });

  test('output is always in [0, 1)', () => {
    const r = W.mulberry32(123);
    for (let i = 0; i < 1000; i++) {
      const v = r();
      assert.ok(v >= 0 && v < 1, 'value ' + v + ' out of [0,1)');
    }
  });

  test('seed 0 works', () => {
    const r = W.mulberry32(0);
    const v = r();
    assert.ok(v >= 0 && v < 1);
  });
});

// ---------------------------------------------------------------------------
// Zipfian generator
// ---------------------------------------------------------------------------

describe('zipfian workload', () => {
  test('generates exactly n keys', () => {
    const keys = W.zipfian(42, 500, 100, 1.0);
    assert.strictEqual(keys.length, 500);
  });

  test('deterministic: same seed + params = same trace', () => {
    const a = W.zipfian(42, 200, 50, 1.0);
    const b = W.zipfian(42, 200, 50, 1.0);
    assert.deepStrictEqual(a, b);
  });

  test('different seeds produce different traces', () => {
    const a = W.zipfian(1, 200, 50, 1.0);
    const b = W.zipfian(2, 200, 50, 1.0);
    assert.notDeepStrictEqual(a, b);
  });

  test('all keys have the expected prefix', () => {
    const keys = W.zipfian(42, 100, 50, 1.0);
    for (const k of keys) {
      assert.ok(k.startsWith('key:'), 'unexpected key: ' + k);
    }
  });

  test('higher alpha means more skew (fewer distinct keys accessed)', () => {
    const flat = new Set(W.zipfian(42, 5000, 500, 0.1));
    const skewed = new Set(W.zipfian(42, 5000, 500, 2.0));
    assert.ok(skewed.size < flat.size, 'alpha=2 should access fewer distinct keys than alpha=0.1');
  });

  test('most frequent key dominates with high alpha', () => {
    const keys = W.zipfian(42, 5000, 100, 2.5);
    const counts = {};
    for (const k of keys) counts[k] = (counts[k] || 0) + 1;
    const sorted = Object.values(counts).sort((a, b) => b - a);
    // Top key should have significantly more accesses than median
    assert.ok(sorted[0] > sorted[Math.floor(sorted.length / 2)] * 2);
  });

  test('default parameters work', () => {
    const keys = W.zipfian(42);
    assert.strictEqual(keys.length, 10000);
  });

  test('alpha=0 via registry produces uniform distribution, not alpha=1.0 (regression)', () => {
    // Regression: the workload registry used `params.alpha || 1.0`, which
    // silently converted an explicit alpha=0 into 1.0. With alpha=0 the
    // Zipf distribution is uniform (1/i^0 = 1 for all i).
    const uniform = W.workloads.zipfian.generate({ seed: 42, n: 5000, keySpace: 100, alpha: 0 });
    const skewed = W.workloads.zipfian.generate({ seed: 42, n: 5000, keySpace: 100, alpha: 1.0 });

    // alpha=0 must differ from alpha=1.0 (proves 0 was not replaced by 1.0)
    assert.notDeepStrictEqual(uniform, skewed, 'alpha=0 must not be silently treated as alpha=1.0');

    // Compare frequency distribution shape. With alpha=0 (uniform), the most
    // frequent key should have a count close to the mean (5000/100 = 50).
    // With alpha=1.0, key:0 dominates with a much higher count.
    function maxCount(keys) {
      const counts = {};
      for (const k of keys) counts[k] = (counts[k] || 0) + 1;
      return Math.max(...Object.values(counts));
    }
    const uniformMax = maxCount(uniform);
    const skewedMax = maxCount(skewed);
    // Uniform: max count should be close to mean (50). Allow up to 2x mean.
    assert.ok(
      uniformMax < 100,
      `alpha=0 uniform: max key count ${uniformMax} should be near mean (50), well under 100`
    );
    // Skewed: key:0 should dominate with a much higher count
    assert.ok(
      skewedMax > uniformMax * 2,
      `alpha=1.0 skewed: max key count ${skewedMax} should be >2x uniform max ${uniformMax}`
    );
  });
});

// ---------------------------------------------------------------------------
// Full-table scan generator
// ---------------------------------------------------------------------------

describe('fullTableScan workload', () => {
  test('generates exactly n keys', () => {
    const keys = W.fullTableScan(42, 1000, 500, 50, 200);
    assert.strictEqual(keys.length, 1000);
  });

  test('deterministic', () => {
    const a = W.fullTableScan(42, 500, 200, 20, 100);
    const b = W.fullTableScan(42, 500, 200, 20, 100);
    assert.deepStrictEqual(a, b);
  });

  test('contains both hot and row keys', () => {
    const keys = W.fullTableScan(42, 2000, 500, 50, 200);
    const hasHot = keys.some((k) => k.startsWith('hot:'));
    const hasRow = keys.some((k) => k.startsWith('row:'));
    assert.ok(hasHot, 'should contain hot keys');
    assert.ok(hasRow, 'should contain row keys');
  });

  test('scan keys are sequential (row:N with increasing N)', () => {
    const keys = W.fullTableScan(42, 2000, 5000, 50, 500);
    const scanKeys = keys.filter((k) => k.startsWith('row:'));
    assert.ok(scanKeys.length > 0);
    // At least some sequential runs should exist
    let sequentialPairs = 0;
    for (let i = 1; i < scanKeys.length; i++) {
      const prev = parseInt(scanKeys[i - 1].slice(4), 10);
      const curr = parseInt(scanKeys[i].slice(4), 10);
      if (curr === prev + 1) sequentialPairs++;
    }
    assert.ok(sequentialPairs > 0, 'should have sequential scan patterns');
  });

  test('default parameters work', () => {
    const keys = W.fullTableScan(42);
    assert.strictEqual(keys.length, 10000);
  });

  test('scanInterval is clamped to >= 250 so hot keys stay active after scan bursts', () => {
    const keys = W.fullTableScan(42, 1000, 5000, 50, 100);
    const tail = keys.slice(450);
    assert.ok(tail.some((k) => k.startsWith('hot:')), 'hot keys must remain active between 200-op scan bursts');
    const scanParam = W.workloads.fullTableScan.params.find((p) => p.name === 'scanInterval');
    assert.strictEqual(scanParam.min, 250);
  });
});

// ---------------------------------------------------------------------------
// Shifting hotspot generator
// ---------------------------------------------------------------------------

describe('shiftingHotspot workload', () => {
  test('generates exactly n keys', () => {
    const keys = W.shiftingHotspot(42, 1000, 500, 50);
    assert.strictEqual(keys.length, 1000);
  });

  test('deterministic', () => {
    const a = W.shiftingHotspot(42, 500, 200, 20);
    const b = W.shiftingHotspot(42, 500, 200, 20);
    assert.deepStrictEqual(a, b);
  });

  test('hot keys shift to a disjoint range in second half', () => {
    const n = 2000;
    const keySpace = 1000;
    const hotSize = 50;
    const keys = W.shiftingHotspot(42, n, keySpace, hotSize);
    const midpoint = Math.floor(n / 2);

    const firstHalf = new Set(keys.slice(0, midpoint).map((k) => parseInt(k.slice(2), 10)));
    const secondHalf = new Set(keys.slice(midpoint).map((k) => parseInt(k.slice(2), 10)));

    // First half hot keys should be in [0, hotSize)
    // Second half hot keys should be in [keySpace/2, keySpace/2 + hotSize)
    const half = Math.floor(keySpace / 2);
    const firstHot = [...firstHalf].filter((k) => k < hotSize);
    const secondHot = [...secondHalf].filter((k) => k >= half && k < half + hotSize);

    assert.ok(firstHot.length > 0, 'first half should have hot keys in low range');
    assert.ok(secondHot.length > 0, 'second half should have hot keys in high range');
  });

  test('default parameters work', () => {
    const keys = W.shiftingHotspot(42);
    assert.strictEqual(keys.length, 10000);
  });
});

// ---------------------------------------------------------------------------
// Stampede / thundering herd generator
// ---------------------------------------------------------------------------

describe('stampede workload', () => {
  test('generates exactly n keys', () => {
    const keys = W.stampede(42, 1000, 500, 80, 300);
    assert.strictEqual(keys.length, 1000);
  });

  test('deterministic', () => {
    const a = W.stampede(42, 500, 200, 40, 100);
    const b = W.stampede(42, 500, 200, 40, 100);
    assert.deepStrictEqual(a, b);
  });

  test('has periodic burst pattern (hot:0, hot:1, ... at cycle boundaries)', () => {
    const keys = W.stampede(42, 600, 500, 80, 300);
    // At position 0, 300, 600... we expect hot:0, hot:1, hot:2... (burst)
    assert.strictEqual(keys[0], 'hot:0');
    assert.strictEqual(keys[1], 'hot:1');
    assert.strictEqual(keys[300], 'hot:0');
    assert.strictEqual(keys[301], 'hot:1');
  });

  test('contains both hot and cold keys', () => {
    const keys = W.stampede(42, 2000, 500, 80, 300);
    const hasHot = keys.some((k) => k.startsWith('hot:'));
    const hasCold = keys.some((k) => k.startsWith('cold:'));
    assert.ok(hasHot);
    assert.ok(hasCold);
  });

  test('default parameters work', () => {
    const keys = W.stampede(42);
    assert.strictEqual(keys.length, 10000);
  });
});

// ---------------------------------------------------------------------------
// Custom trace parsing
// ---------------------------------------------------------------------------

describe('parseCustomTrace', () => {
  test('parses one key per line', () => {
    const keys = W.parseCustomTrace('user:42\nproduct:99\nuser:42');
    assert.deepStrictEqual(keys, ['user:42', 'product:99', 'user:42']);
  });

  test('parses CSV on one line', () => {
    const keys = W.parseCustomTrace('user:42,product:99,user:42');
    assert.deepStrictEqual(keys, ['user:42', 'product:99', 'user:42']);
  });

  test('parses Redis-style GET logs', () => {
    const keys = W.parseCustomTrace('GET user:42\nGET product:99\nGET user:42');
    assert.deepStrictEqual(keys, ['user:42', 'product:99', 'user:42']);
  });

  test('parses Redis-style SET logs (extracts key, not value)', () => {
    const keys = W.parseCustomTrace('SET user:42 "hello world"');
    assert.deepStrictEqual(keys, ['user:42']);
  });

  test('parses mixed formats', () => {
    const keys = W.parseCustomTrace('GET user:42\nproduct:99,session:abc\nDEL old:key');
    assert.deepStrictEqual(keys, ['user:42', 'product:99', 'session:abc', 'old:key']);
  });

  test('handles empty string', () => {
    assert.deepStrictEqual(W.parseCustomTrace(''), []);
  });

  test('handles null/undefined', () => {
    assert.deepStrictEqual(W.parseCustomTrace(null), []);
    assert.deepStrictEqual(W.parseCustomTrace(undefined), []);
  });

  test('handles whitespace-only input', () => {
    assert.deepStrictEqual(W.parseCustomTrace('   \n\n  \t  '), []);
  });

  test('handles CRLF line endings', () => {
    const keys = W.parseCustomTrace('user:42\r\nproduct:99\r\n');
    assert.deepStrictEqual(keys, ['user:42', 'product:99']);
  });

  test('skips blank lines', () => {
    const keys = W.parseCustomTrace('user:42\n\n\nproduct:99\n');
    assert.deepStrictEqual(keys, ['user:42', 'product:99']);
  });

  test('handles whitespace-separated tokens', () => {
    const keys = W.parseCustomTrace('user:42 product:99 session:abc');
    assert.deepStrictEqual(keys, ['user:42', 'product:99', 'session:abc']);
  });

  test('case-insensitive Redis commands', () => {
    const keys = W.parseCustomTrace('get user:42\nGet product:99\nGET session:1');
    assert.deepStrictEqual(keys, ['user:42', 'product:99', 'session:1']);
  });

  test('preserves WARN, foo, INFO as three distinct tokens (regression)', () => {
    // Regression: the old parser filtered out WARN/INFO/ERROR/DEBUG tokens
    // anywhere in the input, so "WARN,foo,INFO" yielded only ["foo"].
    // Commands are now recognized only at the start of a line; all other
    // tokens are preserved verbatim.
    const keys = W.parseCustomTrace('WARN,foo,INFO');
    assert.deepStrictEqual(keys, ['WARN', 'foo', 'INFO']);
  });

  test('rejects quoted CSV with a clear error message', () => {
    assert.throws(
      () => W.parseCustomTrace('"foo,bar","baz"'),
      /Quoted CSV fields are not supported/
    );
  });

  test('SET command with quoted value still extracts key correctly', () => {
    const keys = W.parseCustomTrace('SET user:42 "hello world"');
    assert.deepStrictEqual(keys, ['user:42']);
  });
});

// ---------------------------------------------------------------------------
// Workload registry
// ---------------------------------------------------------------------------

describe('workload registry', () => {
  test('all five workloads are registered', () => {
    assert.strictEqual(W.workloadNames.length, 5);
    assert.deepStrictEqual(W.workloadNames, [
      'zipfian', 'fullTableScan', 'shiftingHotspot', 'stampede', 'custom',
    ]);
  });

  test('each workload has label, description, params, and generate', () => {
    for (const name of W.workloadNames) {
      const w = W.workloads[name];
      assert.strictEqual(typeof w.label, 'string', name + '.label');
      assert.strictEqual(typeof w.description, 'string', name + '.description');
      assert.ok(Array.isArray(w.params), name + '.params');
      assert.strictEqual(typeof w.generate, 'function', name + '.generate');
    }
  });

  test('each workload generate() returns an array', () => {
    for (const name of W.workloadNames) {
      if (name === 'custom') continue; // custom needs text param
      const result = W.workloads[name].generate({});
      assert.ok(Array.isArray(result), name + ' should return array');
      assert.ok(result.length > 0, name + ' should return non-empty array');
    }
  });

  test('custom workload generate() parses text param', () => {
    const result = W.workloads.custom.generate({ text: 'GET a\nGET b\nGET a' });
    assert.deepStrictEqual(result, ['a', 'b', 'a']);
  });

  test('workload generate() respects params', () => {
    const result = W.workloads.zipfian.generate({ seed: 42, n: 500, keySpace: 100, alpha: 1.0 });
    assert.strictEqual(result.length, 500);
  });
});
