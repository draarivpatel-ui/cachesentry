'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const P = require('../src/policies.js');
const W = require('../src/workloads.js');
const S = require('../src/simulate.js');
const App = require('../src/app.js');

const SMALL_TRACE = ['a', 'b', 'a', 'c', 'a', 'b', 'd', 'a', 'e', 'a'];

// ---------------------------------------------------------------------------
// Cost model constants
// ---------------------------------------------------------------------------

describe('cost model', () => {
  test('COST_MODEL has expected constants', () => {
    assert.strictEqual(S.COST_MODEL.originReadMs, 2.0);
    assert.strictEqual(S.COST_MODEL.cacheHitMs, 0.05);
    assert.strictEqual(S.COST_MODEL.bytePerEntry, 1024);
    assert.strictEqual(S.COST_MODEL.originByteCost, 1024);
  });
});

// ---------------------------------------------------------------------------
// runPolicy
// ---------------------------------------------------------------------------

describe('runPolicy', () => {
  test('returns all expected fields', () => {
    const r = S.runPolicy('LRU', 5, SMALL_TRACE);
    const expectedFields = [
      'policy', 'capacity', 'totalAccesses', 'hits', 'misses', 'evictions',
      'ghostHits', 'hitRate', 'missRate', 'p50LatencyMs', 'p95LatencyMs',
      'avgLatencyMs', 'costSavedMs', 'originReadsAvoided', 'bytesSaved',
      'timeline', 'topKeys', 'distinctKeys', 'finalStats', 'costModel',
    ];
    for (const f of expectedFields) {
      assert.ok(f in r, 'missing field: ' + f);
    }
  });

  test('hits + misses = totalAccesses', () => {
    for (const name of P.policyNames) {
      const r = S.runPolicy(name, 3, SMALL_TRACE);
      assert.strictEqual(r.hits + r.misses, r.totalAccesses, name);
      assert.strictEqual(r.totalAccesses, SMALL_TRACE.length, name);
    }
  });

  test('hitRate + missRate = 1', () => {
    for (const name of P.policyNames) {
      const r = S.runPolicy(name, 3, SMALL_TRACE);
      assert.ok(Math.abs(r.hitRate + r.missRate - 1) < 1e-10, name);
    }
  });

  test('hitRate matches hits / totalAccesses', () => {
    const r = S.runPolicy('LRU', 3, SMALL_TRACE);
    assert.strictEqual(r.hitRate, r.hits / r.totalAccesses);
  });

  test('originReadsAvoided equals hits', () => {
    const r = S.runPolicy('LRU', 3, SMALL_TRACE);
    assert.strictEqual(r.originReadsAvoided, r.hits);
  });

  test('bytesSaved equals hits * originByteCost', () => {
    const r = S.runPolicy('LRU', 3, SMALL_TRACE);
    assert.strictEqual(r.bytesSaved, r.hits * S.COST_MODEL.originByteCost);
  });

  test('costSavedMs = baseline - actual cost', () => {
    const r = S.runPolicy('LRU', 3, SMALL_TRACE);
    const baseline = r.totalAccesses * S.COST_MODEL.originReadMs;
    const actual = r.hits * S.COST_MODEL.cacheHitMs + r.misses * S.COST_MODEL.originReadMs;
    assert.ok(Math.abs(r.costSavedMs - (baseline - actual)) < 1e-10);
  });

  test('p50 latency is either cacheHitMs or originReadMs', () => {
    const r = S.runPolicy('LRU', 3, SMALL_TRACE);
    assert.ok(
      r.p50LatencyMs === S.COST_MODEL.cacheHitMs || r.p50LatencyMs === S.COST_MODEL.originReadMs,
      'p50=' + r.p50LatencyMs
    );
  });

  test('p95 latency is either cacheHitMs or originReadMs', () => {
    const r = S.runPolicy('LRU', 3, SMALL_TRACE);
    assert.ok(
      r.p95LatencyMs === S.COST_MODEL.cacheHitMs || r.p95LatencyMs === S.COST_MODEL.originReadMs,
      'p95=' + r.p95LatencyMs
    );
  });

  test('p95 >= p50', () => {
    const r = S.runPolicy('LRU', 3, SMALL_TRACE);
    assert.ok(r.p95LatencyMs >= r.p50LatencyMs);
  });

  test('timeline has correct number of windows', () => {
    const r = S.runPolicy('LRU', 3, SMALL_TRACE, { timelineWindows: 5 });
    assert.strictEqual(r.timeline.length, 5);
  });

  test('timeline windows sum to total accesses', () => {
    const r = S.runPolicy('LRU', 3, SMALL_TRACE, { timelineWindows: 4 });
    const total = r.timeline.reduce((sum, w) => sum + w.total, 0);
    assert.strictEqual(total, SMALL_TRACE.length);
  });

  test('timeline hit counts sum to total hits', () => {
    const r = S.runPolicy('LRU', 3, SMALL_TRACE, { timelineWindows: 4 });
    const totalHits = r.timeline.reduce((sum, w) => sum + w.hits, 0);
    assert.strictEqual(totalHits, r.hits);
  });

  test('timeline hitRate is hits/total per window', () => {
    const r = S.runPolicy('LRU', 3, SMALL_TRACE, { timelineWindows: 4 });
    for (const w of r.timeline) {
      if (w.total > 0) {
        assert.ok(Math.abs(w.hitRate - w.hits / w.total) < 1e-10);
      } else {
        assert.strictEqual(w.hitRate, 0);
      }
    }
  });

  test('topKeys are sorted by access count descending', () => {
    const r = S.runPolicy('LRU', 3, SMALL_TRACE);
    for (let i = 1; i < r.topKeys.length; i++) {
      assert.ok(r.topKeys[i - 1].count >= r.topKeys[i].count, 'topKeys not sorted');
    }
  });

  test('topKeys limited to 50 entries', () => {
    const bigTrace = [];
    for (let i = 0; i < 200; i++) bigTrace.push('key:' + i);
    const r = S.runPolicy('LRU', 10, bigTrace);
    assert.ok(r.topKeys.length <= 50);
  });

  test('distinctKeys matches unique keys in trace', () => {
    const r = S.runPolicy('LRU', 3, SMALL_TRACE);
    const unique = new Set(SMALL_TRACE);
    assert.strictEqual(r.distinctKeys, unique.size);
  });

  test('empty trace produces zeroed metrics', () => {
    const r = S.runPolicy('LRU', 5, []);
    assert.strictEqual(r.totalAccesses, 0);
    assert.strictEqual(r.hits, 0);
    assert.strictEqual(r.misses, 0);
    assert.strictEqual(r.hitRate, 0);
    assert.strictEqual(r.missRate, 0);
  });

  test('deterministic: same inputs produce identical output', () => {
    const trace = W.zipfian(42, 500, 100, 1.0);
    const r1 = S.runPolicy('ARC', 20, trace);
    const r2 = S.runPolicy('ARC', 20, trace);
    assert.strictEqual(r1.hitRate, r2.hitRate);
    assert.strictEqual(r1.evictions, r2.evictions);
    assert.strictEqual(r1.ghostHits, r2.ghostHits);
    assert.deepStrictEqual(r1.timeline, r2.timeline);
  });

  test('capacity 1 works', () => {
    const r = S.runPolicy('LRU', 1, SMALL_TRACE);
    assert.strictEqual(r.capacity, 1);
    assert.ok(r.hitRate >= 0 && r.hitRate <= 1);
  });

  test('larger capacity never decreases hit rate for LRU on same trace', () => {
    const trace = W.zipfian(42, 2000, 200, 1.0);
    const r10 = S.runPolicy('LRU', 10, trace);
    const r50 = S.runPolicy('LRU', 50, trace);
    const r200 = S.runPolicy('LRU', 200, trace);
    assert.ok(r50.hitRate >= r10.hitRate, 'cap 50 should >= cap 10');
    assert.ok(r200.hitRate >= r50.hitRate, 'cap 200 should >= cap 50');
  });
});

// ---------------------------------------------------------------------------
// runAll
// ---------------------------------------------------------------------------

describe('runAll', () => {
  test('returns one result per policy', () => {
    const results = S.runAll(P.policyNames, 5, SMALL_TRACE);
    assert.strictEqual(results.length, 6);
  });

  test('each result has the correct policy name', () => {
    const results = S.runAll(P.policyNames, 5, SMALL_TRACE);
    const names = results.map((r) => r.policy);
    assert.deepStrictEqual(names, P.policyNames);
  });

  test('results are deterministic', () => {
    const trace = W.zipfian(42, 500, 100, 1.0);
    const r1 = S.runAll(P.policyNames, 20, trace);
    const r2 = S.runAll(P.policyNames, 20, trace);
    for (let i = 0; i < r1.length; i++) {
      assert.strictEqual(r1[i].hitRate, r2[i].hitRate, r1[i].policy);
      assert.strictEqual(r1[i].evictions, r2[i].evictions, r1[i].policy);
    }
  });
});

// ---------------------------------------------------------------------------
// computeMRC
// ---------------------------------------------------------------------------

describe('computeMRC', () => {
  test('returns one entry per capacity', () => {
    const capacities = [10, 20, 50, 100];
    const mrc = S.computeMRC('LRU', SMALL_TRACE, capacities);
    assert.strictEqual(mrc.length, 4);
  });

  test('each entry has capacity, hitRate, missRate', () => {
    const mrc = S.computeMRC('LRU', SMALL_TRACE, [10, 20]);
    for (const entry of mrc) {
      assert.strictEqual(typeof entry.capacity, 'number');
      assert.strictEqual(typeof entry.hitRate, 'number');
      assert.strictEqual(typeof entry.missRate, 'number');
    }
  });

  test('capacities are preserved in order', () => {
    const capacities = [5, 10, 20, 50];
    const mrc = S.computeMRC('LRU', SMALL_TRACE, capacities);
    assert.deepStrictEqual(mrc.map((e) => e.capacity), capacities);
  });

  test('hitRate is monotonically non-decreasing with capacity (LRU, Zipfian)', () => {
    const trace = W.zipfian(42, 2000, 200, 1.0);
    const capacities = [5, 10, 20, 40, 80, 160];
    const mrc = S.computeMRC('LRU', trace, capacities);
    for (let i = 1; i < mrc.length; i++) {
      assert.ok(
        mrc[i].hitRate >= mrc[i - 1].hitRate - 1e-10,
        'MRC not monotonic at cap ' + mrc[i].capacity
      );
    }
  });

  test('hitRate + missRate = 1 at each capacity', () => {
    const mrc = S.computeMRC('ARC', SMALL_TRACE, [3, 5, 10]);
    for (const entry of mrc) {
      assert.ok(Math.abs(entry.hitRate + entry.missRate - 1) < 1e-10);
    }
  });

  test('deterministic', () => {
    const trace = W.zipfian(42, 500, 100, 1.0);
    const m1 = S.computeMRC('S3-FIFO', trace, [10, 20, 30]);
    const m2 = S.computeMRC('S3-FIFO', trace, [10, 20, 30]);
    assert.deepStrictEqual(m1, m2);
  });
});

// ---------------------------------------------------------------------------
// computeAllMRCs
// ---------------------------------------------------------------------------

describe('computeAllMRCs', () => {
  test('returns object keyed by policy name', () => {
    const capacities = [10, 20];
    const all = S.computeAllMRCs(P.policyNames, SMALL_TRACE, capacities);
    for (const name of P.policyNames) {
      assert.ok(name in all, 'missing policy: ' + name);
      assert.strictEqual(all[name].length, capacities.length);
    }
  });

  test('all policies present', () => {
    const all = S.computeAllMRCs(P.policyNames, SMALL_TRACE, [10]);
    assert.strictEqual(Object.keys(all).length, 6);
  });
});


// ---------------------------------------------------------------------------
// Scan race model used by the landing comparison
// ---------------------------------------------------------------------------

describe('scan race model', () => {
  test('guided scan step produces exact LRU/ARC race totals and complete frames', () => {
    const race = App.buildScanRace(App.buildDemoSteps()[0], W, S);
    assert.ok(race.arcHits > race.lruHits);
    assert.strictEqual(race.lruHits, 634);
    assert.strictEqual(race.arcHits, 1715);
    assert.strictEqual(race.saved, 1081);
    assert.strictEqual(race.requests, 10000);

    const finalFrame = race.frames[race.frames.length - 1];
    assert.strictEqual(finalFrame.requests, race.requests);
    assert.strictEqual(finalFrame.lru, race.lruHits);
    assert.strictEqual(finalFrame.arc, race.arcHits);
    assert.strictEqual(race.frames[0].requests, 0);
    assert.strictEqual(race.frames[0].lru, 0);
    assert.strictEqual(race.frames[0].arc, 0);
    for (let i = 1; i < race.frames.length; i++) {
      assert.ok(race.frames[i].requests >= race.frames[i - 1].requests);
      assert.ok(race.frames[i].lru >= race.frames[i - 1].lru);
      assert.ok(race.frames[i].arc >= race.frames[i - 1].arc);
    }
  });

  test('first 200-row burst replaces the LRU hot set while ARC protects repeated keys', () => {
    const race = App.buildScanRace(App.buildDemoSteps()[0], W, S);
    const at = n => race.frames.find(frame => frame.requests === n);
    assert.deepStrictEqual(race.bursts[0], { start: 250, length: 200 });
    assert.deepStrictEqual([250, 400, 420, 440, 450].map(n => at(n).recency.hot), [50, 36, 23, 8, 0]);
    assert.strictEqual(at(250).recency.scan, 0); // random row: reads are not scans
    assert.strictEqual(at(450).recency.cells, 'S'.repeat(200));
    assert.strictEqual(at(450).t1.cells, 'S'.repeat(157));
    assert.strictEqual(at(250).t2.cells, 'H'.repeat(43));
    assert.deepStrictEqual(at(450).t2, at(250).t2);
  });

  test('every scan completely flushes LRU and leaves hot keys in ARC T2', () => {
    const race = App.buildScanRace(App.buildDemoSteps()[0], W, S);
    assert.strictEqual(race.bursts.length, 39);
    for (const burst of race.bursts) {
      const start = race.frames.find(f => f.requests === burst.start);
      const end = race.frames.find(f => f.requests === burst.start + burst.length);
      assert.ok(start.recency.hot > 0);
      assert.strictEqual(end.recency.hot, 0);
      assert.strictEqual(end.recency.scan, race.capacity);
      assert.ok(end.t2.hot >= 43);
      assert.strictEqual(end.t2.hot, start.t2.hot);
    }
  });

  test('all snapshots respect capacity and separate hot, scan and random rows', () => {
    for (const capacity of [1, 37, 150, 200]) {
      const race = App.buildScanRace({ ...App.buildDemoSteps()[0], capacity }, W, S);
      assert.strictEqual(race.frames.length, 1001);
      for (const { recency, t1, t2 } of race.frames) {
        assert.ok(recency.cells.length <= capacity);
        assert.ok(t1.cells.length + t2.cells.length <= capacity);
        for (const list of [recency, t1, t2]) {
          assert.match(list.cells, /^[HSR]*$/);
          assert.strictEqual(list.hot, (list.cells.match(/H/g) || []).length);
          assert.strictEqual(list.scan, (list.cells.match(/S/g) || []).length);
        }
      }
    }
  });

  test('slot order, ARC split and hit counters match direct replay at every sample', () => {
    const step = App.buildDemoSteps()[0];
    const trace = W.workloads[step.workload].generate(step.params);
    const race = App.buildScanRace(step, W, S);
    const lru = P.createLRU(step.capacity);
    const arc = P.createARC(step.capacity);
    const kinds = new Map();
    const encode = keys => keys.map(key => kinds.get(key)).reverse().join('');
    let i = 0;
    for (const frame of race.frames) {
      while (i < frame.requests) {
        const key = trace[i];
        kinds.set(key, key.startsWith('hot:') ? 'H' : i >= 250 && i % 250 < 200 ? 'S' : 'R');
        lru.access(key);
        arc.access(key);
        i++;
      }
      const split = arc.getStats().t1;
      assert.strictEqual(frame.recency.cells, encode(lru.keys()));
      assert.strictEqual(frame.t1.cells, encode(arc.keys().slice(0, split)));
      assert.strictEqual(frame.t2.cells, encode(arc.keys().slice(split)));
      assert.strictEqual(frame.lru, lru.getStats().hits);
      assert.strictEqual(frame.arc, arc.getStats().hits);
    }
  });

  test('a truncated final scan includes the exact last request and repeats deterministically', () => {
    const step = App.buildDemoSteps()[0];
    Object.assign(step.params, { n: 379, scanInterval: 301, seed: 77 });
    const race = App.buildScanRace(step, W, S);
    assert.deepStrictEqual(race.frames, App.buildScanRace(step, W, S).frames);
    const last = race.frames.at(-1);
    assert.strictEqual(last.requests, 379);
    assert.strictEqual(last.recency.scan, 78);
    assert.strictEqual(last.t1.scan + last.t2.scan, 78);
  });

  test('mutated seed and capacity match an independent simulation and change totals', () => {
    const baseStep = App.buildDemoSteps()[0];
    const baseRace = App.buildScanRace(baseStep, W, S);
    const mutatedStep = JSON.parse(JSON.stringify(baseStep));
    mutatedStep.params.seed = 43;
    mutatedStep.capacity = 150;

    const race = App.buildScanRace(mutatedStep, W, S);
    const trace = W.workloads[mutatedStep.workload].generate(mutatedStep.params);
    const independent = S.runAll(['LRU', 'ARC'], mutatedStep.capacity, trace, {
      timelineWindows: Math.max(1, Math.floor(trace.length / 10)),
    });
    const independentLRU = independent.find((r) => r.policy === 'LRU');
    const independentARC = independent.find((r) => r.policy === 'ARC');

    assert.strictEqual(race.lruHits, independentLRU.hits);
    assert.strictEqual(race.arcHits, independentARC.hits);
    assert.strictEqual(race.saved, independentARC.hits - independentLRU.hits);
    assert.notStrictEqual(race.lruHits, baseRace.lruHits);
    assert.notStrictEqual(race.arcHits, baseRace.arcHits);
    assert.notStrictEqual(race.saved, baseRace.saved);
    assert.ok(race.arcHits > race.lruHits);
  });
});

// ---------------------------------------------------------------------------
// Integration: full pipeline
// ---------------------------------------------------------------------------

describe('integration: generate -> simulate -> MRC', () => {
  test('full pipeline produces valid results for all workloads', () => {
    for (const wname of W.workloadNames) {
      if (wname === 'custom') continue;
      const trace = W.workloads[wname].generate({ seed: 42, n: 500 });
      const results = S.runAll(P.policyNames, 20, trace);
      assert.strictEqual(results.length, 6, wname);
      for (const r of results) {
        assert.ok(r.hitRate >= 0 && r.hitRate <= 1, wname + '/' + r.policy + ' hitRate');
        assert.strictEqual(r.hits + r.misses, r.totalAccesses, wname + '/' + r.policy);
      }
    }
  });

  test('full pipeline with custom trace', () => {
    const trace = W.parseCustomTrace('GET user:1\nGET user:2\nGET user:1\nGET user:3');
    const results = S.runAll(P.policyNames, 2, trace);
    assert.strictEqual(results.length, 6);
    for (const r of results) {
      assert.strictEqual(r.totalAccesses, 4);
    }
  });

  test('scan workload: ARC/S3-FIFO hit rate > LRU hit rate', () => {
    const trace = W.fullTableScan(42, 5000, 2000, 50, 300);
    const results = S.runAll(P.policyNames, 50, trace);
    const byName = {};
    results.forEach((r) => { byName[r.policy] = r; });
    assert.ok(
      byName['ARC'].hitRate > byName['LRU'].hitRate,
      'ARC should beat LRU on scan: ARC=' + byName['ARC'].hitRate + ' LRU=' + byName['LRU'].hitRate
    );
    assert.ok(
      byName['S3-FIFO'].hitRate > byName['LRU'].hitRate,
      'S3-FIFO should beat LRU on scan: S3=' + byName['S3-FIFO'].hitRate + ' LRU=' + byName['LRU'].hitRate
    );
  });
});
