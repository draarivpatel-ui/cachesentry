/**
 * CacheSentry - src/simulate.js
 * Runs workload traces against cache policies and collects observability metrics.
 * Zero DOM dependencies. Works in browser and Node.js.
 *
 * All figures are deterministic simulation outputs, NOT live telemetry.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./policies.js'));
  } else {
    root.CacheSim = factory(root.CachePolicies);
  }
})(typeof self !== 'undefined' ? self : this, function (CachePolicies) {
  'use strict';

  // Cost model constants (deterministic estimates, clearly labeled as a model)
  var COST_MODEL = {
    originReadMs: 2.0,       // estimated origin/database read latency per miss (ms)
    cacheHitMs: 0.05,        // estimated cache hit latency (ms)
    bytePerEntry: 1024,      // assumed average bytes per cache entry (1 KB)
    originByteCost: 1024,    // bytes read from origin per miss
  };

  /**
   * Run a single policy against a trace and collect full metrics.
   * @param {string} policyName - one of CachePolicies.policyNames
   * @param {number} capacity - cache capacity (number of entries)
   * @param {string[]} trace - array of key strings
   * @param {object} options - { timelineWindows: number }
   */
  function runPolicy(policyName, capacity, trace, options) {
    options = options || {};
    var timelineWindows = options.timelineWindows || 20;
    var cache = CachePolicies.create(policyName, capacity);
    var n = trace.length;

    var hits = 0, misses = 0, evictions = 0, ghostHits = 0;
    var totalLatency = 0;
    var latencies = [];
    var timeline = new Array(timelineWindows).fill(0).map(function () { return { hits: 0, total: 0 }; });
    // Null-prototype dictionaries so keys like __proto__, constructor, and
    // toString are counted as ordinary own properties, not inherited ones.
    var keyAccessCount = Object.create(null); // key -> access count (for heatmap)
    var keyHits = Object.create(null);        // key -> hit count
    var keyMisses = Object.create(null);      // key -> miss count
    var keyFirstSeen = Object.create(null);   // key -> first access index

    var windowSize = Math.max(1, Math.floor(n / timelineWindows));

    for (var i = 0; i < n; i++) {
      var key = trace[i];
      var result = cache.access(key);
      var isHit = result.hit;

      if (isHit) { hits++; totalLatency += COST_MODEL.cacheHitMs; latencies.push(COST_MODEL.cacheHitMs); }
      else { misses++; totalLatency += COST_MODEL.originReadMs; latencies.push(COST_MODEL.originReadMs); }
      if (result.evicted) evictions++;
      if (result.ghost) ghostHits++;

      // Timeline bucket
      var w = Math.min(timelineWindows - 1, Math.floor(i / windowSize));
      timeline[w].total++;
      if (isHit) timeline[w].hits++;

      // Per-key hit/miss tracking for topKeys
      if (!keyAccessCount[key]) {
        keyAccessCount[key] = 0;
        keyHits[key] = 0;
        keyMisses[key] = 0;
        keyFirstSeen[key] = i;
      }
      keyAccessCount[key]++;
      if (isHit) keyHits[key]++;
      else keyMisses[key]++;
    }

    var stats = cache.getStats();

    // Modeled latency percentiles (nearest-rank on the two-value step function).
    // These are NOT measured tail latencies. They derive entirely from the fixed
    // cost model (hit = 0.05ms, miss = 2.0ms), so p50/p95 can only ever be one
    // of those two values. Mean latency is the informative metric here.
    var sorted = latencies.slice().sort(function (a, b) { return a - b; });
    var p95Idx = Math.max(0, Math.ceil(0.95 * sorted.length) - 1);
    var p95Latency = sorted.length > 0 ? sorted[p95Idx] : 0;
    var p50Idx = Math.max(0, Math.ceil(0.50 * sorted.length) - 1);
    var p50Latency = sorted.length > 0 ? sorted[p50Idx] : 0;

    // Cost savings vs. no-cache baseline (every access = origin read)
    var baselineCost = n * COST_MODEL.originReadMs;
    var actualCost = totalLatency;
    var costSavedMs = baselineCost - actualCost;
    var originReadsAvoided = hits; // each hit avoids one origin read
    var bytesSaved = originReadsAvoided * COST_MODEL.originByteCost;

    // Timeline hit rates
    var timelineData = timeline.map(function (w) {
      return {
        hits: w.hits,
        total: w.total,
        hitRate: w.total > 0 ? w.hits / w.total : 0,
      };
    });

    // Top-N keys by access count, with per-key hit/miss breakdown
    var sortedKeys = Object.keys(keyAccessCount).sort(function (a, b) {
      return keyAccessCount[b] - keyAccessCount[a];
    });
    var topKeys = sortedKeys.slice(0, 50).map(function (k) {
      return {
        key: k,
        count: keyAccessCount[k],
        hits: keyHits[k],
        misses: keyMisses[k],
        firstSeen: keyFirstSeen[k],
      };
    });

    return {
      policy: policyName,
      capacity: capacity,
      totalAccesses: n,
      hits: hits,
      misses: misses,
      evictions: evictions,
      ghostHits: ghostHits,
      hitRate: n > 0 ? hits / n : 0,
      missRate: n > 0 ? misses / n : 0,
      p50LatencyMs: p50Latency,
      p95LatencyMs: p95Latency,
      avgLatencyMs: n > 0 ? totalLatency / n : 0,
      costSavedMs: costSavedMs,
      originReadsAvoided: originReadsAvoided,
      bytesSaved: bytesSaved,
      timeline: timelineData,
      topKeys: topKeys,
      distinctKeys: sortedKeys.length,
      finalStats: stats,
      costModel: COST_MODEL,
    };
  }

  /**
   * Run all policies against a trace and return a comparison array.
   */
  function runAll(policyNames, capacity, trace, options) {
    return policyNames.map(function (name) {
      return runPolicy(name, capacity, trace, options);
    });
  }

  // Sample only the demo pair. Regular simulations and MRCs never copy resident keys.
  function scanFrames(trace, capacity, bursts) {
    const lru = CachePolicies.create('LRU', capacity);
    const arc = CachePolicies.create('ARC', capacity);
    const scan = new Uint8Array(trace.length);
    for (const { start, length } of bursts) scan.fill(1, start, start + length);

    // Each resident slot represents the last access to its key. No ghost entries.
    const kinds = new Map();
    function slots(keys) {
      const cells = keys.reverse().map(key => kinds.get(key)).join('');
      return { cells, hot: cells.split('H').length - 1, scan: cells.split('S').length - 1 };
    }

    function snapshot(requests) {
      const stats = arc.getStats();
      const keys = arc.keys(); // T1 then T2, oldest first within each list
      return {
        requests, lru: lru.getStats().hits, arc: stats.hits,
        recency: slots(lru.keys()),
        t1: slots(keys.slice(0, stats.t1)),
        t2: slots(keys.slice(stats.t1)),
      };
    }

    const frames = [snapshot(0)];
    trace.forEach((key, i) => {
      kinds.set(key, scan[i] ? 'S' : key.startsWith('hot:') ? 'H' : 'R');
      lru.access(key);
      arc.access(key);
      if ((i + 1) % 10 === 0 || i + 1 === trace.length) frames.push(snapshot(i + 1));
    });
    return frames;
  }

  /**
   * Lightweight hits-only run for async MRC batch computation.
   * Skips latency arrays, per-key dictionaries, timeline buckets, and sorts.
   * Returns just { capacity, hitRate, missRate } per capacity.
   */
  function runPolicyHitsOnly(policyName, capacity, trace) {
    var cache = CachePolicies.create(policyName, capacity);
    var hits = 0;
    var n = trace.length;
    for (var i = 0; i < n; i++) {
      if (cache.access(trace[i]).hit) hits++;
    }
    var hitRate = n > 0 ? hits / n : 0;
    return { capacity: capacity, hitRate: hitRate, missRate: 1 - hitRate };
  }

  /**
   * Compute a Miss Ratio Curve (MRC): hit rate at each capacity in a list.
   * Used for the Hit-Rate-vs-Capacity chart.
   */
  function computeMRC(policyName, trace, capacities, options) {
    return capacities.map(function (cap) {
      var r = runPolicy(policyName, cap, trace, options);
      return { capacity: cap, hitRate: r.hitRate, missRate: r.missRate };
    });
  }

  /**
   * Compute MRC for a single policy using the lightweight hits-only loop.
   * Used for async batched MRC computation in the UI.
   */
  function computeMRCHitsOnly(policyName, trace, capacities) {
    return capacities.map(function (cap) {
      return runPolicyHitsOnly(policyName, cap, trace);
    });
  }

  /**
   * Compute MRCs for all policies at once.
   */
  function computeAllMRCs(policyNames, trace, capacities, options) {
    var result = {};
    policyNames.forEach(function (name) {
      result[name] = computeMRC(name, trace, capacities, options);
    });
    return result;
  }

  return {
    scanFrames: scanFrames,
    runPolicy: runPolicy,
    runAll: runAll,
    runPolicyHitsOnly: runPolicyHitsOnly,
    computeMRC: computeMRC,
    computeMRCHitsOnly: computeMRCHitsOnly,
    computeAllMRCs: computeAllMRCs,
    COST_MODEL: COST_MODEL,
  };
});
