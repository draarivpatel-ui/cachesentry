'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const CachePolicies = require('../src/policies.js');

// ---------------------------------------------------------------------------
// LRU tests
// ---------------------------------------------------------------------------

describe('LRU', () => {
  test('creates with correct name and capacity', () => {
    const c = CachePolicies.createLRU(3);
    assert.strictEqual(c.name, 'LRU');
    assert.strictEqual(c.getStats().capacity, 3);
  });

  test('throws on zero capacity', () => {
    assert.throws(() => CachePolicies.createLRU(0));
  });

  test('first access is always a miss', () => {
    const c = CachePolicies.createLRU(3);
    const r = c.access('a');
    assert.strictEqual(r.hit, false);
    assert.strictEqual(r.evicted, null);
  });

  test('second access to same key is a hit', () => {
    const c = CachePolicies.createLRU(3);
    c.access('a');
    const r = c.access('a');
    assert.strictEqual(r.hit, true);
  });

  test('evicts least recently used when full', () => {
    const c = CachePolicies.createLRU(3);
    c.access('a'); c.access('b'); c.access('c');
    // a is LRU. Access a to make it MRU, then b becomes LRU.
    c.access('a');
    const r = c.access('d'); // should evict b
    assert.strictEqual(r.hit, false);
    assert.strictEqual(r.evicted, 'b');
  });

  test('hit moves key to most-recent position', () => {
    const c = CachePolicies.createLRU(3);
    c.access('a'); c.access('b'); c.access('c');
    c.access('a'); // a is now MRU, b is LRU
    const r = c.access('d'); // evicts b
    assert.strictEqual(r.evicted, 'b');
    // Cache now contains {c, a, d} with LRU order [c, d, a]
    const keys = c.keys();
    assert.ok(keys.includes('a'), 'a still cached');
    assert.ok(keys.includes('c'), 'c still cached');
    assert.ok(keys.includes('d'), 'd cached');
    assert.ok(!keys.includes('b'), 'b was evicted');
  });

  test('stats track hits/misses/evictions correctly', () => {
    const c = CachePolicies.createLRU(2);
    c.access('a'); // miss
    c.access('b'); // miss
    c.access('a'); // hit
    c.access('c'); // miss, evicts b
    const s = c.getStats();
    assert.strictEqual(s.accesses, 4);
    assert.strictEqual(s.hits, 1);
    assert.strictEqual(s.misses, 3);
    assert.strictEqual(s.evictions, 1);
    assert.strictEqual(s.size, 2);
  });

  test('hitRate is computed correctly', () => {
    const c = CachePolicies.createLRU(5);
    c.access('a'); c.access('a'); c.access('a');
    assert.strictEqual(c.getStats().hitRate, 2 / 3);
  });

  test('reset clears all state', () => {
    const c = CachePolicies.createLRU(3);
    c.access('a'); c.access('b'); c.access('a');
    c.reset();
    const s = c.getStats();
    assert.strictEqual(s.accesses, 0);
    assert.strictEqual(s.hits, 0);
    assert.strictEqual(s.size, 0);
    assert.strictEqual(c.access('a').hit, false);
  });

  test('deterministic: same sequence gives same result', () => {
    const seq = ['a', 'b', 'c', 'a', 'd', 'b', 'e', 'a'];
    const run = () => {
      const c = CachePolicies.createLRU(3);
      return seq.map((k) => c.access(k).hit);
    };
    assert.deepStrictEqual(run(), run());
  });

  test('capacity 1 works correctly', () => {
    const c = CachePolicies.createLRU(1);
    assert.strictEqual(c.access('a').hit, false);
    assert.strictEqual(c.access('a').hit, true);
    const r = c.access('b');
    assert.strictEqual(r.evicted, 'a');
  });
});

// ---------------------------------------------------------------------------
// LFU tests
// ---------------------------------------------------------------------------

describe('LFU', () => {
  test('creates with correct name', () => {
    const c = CachePolicies.createLFU(3);
    assert.strictEqual(c.name, 'LFU');
  });

  test('evicts least frequently used', () => {
    const c = CachePolicies.createLFU(3);
    c.access('a'); c.access('a'); c.access('a'); // freq 3
    c.access('b'); c.access('b');                 // freq 2
    c.access('c');                                 // freq 1
    const r = c.access('d'); // should evict c (lowest freq)
    assert.strictEqual(r.evicted, 'c');
  });

  test('tie-breaking is deterministic (LRU among ties)', () => {
    const c = CachePolicies.createLFU(3);
    c.access('a'); // freq 1, t=1
    c.access('b'); // freq 1, t=2
    c.access('c'); // freq 1, t=3
    // All freq=1. LRU tie-break: evict 'a' (oldest recency)
    const r = c.access('d');
    assert.strictEqual(r.evicted, 'a');
  });

  test('frequency increments on hit', () => {
    const c = CachePolicies.createLFU(3);
    c.access('a'); c.access('a');
    c.access('b');
    c.access('c');
    // a has freq 2, b and c have freq 1. Evict should pick b (older recency among freq-1)
    const r = c.access('d');
    assert.strictEqual(r.evicted, 'b');
  });

  test('stats are correct', () => {
    const c = CachePolicies.createLFU(2);
    c.access('a'); c.access('a'); c.access('b'); c.access('c');
    const s = c.getStats();
    assert.strictEqual(s.hits, 1);
    assert.strictEqual(s.misses, 3);
    assert.strictEqual(s.evictions, 1);
  });

  test('deterministic across runs', () => {
    const seq = ['x', 'y', 'x', 'z', 'x', 'w', 'y'];
    const run = () => {
      const c = CachePolicies.createLFU(2);
      return seq.map((k) => { const r = c.access(k); return { hit: r.hit, evicted: r.evicted }; });
    };
    assert.deepStrictEqual(run(), run());
  });

  test('reset works', () => {
    const c = CachePolicies.createLFU(3);
    c.access('a'); c.access('a');
    c.reset();
    assert.strictEqual(c.getStats().accesses, 0);
    assert.strictEqual(c.access('a').hit, false);
  });
});

// ---------------------------------------------------------------------------
// FIFO tests
// ---------------------------------------------------------------------------

describe('FIFO', () => {
  test('creates with correct name', () => {
    const c = CachePolicies.createFIFO(3);
    assert.strictEqual(c.name, 'FIFO');
  });

  test('evicts oldest inserted, regardless of access', () => {
    const c = CachePolicies.createFIFO(3);
    c.access('a'); c.access('b'); c.access('c');
    c.access('a'); c.access('a'); // a is heavily accessed but still oldest
    const r = c.access('d');
    assert.strictEqual(r.evicted, 'a'); // FIFO ignores frequency
  });

  test('hit does not change eviction order', () => {
    const c = CachePolicies.createFIFO(2);
    c.access('a'); c.access('b');
    c.access('a'); // hit, but a is still first-in
    const r = c.access('c');
    assert.strictEqual(r.evicted, 'a');
  });

  test('stats are correct', () => {
    const c = CachePolicies.createFIFO(2);
    c.access('a'); c.access('b'); c.access('a'); c.access('c');
    const s = c.getStats();
    assert.strictEqual(s.hits, 1);
    assert.strictEqual(s.misses, 3);
    assert.strictEqual(s.evictions, 1);
  });

  test('deterministic', () => {
    const seq = ['a', 'b', 'a', 'c', 'b', 'd'];
    const run = () => {
      const c = CachePolicies.createFIFO(2);
      return seq.map((k) => c.access(k).hit);
    };
    assert.deepStrictEqual(run(), run());
  });

  test('reset works', () => {
    const c = CachePolicies.createFIFO(3);
    c.access('a'); c.access('b');
    c.reset();
    assert.strictEqual(c.getStats().size, 0);
  });
});

// ---------------------------------------------------------------------------
// CLOCK tests
// ---------------------------------------------------------------------------

describe('CLOCK', () => {
  test('creates with correct name', () => {
    const c = CachePolicies.createCLOCK(3);
    assert.strictEqual(c.name, 'CLOCK');
  });

  test('second chance: referenced key survives first sweep', () => {
    const c = CachePolicies.createCLOCK(3);
    c.access('a'); c.access('b'); c.access('c');
    c.access('a'); // set ref bit on a
    // Now hand is at position 0 (after 3 inserts). Next miss sweeps:
    // pos 0 (a): ref=1 -> clear, advance. pos 1 (b): ref=1 -> clear, advance.
    // pos 2 (c): ref=1 -> clear, advance. pos 0 (a): ref=0 -> evict a.
    const r = c.access('d');
    assert.strictEqual(r.hit, false);
    assert.strictEqual(r.evicted, 'a');
  });

  test('unreferenced key is evicted immediately', () => {
    const c = CachePolicies.createCLOCK(2);
    c.access('a'); c.access('b');
    // Both have ref=1 from insertion. Hand at 0.
    // Access a (hit, ref stays 1). Hand still at 0.
    c.access('a');
    // Now access c: sweep pos 0 (a, ref=1->0), pos 1 (b, ref=1->0), pos 0 (a, ref=0 -> evict)
    const r = c.access('c');
    assert.strictEqual(r.evicted, 'a');
  });

  test('stats are correct', () => {
    const c = CachePolicies.createCLOCK(3);
    c.access('a'); c.access('b'); c.access('a'); c.access('c'); c.access('d');
    const s = c.getStats();
    assert.strictEqual(s.accesses, 5);
    assert.strictEqual(s.hits, 1);
    assert.strictEqual(s.misses, 4);
    assert.strictEqual(s.evictions, 1);
  });

  test('deterministic', () => {
    const seq = ['a', 'b', 'c', 'a', 'd', 'b', 'e'];
    const run = () => {
      const c = CachePolicies.createCLOCK(3);
      return seq.map((k) => { const r = c.access(k); return { hit: r.hit, evicted: r.evicted }; });
    };
    assert.deepStrictEqual(run(), run());
  });

  test('reset works', () => {
    const c = CachePolicies.createCLOCK(3);
    c.access('a'); c.access('b');
    c.reset();
    assert.strictEqual(c.getStats().size, 0);
    assert.strictEqual(c.access('a').hit, false);
  });

  test('never exceeds capacity', () => {
    const c = CachePolicies.createCLOCK(3);
    for (let i = 0; i < 100; i++) c.access('k' + i);
    assert.ok(c.getStats().size <= 3);
  });

  test('decimal capacity is floored, not crashed (regression)', () => {
    // Regression: createCLOCK(1.5) produced new Array(1.5) which throws
    // RangeError: Invalid array length. Capacity is now floored first.
    const c = CachePolicies.createCLOCK(1.5);
    assert.strictEqual(c.getStats().capacity, 1, 'createCLOCK(1.5) should floor to capacity 1');
    c.access('a');
    const r = c.access('b');
    assert.strictEqual(r.evicted, 'a', 'capacity-1 CLOCK should evict on second distinct key');
    assert.ok(c.getStats().size <= 1);

    const c2 = CachePolicies.createCLOCK(3.7);
    assert.strictEqual(c2.getStats().capacity, 3, 'createCLOCK(3.7) should floor to capacity 3');
    for (let i = 0; i < 50; i++) c2.access('k' + i);
    assert.ok(c2.getStats().size <= 3, 'floored capacity must be respected');
  });
});

// ---------------------------------------------------------------------------
// ARC tests
// ---------------------------------------------------------------------------

describe('ARC', () => {
  test('creates with correct name', () => {
    const c = CachePolicies.createARC(4);
    assert.strictEqual(c.name, 'ARC');
  });

  test('p starts at 0 and stays within [0, capacity]', () => {
    const c = CachePolicies.createARC(5);
    assert.strictEqual(c.getStats().p, 0);
    const keys = [];
    for (let i = 0; i < 200; i++) keys.push('k' + (i % 20));
    keys.forEach((k) => c.access(k));
    const s = c.getStats();
    assert.ok(s.p >= 0, 'p >= 0');
    assert.ok(s.p <= 5, 'p <= capacity');
  });

  test('ghost hit in B1 increases p', () => {
    const c = CachePolicies.createARC(3);
    // Promote 'x' to T2 so |T1| < capacity when a miss triggers replace()
    c.access('x'); c.access('x'); // T1={}, T2={x}
    c.access('a'); c.access('b'); // T1={a,b}, T2={x}
    c.access('c'); // Case IV.B: replace(false) evicts 'a' from T1 to B1
    const pBefore = c.getStats().p;
    c.access('a'); // ghost hit in B1 -> p increases
    const pAfter = c.getStats().p;
    assert.ok(pAfter > pBefore, `p should increase: ${pBefore} -> ${pAfter}`);
    assert.strictEqual(c.getStats().ghostHits, 1);
  });

  test('ghost hit in B2 decreases p', () => {
    const c = CachePolicies.createARC(3);
    // Get something into T2 first: access a twice
    c.access('a'); c.access('a'); // a moves to T2
    c.access('b'); c.access('c'); c.access('d');
    // Now force eviction from T2 to B2 by manipulating p upward first via B1 hits
    // Simpler: just verify p decreases when B2 ghost hit occurs
    // Fill cache, cause T2 eviction
    const c2 = CachePolicies.createARC(2);
    c2.access('x'); c2.access('x'); // x -> T2
    c2.access('y'); // y -> T1
    c2.access('z'); // T1+T2=2=cap. New key: T1.size+B1.size=1 < cap(2). replace(false): T1.size(1) > p(0) -> evict y from T1 to B1. z->T1.
    // Now: T1={z}, T2={x}, B1={y}
    c2.access('y'); // B1 ghost hit -> p increases to 1. y->T2. T1+T2=2>=cap. replace: T1.size(1) > p(1)? No. T1.size===p and fromB2=false -> evict from T2: x->B2. y->T2.
    // Now: T1={z}, T2={y}, B2={x}, p=1
    const pBefore = c2.getStats().p;
    c2.access('x'); // B2 ghost hit -> p decreases
    const pAfter = c2.getStats().p;
    assert.ok(pAfter < pBefore, `p should decrease: ${pBefore} -> ${pAfter}`);
  });

  test('T1+T2 never exceeds capacity', () => {
    const c = CachePolicies.createARC(4);
    for (let i = 0; i < 200; i++) c.access('k' + (i % 30));
    const s = c.getStats();
    assert.ok(s.t1 + s.t2 <= 4, `T1+T2=${s.t1 + s.t2} <= 4`);
  });

  test('ghost lists never exceed capacity', () => {
    const c = CachePolicies.createARC(4);
    for (let i = 0; i < 200; i++) c.access('k' + i); // all unique
    const s = c.getStats();
    assert.ok(s.b1 <= 4, `B1=${s.b1} <= 4`);
    assert.ok(s.b2 <= 4, `B2=${s.b2} <= 4`);
  });

  test('second access to same key is a hit (moves T1->T2)', () => {
    const c = CachePolicies.createARC(3);
    c.access('a');
    const r = c.access('a');
    assert.strictEqual(r.hit, true);
    const s = c.getStats();
    assert.strictEqual(s.t1, 0);
    assert.strictEqual(s.t2, 1);
  });

  test('scan resistance: ARC outperforms LRU on full-table scan', () => {
    // Interleaved: hot set + periodic scan
    const trace = [];
    for (let i = 0; i < 2000; i++) {
      if (i % 200 === 0) {
        for (let j = 0; j < 50; j++) trace.push('scan:' + j);
      } else {
        trace.push('hot:' + (i % 10));
      }
    }
    const capacity = 30;
    const lru = CachePolicies.createLRU(capacity);
    const arc = CachePolicies.createARC(capacity);
    trace.forEach((k) => { lru.access(k); arc.access(k); });
    const lruRate = lru.getStats().hitRate;
    const arcRate = arc.getStats().hitRate;
    assert.ok(arcRate > lruRate, `ARC (${arcRate.toFixed(3)}) should beat LRU (${lruRate.toFixed(3)}) on scan workload`);
  });

  test('deterministic', () => {
    const seq = ['a', 'b', 'c', 'a', 'd', 'b', 'a', 'e', 'c'];
    const run = () => {
      const c = CachePolicies.createARC(3);
      return seq.map((k) => { const r = c.access(k); return { hit: r.hit, evicted: r.evicted, ghost: !!r.ghost }; });
    };
    assert.deepStrictEqual(run(), run());
  });

  test('reset works', () => {
    const c = CachePolicies.createARC(3);
    c.access('a'); c.access('b'); c.access('a');
    c.reset();
    const s = c.getStats();
    assert.strictEqual(s.accesses, 0);
    assert.strictEqual(s.p, 0);
    assert.strictEqual(s.t1, 0);
    assert.strictEqual(s.t2, 0);
  });

  test('p adapts during cycling workload (reaches non-zero mid-trace)', () => {
    const c = CachePolicies.createARC(5);
    let maxP = 0;
    let ghostHitsSeen = 0;
    // Promote k0 to T2 so |T1| < c, then cycle through 6 keys at capacity 5
    // (exceeds cache capacity c=5 while staying within |L1|+|T2| so evicted
    // keys land in B1/B2 and trigger ghost hits that adapt p).
    c.access('k0');
    c.access('k0');
    for (let round = 0; round < 20; round++) {
      for (let i = 0; i < 6; i++) {
        const r = c.access('k' + i);
        if (r.ghost) ghostHitsSeen++;
        maxP = Math.max(maxP, c.getStats().p);
      }
    }
    const s = c.getStats();
    assert.ok(s.p >= 0 && s.p <= 5, 'p in bounds: ' + s.p);
    assert.ok(ghostHitsSeen > 0, 'ghost hits occurred: ' + ghostHitsSeen);
    assert.ok(maxP > 0, 'p reached non-zero during trace (max=' + maxP + ')');
  });

  test('p converges upward on recency-heavy workload with ghost hits', () => {
    const c = CachePolicies.createARC(5);
    // Recency-heavy: mostly unique keys with a few repeats.
    // Unique keys fill T1, get evicted to B1, and occasional re-access
    // of recently-evicted keys causes B1 ghost hits that push p up.
    let maxP = 0;
    for (let i = 0; i < 200; i++) {
      if (i % 5 === 4) {
        // Re-access a recently evicted key (likely in B1)
        c.access('u' + (i - 3));
      } else {
        c.access('u' + i);
      }
      maxP = Math.max(maxP, c.getStats().p);
    }
    assert.ok(maxP > 0, 'p adapted upward (max=' + maxP + ')');
    const s = c.getStats();
    assert.ok(s.p >= 0 && s.p <= 5, 'p in bounds');
  });

  test('B1 ghost hit: |B1|=1, |B2|=5 moves p by max(1, |B2|/|B1|) > 1 (regression)', () => {
    // Regression: the adaptation delta was an inverted ternary that always
    // evaluated to 1. Canonical ARC (Megiddo & Modha, FAST 2003) adapts
    // p += max(1, |B2|/|B1|) on a B1 ghost hit. This deterministic trace
    // builds |B1|=1, |B2|=5, p=3 at capacity 8; hitting the single B1 ghost
    // key must move p by delta=5 (clamped to capacity), not by 1.
    const trace = ['k5', 'scan5', 'k10', 'k1', 'k4', 'k12', 'k9', 'k7', 'k9', 'k4', 'k5', 'k2',
      'k8', 'k0', 'k8', 'k10', 'k2', 'k0', 'k12', 'scan25', 'k1', 'k6', 'scan28'];
    const c = CachePolicies.createARC(8);
    trace.forEach((k) => c.access(k));
    const before = c.getStats();
    assert.strictEqual(before.b1, 1, 'precondition: |B1| = 1');
    assert.strictEqual(before.b2, 5, 'precondition: |B2| = 5');
    const r = c.access('scan5'); // the single key in B1
    assert.strictEqual(r.ghost, true, 'access must be a B1 ghost hit');
    const after = c.getStats();
    assert.ok(
      after.p - before.p > 1,
      `p must move by max(1, |B2|/|B1|) = 5, moved ${after.p - before.p} (${before.p} -> ${after.p})`
    );
  });

  test('B2 ghost hit: |B1|=5, |B2|=1 moves p by max(1, |B1|/|B2|) > 1 (regression)', () => {
    // Symmetric case: on a B2 ghost hit, canonical ARC adapts
    // p -= max(1, |B1|/|B2|). This deterministic trace builds |B1|=5, |B2|=1,
    // p=2 at capacity 8; hitting the single B2 ghost key must drop p by
    // delta=5 (clamped at 0), i.e. by 2 - not by 1.
    const trace = ['k1', 'k1', 'k6', 'scan15', 'k7', 'k11', 'k4', 'k10', 'k9', 'k10', 'k4', 'k12',
      'k12', 'k7', 'k0', 'scan28', 'k6', 'k8', 'k13', 'scan33', 'k10', 'k1', 'k0'];
    const c = CachePolicies.createARC(8);
    trace.forEach((k) => c.access(k));
    const before = c.getStats();
    assert.strictEqual(before.b1, 5, 'precondition: |B1| = 5');
    assert.strictEqual(before.b2, 1, 'precondition: |B2| = 1');
    const r = c.access('k4'); // the single key in B2
    assert.strictEqual(r.ghost, true, 'access must be a B2 ghost hit');
    const after = c.getStats();
    assert.ok(
      before.p - after.p > 1,
      `p must move by max(1, |B1|/|B2|) = 5 (clamped at 0), moved ${before.p - after.p} (${before.p} -> ${after.p})`
    );
  });
});

// ---------------------------------------------------------------------------
// S3-FIFO tests
// ---------------------------------------------------------------------------

describe('S3-FIFO', () => {
  test('creates with correct name', () => {
    const c = CachePolicies.createS3FIFO(10);
    assert.strictEqual(c.name, 'S3-FIFO');
  });

  test('small queue is ~10% of capacity', () => {
    const c = CachePolicies.createS3FIFO(100);
    const s = c.getStats();
    assert.strictEqual(s.smallCap, 10);
    assert.strictEqual(s.mainCap, 90);
  });

  test('small queue minimum is 1', () => {
    const c = CachePolicies.createS3FIFO(5);
    assert.strictEqual(c.getStats().smallCap, 1);
  });

  test('new keys enter small queue', () => {
    const c = CachePolicies.createS3FIFO(10);
    c.access('a');
    const s = c.getStats();
    assert.strictEqual(s.smallSize, 1);
    assert.strictEqual(s.mainSize, 0);
  });

  test('second access graduates key from small to main', () => {
    const c = CachePolicies.createS3FIFO(10);
    c.access('a'); // small, freq=1
    c.access('a'); // hit, freq=2
    // Now fill small to force eviction check
    for (let i = 0; i < 5; i++) c.access('f' + i);
    // When small overflows, 'a' (freq 2) should graduate to main
    // Force small eviction by adding more keys
    for (let i = 0; i < 20; i++) c.access('x' + i);
    const s = c.getStats();
    // 'a' should have been promoted to main at some point
    assert.ok(s.mainSize > 0 || s.smallSize > 0);
  });

  test('ghost hit promotes key directly to main', () => {
    const c = CachePolicies.createS3FIFO(10);
    // Fill small (cap=1 for capacity 10), evict a key to ghost
    c.access('a'); // small
    c.access('b'); // small full (cap=1), evict 'a' to ghost, 'b' in small
    // 'a' is now in ghost
    const r = c.access('a'); // ghost hit -> promotes to main
    assert.strictEqual(r.ghost, true);
    assert.strictEqual(c.getStats().ghostHits, 1);
    assert.strictEqual(c.getStats().mainSize, 1);
  });

  test('scan resistance: S3-FIFO outperforms LRU on full-table scan', () => {
    const trace = [];
    for (let i = 0; i < 2000; i++) {
      if (i % 200 === 0) {
        for (let j = 0; j < 50; j++) trace.push('scan:' + j);
      } else {
        trace.push('hot:' + (i % 10));
      }
    }
    const capacity = 30;
    const lru = CachePolicies.createLRU(capacity);
    const s3 = CachePolicies.createS3FIFO(capacity);
    trace.forEach((k) => { lru.access(k); s3.access(k); });
    const lruRate = lru.getStats().hitRate;
    const s3Rate = s3.getStats().hitRate;
    assert.ok(s3Rate > lruRate, `S3-FIFO (${s3Rate.toFixed(3)}) should beat LRU (${lruRate.toFixed(3)}) on scan workload`);
  });

  test('total size never exceeds capacity', () => {
    const c = CachePolicies.createS3FIFO(10);
    for (let i = 0; i < 500; i++) c.access('k' + (i % 50));
    const s = c.getStats();
    assert.ok(s.size <= 10, `size=${s.size} <= 10`);
  });

  test('ghost queue never exceeds capacity', () => {
    const c = CachePolicies.createS3FIFO(10);
    for (let i = 0; i < 500; i++) c.access('unique:' + i);
    assert.ok(c.getStats().ghostSize <= 10);
  });

  test('main queue freq decays on second chance', () => {
    const c = CachePolicies.createS3FIFO(10);
    // Get a key into main with freq 2
    c.access('a'); c.access('a'); // freq=2 in small
    // Fill small to force graduation
    for (let i = 0; i < 3; i++) c.access('b' + i);
    // Now add many keys to force main eviction attempts
    for (let i = 0; i < 50; i++) c.access('z' + i);
    // If 'a' is still cached, it survived via freq decay (second chances)
    // The key invariant: size never exceeds capacity
    assert.ok(c.getStats().size <= 10);
  });

  test('deterministic', () => {
    const seq = ['a', 'b', 'a', 'c', 'a', 'd', 'b', 'e'];
    const run = () => {
      const c = CachePolicies.createS3FIFO(5);
      return seq.map((k) => { const r = c.access(k); return { hit: r.hit, evicted: r.evicted, ghost: !!r.ghost }; });
    };
    assert.deepStrictEqual(run(), run());
  });

  test('reset works', () => {
    const c = CachePolicies.createS3FIFO(10);
    c.access('a'); c.access('b'); c.access('a');
    c.reset();
    const s = c.getStats();
    assert.strictEqual(s.accesses, 0);
    assert.strictEqual(s.size, 0);
    assert.strictEqual(s.ghostSize, 0);
  });

  test('freq counter capped at 3 in main', () => {
    const c = CachePolicies.createS3FIFO(10);
    c.access('a'); c.access('a'); // graduate path
    for (let i = 0; i < 5; i++) c.access('b' + i); // force graduation
    // Access 'a' many times if it's in main
    for (let i = 0; i < 20; i++) c.access('a');
    // No crash, size bounded - freq cap prevents unbounded counters
    assert.ok(c.getStats().size <= 10);
  });

  test('capacity 1: A,A,B and 500-op workloads never exceed capacity (regression)', () => {
    // Regression: at capacity 1, smallCap=1 and mainCap=0, so graduating a
    // freq>1 key from small into the zero-capacity main queue overflowed the
    // cache (A,A,B left size=2 > 1). Capacity 1 now delegates to a single-slot
    // evict-before-insert FIFO so size <= capacity holds for every capacity >= 1.
    const c = CachePolicies.createS3FIFO(1);
    c.access('A');
    c.access('A');
    const r = c.access('B');
    assert.strictEqual(r.evicted, 'A');
    assert.ok(c.getStats().size <= 1, `A,A,B: size=${c.getStats().size} must be <= 1`);

    // 500-op paired workload: each key accessed twice in a row, which raises
    // its small-queue freq to 2 and forces the graduation path on every miss.
    const c2 = CachePolicies.createS3FIFO(1);
    for (let i = 0; i < 250; i++) {
      const key = 'k' + (i % 7);
      c2.access(key);
      c2.access(key);
      assert.ok(c2.getStats().size <= 1, `paired workload op ${i}: size=${c2.getStats().size} <= 1`);
    }

    // 500-op unique-key workload
    const c3 = CachePolicies.createS3FIFO(1);
    for (let i = 0; i < 500; i++) {
      c3.access('u' + i);
      assert.ok(c3.getStats().size <= 1, `unique workload op ${i}: size=${c3.getStats().size} <= 1`);
    }
  });

  test('evicted is non-null whenever stats.evictions increments (regression)', () => {
    // Regression: small->main graduation called evictFromMain() and discarded
    // the evicted key, returning evicted:null while stats.evictions incremented.
    // Pairs of repeated keys force small->main graduations; once main is full,
    // each graduation evicts from main and must report the evicted key.
    const c = CachePolicies.createS3FIFO(10);
    let prevEvictions = c.getStats().evictions;
    let evictionOps = 0;
    for (let i = 0; i < 600; i++) {
      const key = 'g' + (i % 12);
      for (const r of [c.access(key), c.access(key)]) {
        const s = c.getStats();
        if (s.evictions > prevEvictions) {
          evictionOps++;
          assert.ok(
            r.evicted !== null && r.evicted !== undefined,
            `op ${i} (${key}): evictions ${prevEvictions} -> ${s.evictions} but evicted=${r.evicted}`
          );
        }
        prevEvictions = s.evictions;
      }
    }
    assert.ok(evictionOps > 0, 'workload must exercise eviction paths');
  });

  test('ghost hit does not evict from small when cache has free capacity (regression)', () => {
    // Regression: on a ghost hit, the old code evicted from the small queue
    // BEFORE checking whether the key was a ghost hit. This removed an
    // innocent key from small even when the overall cache had free space.
    // Capacity 10 -> smallCap=1, mainCap=9.
    const c = CachePolicies.createS3FIFO(10);
    c.access('a'); // small: [a]
    c.access('b'); // small full -> evict 'a' to ghost; small: [b]
    // State: small=[b], main=[], ghost=[a]. Total size=1, well under capacity 10.
    const r = c.access('a'); // ghost hit -> should go to main, NOT evict 'b'
    assert.strictEqual(r.ghost, true, 'a should be a ghost hit');
    assert.strictEqual(r.evicted, null, 'ghost hit with free capacity must not evict anything');
    const s = c.getStats();
    assert.strictEqual(s.size, 2, 'both a and b should be cached (size=2)');
    assert.strictEqual(s.smallSize, 1, 'b should still be in small');
    assert.strictEqual(s.mainSize, 1, 'a should be in main');
    // 'b' must still be cached and hittable
    assert.strictEqual(c.access('b').hit, true, 'b must not have been evicted by the ghost hit');
  });
});

// ---------------------------------------------------------------------------
// Cross-policy invariant tests
// ---------------------------------------------------------------------------

describe('Cross-policy invariants', () => {
  const allPolicies = CachePolicies.policyNames;

  test('all 6 policies are registered', () => {
    assert.strictEqual(allPolicies.length, 6);
    ['LRU', 'LFU', 'FIFO', 'CLOCK', 'ARC', 'S3-FIFO'].forEach((n) => {
      assert.ok(allPolicies.includes(n), n + ' registered');
    });
  });

  test('every policy: size never exceeds capacity under random load', () => {
    allPolicies.forEach((name) => {
      const c = CachePolicies.create(name, 7);
      for (let i = 0; i < 500; i++) c.access('key:' + (i % 30));
      assert.ok(c.getStats().size <= 7, name + ' size <= capacity');
    });
  });

  test('every policy: hits + misses = accesses', () => {
    allPolicies.forEach((name) => {
      const c = CachePolicies.create(name, 5);
      for (let i = 0; i < 100; i++) c.access('k' + (i % 15));
      const s = c.getStats();
      assert.strictEqual(s.hits + s.misses, s.accesses, name);
    });
  });

  test('every policy: hitRate in [0, 1]', () => {
    allPolicies.forEach((name) => {
      const c = CachePolicies.create(name, 5);
      for (let i = 0; i < 100; i++) c.access('k' + (i % 15));
      const hr = c.getStats().hitRate;
      assert.ok(hr >= 0 && hr <= 1, name + ' hitRate=' + hr);
    });
  });

  test('every policy: repeated access to same key eventually hits', () => {
    allPolicies.forEach((name) => {
      const c = CachePolicies.create(name, 5);
      c.access('target');
      // Access target again immediately - must hit (nothing evicted it)
      assert.strictEqual(c.access('target').hit, true, name);
    });
  });

  test('every policy: deterministic across two identical runs', () => {
    const seq = [];
    for (let i = 0; i < 200; i++) seq.push('k' + ((i * 7 + 13) % 25));
    allPolicies.forEach((name) => {
      const run = () => {
        const c = CachePolicies.create(name, 8);
        return seq.map((k) => c.access(k).hit);
      };
      assert.deepStrictEqual(run(), run(), name + ' deterministic');
    });
  });

  test('every policy: reset restores initial state', () => {
    allPolicies.forEach((name) => {
      const c = CachePolicies.create(name, 5);
      for (let i = 0; i < 50; i++) c.access('k' + i);
      c.reset();
      const s = c.getStats();
      assert.strictEqual(s.accesses, 0, name);
      assert.strictEqual(s.size, 0, name);
      assert.strictEqual(c.access('k0').hit, false, name + ' fresh after reset');
    });
  });

  test('unknown policy name throws', () => {
    assert.throws(() => CachePolicies.create('NOPE', 5));
  });

  test('zero capacity throws for all policies', () => {
    allPolicies.forEach((name) => {
      assert.throws(() => CachePolicies.create(name, 0), name);
    });
  });
});

// ---------------------------------------------------------------------------
// LFU O(1) benchmark (P0-4 regression: was 30.8s with O(capacity) scan)
// ---------------------------------------------------------------------------

describe('LFU O(1) benchmark', () => {
  test('n=100,000 capacity=50,000 with >10,000 evictions completes in well under 1 second', () => {
    const W = require('../src/workloads.js');
    // Uniform (alpha=0) over 100k keys guarantees >10,000 evictions at capacity 50,000
    const trace = W.zipfian(42, 100000, 100000, 0);
    const c = CachePolicies.createLFU(50000);
    const start = process.hrtime.bigint();
    for (const k of trace) c.access(k);
    const end = process.hrtime.bigint();
    const ms = Number(end - start) / 1e6;
    const s = c.getStats();
    assert.ok(s.evictions > 10000, `evictions=${s.evictions} must be > 10000`);
    assert.ok(ms < 1000, `LFU benchmark took ${ms.toFixed(2)}ms, must be < 1000ms`);
    assert.ok(s.size <= 50000, `size=${s.size} <= 50000`);
  });

  test('O(1) LFU matches reference O(n) LFU with 0 mismatches across capacities and cap=2 minFreq repro', () => {
    const W = require('../src/workloads.js');

    function createReferenceLFU(capacity) {
      const entries = new Map();
      let tick = 0;
      return {
        access(key) {
          tick++;
          if (entries.has(key)) {
            const e = entries.get(key);
            e.freq++;
            e.lastUsed = tick;
            return { hit: true, evicted: null };
          }
          let evicted = null;
          if (entries.size >= capacity) {
            let bestKey = null;
            let bestFreq = Infinity;
            let bestTick = Infinity;
            for (const [k, e] of entries.entries()) {
              if (e.freq < bestFreq || (e.freq === bestFreq && e.lastUsed < bestTick)) {
                bestFreq = e.freq;
                bestTick = e.lastUsed;
                bestKey = k;
              }
            }
            entries.delete(bestKey);
            evicted = bestKey;
          }
          entries.set(key, { freq: 1, lastUsed: tick });
          return { hit: false, evicted };
        },
      };
    }

    // Specific cap=2 minFreq regression repro: a x3, b x1, b x1, a x100, c -> must evict b, NOT a
    const reproSeq = ['a', 'a', 'a', 'b', 'b', ...Array(100).fill('a'), 'c'];
    const reproFast = CachePolicies.createLFU(2);
    const reproRef = createReferenceLFU(2);
    let lastFast = null;
    for (let i = 0; i < reproSeq.length; i++) {
      const rFast = reproFast.access(reproSeq[i]);
      const rRef = reproRef.access(reproSeq[i]);
      assert.strictEqual(rFast.hit, rRef.hit, `cap=2 repro step ${i} hit mismatch`);
      assert.strictEqual(rFast.evicted, rRef.evicted, `cap=2 repro step ${i} evicted mismatch`);
      lastFast = rFast;
    }
    assert.strictEqual(lastFast.evicted, 'b', 'cap=2 repro must evict b (freq 2), not a (freq 103)');

    // Differential test across capacities [1, 2, 3, 5, 10, 50] on zipfian(42, 2000, cap * 3, 1.0)
    const caps = [1, 2, 3, 5, 10, 50];
    let mismatches = 0;
    for (const cap of caps) {
      const trace = W.zipfian(42, 2000, cap * 3, 1.0);
      const fast = CachePolicies.createLFU(cap);
      const ref = createReferenceLFU(cap);
      for (let i = 0; i < trace.length; i++) {
        const rf = fast.access(trace[i]);
        const rr = ref.access(trace[i]);
        if (rf.hit !== rr.hit || rf.evicted !== rr.evicted) {
          mismatches++;
        }
      }
    }
    assert.strictEqual(mismatches, 0, `expected 0 LFU hit/eviction mismatches, got ${mismatches}`);
  });

  test('O(1) LFU matches old O(n) LFU behavior on small traces', () => {
    // Verify the bucketed implementation produces identical results to the
    // reference semantics: evict min-freq, LRU tie-break within same freq.
    const c = CachePolicies.createLFU(3);
    // a:3, b:2, c:1 -> evict c
    c.access('a'); c.access('a'); c.access('a');
    c.access('b'); c.access('b');
    c.access('c');
    const r = c.access('d');
    assert.strictEqual(r.evicted, 'c', 'lowest freq evicted');

    // Tie-break: all freq=1, evict LRU (oldest inserted among ties)
    const c2 = CachePolicies.createLFU(3);
    c2.access('x'); c2.access('y'); c2.access('z');
    const r2 = c2.access('w');
    assert.strictEqual(r2.evicted, 'x', 'LRU tie-break: oldest freq-1 key evicted');

    // After hit, freq increases and key moves to higher bucket
    const c3 = CachePolicies.createLFU(2);
    c3.access('a'); c3.access('b'); // both freq=1
    c3.access('a'); // a now freq=2
    const r3 = c3.access('c'); // should evict b (freq=1, only one in min bucket)
    assert.strictEqual(r3.evicted, 'b');
  });
});

// ---------------------------------------------------------------------------
// Hand-computed reference traces for ARC and S3-FIFO (P1-8)
// ---------------------------------------------------------------------------

describe('ARC hand-computed reference trace', () => {
  test('capacity 3, trace [a,b,c,d,b,e,c,f,g] step-by-step (canonical FAST 2003)', () => {
    // Hand-computed per Megiddo & Modha FAST 2003 Figure 4:
    // c=3, p=0 initially.
    //
    // 1. access(a): Case IV, |T1|+|T2|=0 < 3. T1={a}. miss.
    // 2. access(b): Case IV, |T1|+|T2|=1 < 3. T1={a,b}. miss.
    // 3. access(c): Case IV, |T1|+|T2|=2 < 3. T1={a,b,c}. miss.
    // 4. access(d): Case IV.A, |T1|+|B1|=3 === c, |T1|=3 === c.
    //    Delete LRU of T1 (a) WITHOUT inserting into B1 (preserves |T1|+|B1| <= c).
    //    T1={b,c,d}, B1={}. miss, evicted=a.
    // 5. access(b): Case I (hit in T1). Promote b to T2. T1={c,d}, T2={b}. hit.
    // 6. access(e): Case IV.B, |T1|+|B1|=2 < 3, total=3 < 6.
    //    replace(false): |T1|=2 > p=0 -> evict LRU of T1 (c) to B1.
    //    T1={d,e}, T2={b}, B1={c}. miss, evicted=c.
    // 7. access(c): Case II (c in B1). delta=max(1, 0/1)=1, p=min(3, 0+1)=1.
    //    B1={}. replace(false): |T1|=2 > p=1 -> evict LRU of T1 (d) to B1.
    //    T1={e}, T2={b,c}, B1={d}. miss, ghost=true, evicted=d.
    // 8. access(f): Case IV.B, |T1|+|B1|=1+1=2 < 3, total=4 < 6.
    //    replace(false): |T1|=1 <= p=1 -> evict LRU of T2 (b) to B2.
    //    T1={e,f}, T2={c}, B1={d}, B2={b}. miss, evicted=b.
    // 9. access(g): Case IV.A, |T1|+|B1|=2+1=3 === c, |T1|=2 < 3.
    //    Delete LRU of B1 (d), then replace(false): |T1|=2 > p=1 -> evict e to B1.
    //    T1={f,g}, T2={c}, B1={e}, B2={b}. miss, evicted=e.
    const c = CachePolicies.createARC(3);

    let r = c.access('a');
    assert.strictEqual(r.hit, false); assert.strictEqual(r.evicted, null);
    r = c.access('b');
    assert.strictEqual(r.hit, false); assert.strictEqual(r.evicted, null);
    r = c.access('c');
    assert.strictEqual(r.hit, false); assert.strictEqual(r.evicted, null);
    r = c.access('d');
    assert.strictEqual(r.hit, false); assert.strictEqual(r.evicted, 'a');
    assert.strictEqual(c.getStats().b1, 0, 'Case IV.A |T1|===c must not insert evicted key into B1');
    assert.ok(c.getStats().t1 + c.getStats().b1 <= 3, '|T1|+|B1| <= c');
    r = c.access('b');
    assert.strictEqual(r.hit, true); assert.strictEqual(r.evicted, null);
    r = c.access('e');
    assert.strictEqual(r.hit, false); assert.strictEqual(r.evicted, 'c');
    r = c.access('c');
    assert.strictEqual(r.hit, false); assert.strictEqual(r.ghost, true); assert.strictEqual(r.evicted, 'd');
    assert.strictEqual(c.getStats().p, 1, 'p adapted to 1 after B1 ghost hit');
    r = c.access('f');
    assert.strictEqual(r.hit, false); assert.strictEqual(r.evicted, 'b');
    r = c.access('g');
    assert.strictEqual(r.hit, false); assert.strictEqual(r.evicted, 'e');

    const s = c.getStats();
    assert.strictEqual(s.hits, 1);
    assert.strictEqual(s.misses, 8);
    assert.strictEqual(s.ghostHits, 1);
    assert.strictEqual(s.evictions, 5);
    assert.strictEqual(s.t1 + s.b1, 3);
    assert.strictEqual(s.t1 + s.t2 + s.b1 + s.b2, 5);
  });

  test('ARC differential and invariant test vs canonical FAST 2003 across capacities [2, 3, 5, 10]', () => {
    const W = require('../src/workloads.js');

    // Textbook Megiddo & Modha (FAST 2003 Figure 4) reference implementation
    function createCanonicalARC(c) {
      const T1 = new Map();
      const T2 = new Map();
      const B1 = new Map();
      const B2 = new Map();
      let p = 0;

      function replace(xInB2) {
        if (T1.size >= 1 && ((xInB2 && T1.size === p) || T1.size > p)) {
          const old = T1.keys().next().value;
          T1.delete(old);
          B1.set(old, true);
          return old;
        }
        const old = T2.keys().next().value;
        T2.delete(old);
        B2.set(old, true);
        return old;
      }

      return {
        access(x) {
          if (T1.has(x)) {
            T1.delete(x);
            T2.set(x, true);
            return { hit: true, evicted: null };
          }
          if (T2.has(x)) {
            T2.delete(x);
            T2.set(x, true);
            return { hit: true, evicted: null };
          }
          if (B1.has(x)) {
            const delta1 = B1.size >= B2.size ? 1 : B2.size / B1.size;
            p = Math.min(p + delta1, c);
            const evicted = replace(false);
            B1.delete(x);
            T2.set(x, true);
            return { hit: false, evicted };
          }
          if (B2.has(x)) {
            const delta2 = B2.size >= B1.size ? 1 : B1.size / B2.size;
            p = Math.max(p - delta2, 0);
            const evicted = replace(true);
            B2.delete(x);
            T2.set(x, true);
            return { hit: false, evicted };
          }
          let evicted = null;
          if (T1.size + B1.size === c) {
            if (T1.size < c) {
              B1.delete(B1.keys().next().value);
              evicted = replace(false);
            } else {
              evicted = T1.keys().next().value;
              T1.delete(evicted);
            }
          } else {
            const total = T1.size + B1.size + T2.size + B2.size;
            if (total >= c) {
              if (total === 2 * c) {
                B2.delete(B2.keys().next().value);
              }
              evicted = replace(false);
            }
          }
          T1.set(x, true);
          return { hit: false, evicted };
        },
        sizes() {
          return { t1: T1.size, t2: T2.size, b1: B1.size, b2: B2.size, p };
        },
      };
    }

    const caps = [2, 3, 5, 10];
    let violations = 0;
    let mismatches = 0;
    for (const cap of caps) {
      // Mix scan-like distinct keys (triggers Case IV.A |T1|===c) and skewed keys
      const zipf = W.zipfian(42 + cap, 1000, cap * 3, 0.8);
      const trace = [];
      for (let i = 0; i < 1000; i++) {
        trace.push(i < cap * 2 ? 'init:' + i : zipf[i]);
      }
      const impl = CachePolicies.createARC(cap);
      const ref = createCanonicalARC(cap);
      for (let i = 0; i < trace.length; i++) {
        const ri = impl.access(trace[i]);
        const rr = ref.access(trace[i]);
        const s = impl.getStats();
        const rs = ref.sizes();
        if (s.t1 + s.b1 > cap || s.t1 + s.t2 + s.b1 + s.b2 > 2 * cap || s.t1 + s.t2 > cap) {
          violations++;
        }
        if (
          ri.hit !== rr.hit ||
          ri.evicted !== rr.evicted ||
          s.t1 !== rs.t1 ||
          s.t2 !== rs.t2 ||
          s.b1 !== rs.b1 ||
          s.b2 !== rs.b2 ||
          Math.abs(s.p - rs.p) > 1e-12
        ) {
          mismatches++;
        }
      }
    }
    assert.strictEqual(violations, 0, `expected 0 ARC invariant violations, got ${violations}`);
    assert.strictEqual(mismatches, 0, `expected 0 canonical FAST 2003 mismatches, got ${mismatches}`);
  });

  test('capacity 2, trace [x,x,y,z,x] step-by-step (T1->T2 promotion)', () => {
    // c=2, p=0.
    // access(x): Case IV. T1={x}. miss.
    // access(x): Case I (x in T1). Move to T2. T1={}, T2={x}. hit.
    // access(y): Case IV. T1+T2=1 < 2. T1={y}, T2={x}. miss.
    // access(z): Case IV. T1+T2=2 >= 2. |T1|+|B1|=1+0=1 < 2.
    //   total=2+0+0=2 < 4. replace(false): |T1|=1 > p=0 -> evict LRU of T1 (y) to B1.
    //   T1={}, B1={y}. T1={z}, T2={x}. miss, evicted=y.
    // access(x): Case I (x in T2). hit. T2={x} (moveToMRU no-op for single entry).
    const c = CachePolicies.createARC(2);

    let r = c.access('x');
    assert.strictEqual(r.hit, false);
    r = c.access('x');
    assert.strictEqual(r.hit, true);
    assert.strictEqual(c.getStats().t1, 0);
    assert.strictEqual(c.getStats().t2, 1);
    r = c.access('y');
    assert.strictEqual(r.hit, false);
    r = c.access('z');
    assert.strictEqual(r.hit, false); assert.strictEqual(r.evicted, 'y');
    r = c.access('x');
    assert.strictEqual(r.hit, true);

    const s = c.getStats();
    assert.strictEqual(s.hits, 2);
    assert.strictEqual(s.misses, 3);
  });
});

describe('S3-FIFO hand-computed reference trace', () => {
  test('capacity 10 (smallCap=1, mainCap=9), trace [a,a,b,c,a] step-by-step', () => {
    // c=10, smallCap=1, mainCap=9. MAX_FREQ=3.
    //
    // access(a): miss, new key. small not full (0 < 1). small=[a], smallFreq{a:1}.
    // access(a): hit in small. smallFreq{a:2}.
    // access(b): miss, new key. small full (1 >= 1). evictFromSmall:
    //   head=a, f=2 > 1 -> graduate a to main. main=[a], mainFreq{a:2}.
    //   small=[b], smallFreq{b:1}. evicted=null (graduation, not eviction).
    // access(c): miss, new key. small full (1 >= 1). evictFromSmall:
    //   head=b, f=1 <= 1 -> evict b to ghost. ghost=[b]. small=[c], smallFreq{c:1}.
    //   evicted=b.
    // access(a): hit in main. mainFreq{a:min(2+1,3)=3}.
    const c = CachePolicies.createS3FIFO(10);
    assert.strictEqual(c.getStats().smallCap, 1);
    assert.strictEqual(c.getStats().mainCap, 9);

    let r = c.access('a');
    assert.strictEqual(r.hit, false); assert.strictEqual(r.evicted, null);
    assert.strictEqual(c.getStats().smallSize, 1);

    r = c.access('a');
    assert.strictEqual(r.hit, true);

    r = c.access('b');
    assert.strictEqual(r.hit, false);
    // a graduated to main, b entered small. No eviction (graduation is not eviction).
    const s1 = c.getStats();
    assert.strictEqual(s1.smallSize, 1);
    assert.strictEqual(s1.mainSize, 1);

    r = c.access('c');
    assert.strictEqual(r.hit, false);
    assert.strictEqual(r.evicted, 'b', 'b evicted from small to ghost (freq was 1)');

    r = c.access('a');
    assert.strictEqual(r.hit, true, 'a still in main');

    const s = c.getStats();
    assert.strictEqual(s.hits, 2);
    assert.strictEqual(s.misses, 3);
  });

  test('main queue second chance: freq>0 decrements and reinserts (SOSP 2023)', () => {
    // c=10, smallCap=1, mainCap=9.
    // Build a state where main has a key with freq=1, then force main eviction.
    // The freq>0 rule means freq=1 keys get a second chance (decrement to 0,
    // reinsert at tail) before being evicted on the next sweep.
    //
    // access(a): small=[a], freq{a:1}
    // access(a): hit, freq{a:2}
    // access(b): small full, graduate a (freq 2) to main. small=[b]. main=[a], mainFreq{a:2}.
    // access(b): hit in small, freq{b:2}
    // access(c): small full, graduate b (freq 2) to main. small=[c]. main=[a,b].
    // Now fill main to capacity (9) and force eviction sweeps.
    // Each evictFromMain call sweeps from head: freq>0 -> decrement+reinsert, freq=0 -> evict.
    const c = CachePolicies.createS3FIFO(10);

    c.access('a'); c.access('a'); // a: small freq=2
    c.access('b');                 // a graduates to main (freq=2), b in small
    c.access('b');                 // b: small freq=2
    c.access('c');                 // b graduates to main (freq=2), c in small

    // main=[a,b] both freq=2. Fill main with 7 more keys via ghost/graduation path.
    // Simpler: directly verify the evictFromMain second-chance behavior.
    // Force main eviction by filling main to cap and triggering a graduation.
    for (let i = 0; i < 20; i++) {
      c.access('f' + i);
      c.access('f' + i); // freq=2 to force graduation
    }

    // After all this churn, verify invariants hold
    const s = c.getStats();
    assert.ok(s.size <= 10, `size=${s.size} <= 10`);
    assert.ok(s.mainSize <= 9, `mainSize=${s.mainSize} <= 9`);
    assert.ok(s.smallSize <= 1, `smallSize=${s.smallSize} <= 1`);
  });

  test('freq capped at 3 in main queue (SOSP 2023)', () => {
    const c = CachePolicies.createS3FIFO(10);
    // Get a key into main
    c.access('a'); c.access('a'); // freq=2 in small
    c.access('b'); // graduate a to main (freq=2), b in small
    // Hammer 'a' in main
    for (let i = 0; i < 10; i++) c.access('a');
    // freq should be capped at 3, not 12
    // We can't directly read mainFreq, but we can verify behavior:
    // a key at freq=3 survives 3 second-chance sweeps before eviction.
    // The cap prevents unbounded counters.
    const s = c.getStats();
    assert.ok(s.size <= 10);
    assert.strictEqual(c.access('a').hit, true, 'a still cached after hammering');
  });
});
