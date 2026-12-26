/**
 * CacheSentry - src/workloads.js
 * Deterministic workload trace generators with a seeded PRNG.
 * Zero DOM dependencies. Works in browser and Node.js.
 *
 * All traces are deterministic simulations, NOT live telemetry.
 * Same seed + same parameters always produces the identical key sequence.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CacheWorkloads = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Seeded PRNG - mulberry32 (deterministic, fast, good distribution)
  // ---------------------------------------------------------------------------

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------------------------------------------------------------------------
  // Workload generators
  // Each returns an array of key strings.
  // ---------------------------------------------------------------------------

  /**
   * Zipfian Web API - skewed hot keys.
   * A small number of keys receive the majority of requests (realistic web workload).
   * @param {number} seed - PRNG seed
   * @param {number} n - number of requests
   * @param {number} keySpace - number of distinct keys
   * @param {number} alpha - Zipf skewness (0=uniform, 1=typical web, >1=extreme skew)
   */
  function zipfian(seed, n, keySpace, alpha) {
    if (n === undefined) n = 10000;
    if (alpha === undefined) alpha = 1.0;
    if (keySpace === undefined) keySpace = 1000;
    const rand = mulberry32(seed);
    // Precompute Zipf probabilities using the rejection-inversion method
    const keys = [];
    // Build cumulative distribution
    const cum = new Array(keySpace);
    let sum = 0;
    for (let i = 1; i <= keySpace; i++) {
      sum += 1 / Math.pow(i, alpha);
      cum[i - 1] = sum;
    }
    for (let i = 0; i < keySpace; i++) cum[i] /= sum;

    for (let j = 0; j < n; j++) {
      const r = rand();
      // Binary search in cumulative distribution
      let lo = 0, hi = keySpace - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (cum[mid] < r) lo = mid + 1;
        else hi = mid;
      }
      keys.push('key:' + lo);
    }
    return keys;
  }

  /**
   * Database Full-Table Scan - scan-pollution stress test.
   * A sequential scan reads every row once, polluting the cache with
   * one-time-access keys. LRU collapses here; ARC and S3-FIFO resist.
   * Interleaves periodic hot-key access to show scan resistance.
   * scanInterval is clamped to >= 250 to prevent degenerate trace shapes
   * where 200-op scan bursts dominate the entire trace.
   */
  function fullTableScan(seed, n, keySpace, hotSetSize, scanInterval, onBurst) {
    if (n === undefined) n = 10000;
    if (keySpace === undefined) keySpace = 5000;
    if (hotSetSize === undefined) hotSetSize = 50;
    if (scanInterval === undefined) scanInterval = 500;
    scanInterval = Math.max(250, Math.floor(scanInterval));
    const rand = mulberry32(seed);
    const keys = [];
    let scanPos = 0;
    for (let i = 0; i < n; i++) {
      if (i % scanInterval === 0 && i > 0) {
        // Begin a full-table scan burst: read 200 sequential keys
        const burstLen = Math.min(200, n - i);
        // Random reads also use row: keys. Record actual scan boundaries for playback.
        if (onBurst) onBurst(i, burstLen);
        for (let j = 0; j < burstLen && i < n; j++, i++) {
          keys.push('row:' + (scanPos % keySpace));
          scanPos++;
        }
        i--; // adjust for loop increment
      } else {
        // Normal operation: 80% hot set, 20% random
        if (rand() < 0.8) {
          keys.push('hot:' + Math.floor(rand() * hotSetSize));
        } else {
          keys.push('row:' + Math.floor(rand() * keySpace));
        }
      }
    }
    return keys.slice(0, n);
  }

  /**
   * Shifting Hotspot - working-set phase change mid-trace.
   * First half: hot keys are 0..hotSize. Second half: hot keys shift to a
   * disjoint range. Policies that adapt (ARC) recover faster than static ones.
   */
  function shiftingHotspot(seed, n, keySpace, hotSize) {
    if (n === undefined) n = 10000;
    if (keySpace === undefined) keySpace = 2000;
    if (hotSize === undefined) hotSize = 100;
    const rand = mulberry32(seed);
    const keys = [];
    const midpoint = Math.floor(n / 2);
    for (let i = 0; i < n; i++) {
      const phase = i < midpoint ? 0 : 1;
      const base = phase * Math.floor(keySpace / 2);
      if (rand() < 0.85) {
        // Hot key within current phase's hotspot
        keys.push('k:' + (base + Math.floor(rand() * hotSize)));
      } else {
        // Cold key anywhere
        keys.push('k:' + Math.floor(rand() * keySpace));
      }
    }
    return keys;
  }

  /**
   * Thundering Herd / Cache Stampede - eviction-based expiry approximation.
   *
   * This generator approximates a TTL expiry stampede using cache evictions
   * rather than real time-based invalidation. It does NOT invalidate entries
   * directly and does NOT simulate concurrent workers.
   *
   * Each cycle has two phases:
   *   1. Burst (hotSize requests): all hot keys requested in rapid succession.
   *   2. Cooldown (expiryInterval - hotSize requests): enough distinct cold
   *      keys are streamed to evict the hot set from a capacity-limited cache.
   *      The next burst then hits a cache where the hot keys have been evicted.
   *
   * Whether the next burst actually misses depends on the eviction policy and
   * the cache capacity relative to the hot set and cold stream volume.
   */
  function stampede(seed, n, keySpace, hotSize, expiryInterval) {
    if (n === undefined) n = 10000;
    if (keySpace === undefined) keySpace = 500;
    if (hotSize === undefined) hotSize = 80;
    if (expiryInterval === undefined) expiryInterval = 300;
    const rand = mulberry32(seed);
    const keys = [];
    const coldSpace = Math.max(1, keySpace - hotSize);
    let coldPos = 0;
    for (let i = 0; i < n; i++) {
      const cyclePos = i % expiryInterval;
      if (cyclePos < hotSize) {
        // Stampede burst: all hot keys requested in rapid succession.
        // After the cooldown phase flushed them, these are real misses.
        keys.push('hot:' + cyclePos);
      } else if (cyclePos < hotSize + coldSpace) {
        // Cooldown: stream distinct cold keys to evict the hot set,
        // simulating TTL expiry of all hot keys simultaneously.
        keys.push('cold:' + (coldPos % coldSpace));
        coldPos++;
      } else if (rand() < 0.7) {
        keys.push('hot:' + Math.floor(rand() * hotSize));
      } else {
        keys.push('cold:' + Math.floor(rand() * coldSpace));
      }
    }
    return keys;
  }

  // ---------------------------------------------------------------------------
  // Custom trace parsing
  // ---------------------------------------------------------------------------

  /**
   * Parse a custom trace from pasted text. Supports:
   *   - One key per line:        "user:42"
   *   - CSV:                     "user:42,product:99,user:42"
   *   - Redis-style command lines: "GET user:42" / "SET product:1 value"
   *   - Mixed whitespace/comma separated tokens
   *
   * Commands (GET, SET, DEL, INCR, DECR, HGET, HSET) are recognized ONLY when
   * they appear at the start of a line followed by whitespace. On all other
   * lines every token is preserved verbatim, including tokens like WARN, INFO,
   * GET, or SET that appear as data.
   *
   * Quoted CSV fields (tokens containing double-quote characters) are rejected
   * with a descriptive Error. Use simple delimited keys without quotes.
   *
   * @param {string} text - pasted trace text
   * @returns {string[]} array of key strings
   * @throws {Error} if a non-command line contains double-quote characters
   */
  function parseCustomTrace(text) {
    if (!text || typeof text !== 'string') return [];
    const keys = [];
    const lines = text.split(/\r?\n/);
    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const trimmed = lines[lineIdx].trim();
      if (!trimmed) continue;
      // Explicit command line: starts with a known command + whitespace.
      // Extract the key (2nd token). Values may contain quotes.
      const cmdMatch = trimmed.match(/^(GET|SET|DEL|INCR|DECR|HGET|HSET)\s+(\S+)/i);
      if (cmdMatch) {
        keys.push(cmdMatch[2]);
        continue;
      }
      // Plain delimited input: reject quoted fields, preserve all raw tokens.
      if (trimmed.includes('"')) {
        throw new Error(
          'Quoted CSV fields are not supported (line ' + (lineIdx + 1) + '). ' +
          'Use simple delimited keys without double quotes, e.g. user:42,product:99'
        );
      }
      const tokens = trimmed.split(/[,\s]+/).filter((t) => t.length > 0);
      for (const token of tokens) {
        keys.push(token);
      }
    }
    return keys;
  }

  // ---------------------------------------------------------------------------
  // Workload registry
  // ---------------------------------------------------------------------------

  const workloads = {
    zipfian: {
      label: 'Zipfian Web API',
      description: 'Skewed hot keys - a few keys get most requests (realistic web/API workload). Alpha controls skewness.',
      params: [
        { name: 'seed', label: 'Seed', type: 'number', default: 42, min: 1, max: 999999 },
        { name: 'n', label: 'Requests', type: 'number', default: 10000, min: 100, max: 100000 },
        { name: 'keySpace', label: 'Key Space', type: 'number', default: 1000, min: 10, max: 100000 },
        { name: 'alpha', label: 'Skew (α)', type: 'number', default: 1.0, min: 0, max: 3, step: 0.1 },
      ],
      generate: function (params) {
        return zipfian(
          params.seed === undefined ? 42 : params.seed,
          params.n === undefined ? 10000 : params.n,
          params.keySpace === undefined ? 1000 : params.keySpace,
          params.alpha === undefined ? 1.0 : params.alpha
        );
      },
    },
    fullTableScan: {
      label: 'Database Full-Table Scan',
      description: 'Scan-pollution stress test. Periodic sequential scans flush the cache with one-time keys. LRU collapses; ARC and S3-FIFO resist.',
      params: [
        { name: 'seed', label: 'Seed', type: 'number', default: 42, min: 1, max: 999999 },
        { name: 'n', label: 'Requests', type: 'number', default: 10000, min: 100, max: 100000 },
        { name: 'keySpace', label: 'Total Rows', type: 'number', default: 5000, min: 100, max: 100000 },
        { name: 'hotSetSize', label: 'Hot Set Size', type: 'number', default: 50, min: 5, max: 5000 },
        { name: 'scanInterval', label: 'Scan Every', type: 'number', default: 500, min: 250, max: 5000 },
      ],
      generate: function (params, onBurst) {
        return fullTableScan(
          params.seed === undefined ? 42 : params.seed,
          params.n === undefined ? 10000 : params.n,
          params.keySpace === undefined ? 5000 : params.keySpace,
          params.hotSetSize === undefined ? 50 : params.hotSetSize,
          params.scanInterval === undefined ? 500 : params.scanInterval,
          onBurst
        );
      },
    },
    shiftingHotspot: {
      label: 'Shifting Hotspot',
      description: 'Working-set phase change mid-trace. Hot keys move to a disjoint range halfway through. Adaptive policies recover faster.',
      params: [
        { name: 'seed', label: 'Seed', type: 'number', default: 42, min: 1, max: 999999 },
        { name: 'n', label: 'Requests', type: 'number', default: 10000, min: 100, max: 100000 },
        { name: 'keySpace', label: 'Key Space', type: 'number', default: 2000, min: 100, max: 100000 },
        { name: 'hotSize', label: 'Hot Set Size', type: 'number', default: 100, min: 10, max: 5000 },
      ],
      generate: function (params) {
        return shiftingHotspot(
          params.seed === undefined ? 42 : params.seed,
          params.n === undefined ? 10000 : params.n,
          params.keySpace === undefined ? 2000 : params.keySpace,
          params.hotSize === undefined ? 100 : params.hotSize
        );
      },
    },
    stampede: {
      label: 'Thundering Herd / Stampede',
      description: 'Eviction-based expiry approximation. Cold keys flush the hot set between bursts; the next burst re-requests all hot keys. No real invalidation or concurrent workers are simulated.',
      params: [
        { name: 'seed', label: 'Seed', type: 'number', default: 42, min: 1, max: 999999 },
        { name: 'n', label: 'Requests', type: 'number', default: 10000, min: 100, max: 100000 },
        { name: 'keySpace', label: 'Key Space', type: 'number', default: 500, min: 50, max: 10000 },
        { name: 'hotSize', label: 'Hot Set Size', type: 'number', default: 80, min: 10, max: 1000 },
        { name: 'expiryInterval', label: 'Expiry Every', type: 'number', default: 300, min: 50, max: 5000 },
      ],
      generate: function (params) {
        return stampede(
          params.seed === undefined ? 42 : params.seed,
          params.n === undefined ? 10000 : params.n,
          params.keySpace === undefined ? 500 : params.keySpace,
          params.hotSize === undefined ? 80 : params.hotSize,
          params.expiryInterval === undefined ? 300 : params.expiryInterval
        );
      },
    },
    custom: {
      label: 'Custom Trace (Paste/CSV)',
      description: 'Paste simple delimited keys (one per line, comma-separated, or whitespace-separated) or Redis-style "GET key" command lines. Quoted CSV fields are not supported.',
      params: [],
      generate: function (params) {
        return parseCustomTrace(params.text || '');
      },
    },
  };

  const workloadNames = Object.keys(workloads);

  return {
    mulberry32,
    zipfian,
    fullTableScan,
    shiftingHotspot,
    stampede,
    parseCustomTrace,
    workloads,
    workloadNames,
  };
});
