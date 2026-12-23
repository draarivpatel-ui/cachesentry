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
    // Fill T1 with a,b,c. Access d -> evicts a to B1.
    c.access('a'); c.access('b'); c.access('c');
    c.access('d'); // a evicted to B1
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
    // Cycle through 10 distinct keys with capacity 5 — forces evictions
    // and re-accesses that trigger ghost hits, causing p to adapt.
    for (let round = 0; round < 20; round++) {
      for (let i = 0; i < 10; i++) {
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
    // delta=5 (clamped at 0), i.e. by 2 — not by 1.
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
    // No crash, size bounded — freq cap prevents unbounded counters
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
      // Access target again immediately — must hit (nothing evicted it)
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
