/**
 * CacheSentry - src/policies.js
 * Six deterministic cache eviction engines in pure vanilla JS.
 * Zero DOM dependencies. Works in browser and Node.js.
 *
 * Every policy exposes the same interface:
 *   const cache = Policy.create(capacity, options?)
 *   const result = cache.access(key)  // { hit: boolean, evicted: string|null }
 *   const stats  = cache.getStats()   // policy-specific + common counters
 *   cache.reset()
 *
 * All policies are fully deterministic: same key sequence + same capacity
 * always produces the same hit/miss/eviction outcome.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CachePolicies = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Shared helpers
  // ---------------------------------------------------------------------------

  function makeBaseStats() {
    return {
      accesses: 0,
      hits: 0,
      misses: 0,
      evictions: 0,
      ghostHits: 0,
      capacity: 0,
      size: 0,
    };
  }

  function hitRate(stats) {
    if (stats.accesses === 0) return 0;
    return stats.hits / stats.accesses;
  }

  // ---------------------------------------------------------------------------
  // 1. LRU - Least Recently Used
  //    Evicts the key whose last access is oldest. Uses a Map (insertion-ordered)
  //    where we delete+re-set on each access to move the key to the "most recent" end.
  // ---------------------------------------------------------------------------

  function createLRU(capacity) {
    if (capacity <= 0) throw new Error('Capacity must be > 0');
    const map = new Map(); // key -> value; iteration order = LRU order (oldest first)
    const stats = makeBaseStats();
    stats.capacity = capacity;

    function access(key) {
      stats.accesses++;
      if (map.has(key)) {
        stats.hits++;
        // Move to most-recently-used end
        const v = map.get(key);
        map.delete(key);
        map.set(key, v);
        stats.size = map.size;
        return { hit: true, evicted: null };
      }
      stats.misses++;
      let evicted = null;
      if (map.size >= capacity) {
        const oldestKey = map.keys().next().value;
        map.delete(oldestKey);
        evicted = oldestKey;
        stats.evictions++;
      }
      map.set(key, true);
      stats.size = map.size;
      return { hit: false, evicted };
    }

    function getStats() {
      return Object.assign({}, stats, { hitRate: hitRate(stats), size: map.size });
    }

    function reset() {
      map.clear();
      const fresh = makeBaseStats();
      fresh.capacity = capacity;
      Object.keys(fresh).forEach((k) => { stats[k] = fresh[k]; });
    }

    function keys() { return Array.from(map.keys()); }

    return { access, getStats, reset, keys, name: 'LRU' };
  }

  // ---------------------------------------------------------------------------
  // 2. LFU - Least Frequently Used (O(1) bucketed, deterministic tie-breaking)
  //    Evicts the key with the lowest access frequency. Ties broken by
  //    least-recently-used among the tied keys (deterministic).
  //
  //    Uses the classic O(1) frequency-bucket design:
  //      keyToFreq:  Map key -> frequency count
  //      freqToKeys: Map freq -> Set of keys (insertion-ordered = LRU within bucket)
  //      minFreq:    pointer to the current minimum frequency bucket
  //
  //    All operations (hit, miss, evict) are O(1). The previous implementation
  //    scanned all entries on every eviction (O(capacity)), causing a 30.8s
  //    freeze at n=100,000 / capacity=50,000. This version completes the same
  //    workload in well under 1 second.
  // ---------------------------------------------------------------------------

  function createLFU(capacity) {
    if (capacity <= 0) throw new Error('Capacity must be > 0');
    const keyToFreq = new Map();  // key -> freq count
    const freqToKeys = new Map(); // freq -> Set of keys (insertion order = LRU within freq)
    let minFreq = 0;
    const stats = makeBaseStats();
    stats.capacity = capacity;

    function addToFreqBucket(key, freq) {
      if (!freqToKeys.has(freq)) freqToKeys.set(freq, new Set());
      freqToKeys.get(freq).add(key);
      keyToFreq.set(key, freq);
    }

    function removeFromFreqBucket(key, freq) {
      const bucket = freqToKeys.get(freq);
      if (bucket) {
        bucket.delete(key);
        if (bucket.size === 0) {
          freqToKeys.delete(freq);
        }
      }
      keyToFreq.delete(key);
    }

    function access(key) {
      stats.accesses++;
      if (keyToFreq.has(key)) {
        stats.hits++;
        const oldFreq = keyToFreq.get(key);
        const newFreq = oldFreq + 1;
        // Move key from oldFreq bucket to newFreq bucket (preserves LRU order:
        // re-inserting at the end of the new bucket makes it the most recently used)
        removeFromFreqBucket(key, oldFreq);
        addToFreqBucket(key, newFreq);
        if (oldFreq === minFreq && !freqToKeys.has(oldFreq)) {
          minFreq = newFreq;
        }
        stats.size = keyToFreq.size;
        return { hit: true, evicted: null };
      }
      stats.misses++;
      let evicted = null;
      if (keyToFreq.size >= capacity) {
        // Evict from the minFreq bucket. Set iteration order is insertion order,
        // so the first key is the least-recently-used among the min-freq ties.
        const bucket = freqToKeys.get(minFreq);
        if (bucket && bucket.size > 0) {
          const candidate = bucket.values().next().value;
          removeFromFreqBucket(candidate, minFreq);
          evicted = candidate;
          stats.evictions++;
        }
      }
      // Insert new key with freq=1
      addToFreqBucket(key, 1);
      minFreq = 1;
      stats.size = keyToFreq.size;
      return { hit: false, evicted };
    }

    function getStats() {
      return Object.assign({}, stats, { hitRate: hitRate(stats), size: keyToFreq.size });
    }

    function reset() {
      keyToFreq.clear();
      freqToKeys.clear();
      minFreq = 0;
      const fresh = makeBaseStats();
      fresh.capacity = capacity;
      Object.keys(fresh).forEach((k) => { stats[k] = fresh[k]; });
    }

    function keys() { return Array.from(keyToFreq.keys()); }

    return { access, getStats, reset, keys, name: 'LFU' };
  }

  // ---------------------------------------------------------------------------
  // 3. FIFO - First In First Out
  //    Evicts the key that was inserted earliest, regardless of access pattern.
  // ---------------------------------------------------------------------------

  function createFIFO(capacity) {
    if (capacity <= 0) throw new Error('Capacity must be > 0');
    const queue = [];       // insertion order
    const inCache = new Set();
    const stats = makeBaseStats();
    stats.capacity = capacity;

    function access(key) {
      stats.accesses++;
      if (inCache.has(key)) {
        stats.hits++;
        stats.size = inCache.size;
        return { hit: true, evicted: null };
      }
      stats.misses++;
      let evicted = null;
      if (inCache.size >= capacity) {
        evicted = queue.shift();
        inCache.delete(evicted);
        stats.evictions++;
      }
      queue.push(key);
      inCache.add(key);
      stats.size = inCache.size;
      return { hit: false, evicted };
    }

    function getStats() {
      return Object.assign({}, stats, { hitRate: hitRate(stats), size: inCache.size });
    }

    function reset() {
      queue.length = 0;
      inCache.clear();
      const fresh = makeBaseStats();
      fresh.capacity = capacity;
      Object.keys(fresh).forEach((k) => { stats[k] = fresh[k]; });
    }

    function keys() { return Array.from(queue); }

    return { access, getStats, reset, keys, name: 'FIFO' };
  }

  // ---------------------------------------------------------------------------
  // 4. CLOCK - Second-Chance approximation of LRU
  //    Circular buffer with a "referenced" bit. On eviction, the hand sweeps:
  //    if bit=1, clear it and advance (second chance); if bit=0, evict.
  // ---------------------------------------------------------------------------

  function createCLOCK(capacity) {
    capacity = Math.floor(capacity);
    if (capacity <= 0) throw new Error('Capacity must be > 0');
    const slots = new Array(capacity).fill(null); // each: { key, ref } or null
    const index = new Map(); // key -> slot position
    let hand = 0;
    const stats = makeBaseStats();
    stats.capacity = capacity;

    function access(key) {
      stats.accesses++;
      if (index.has(key)) {
        stats.hits++;
        const pos = index.get(key);
        slots[pos].ref = 1; // give a second chance
        stats.size = index.size;
        return { hit: true, evicted: null };
      }
      stats.misses++;
      let evicted = null;
      if (index.size >= capacity) {
        // Sweep the hand until we find a slot with ref=0
        while (true) {
          const slot = slots[hand];
          if (slot === null) break; // shouldn't happen when full, safety
          if (slot.ref === 1) {
            slot.ref = 0;
            hand = (hand + 1) % capacity;
          } else {
            // Evict this one
            evicted = slot.key;
            index.delete(slot.key);
            slots[hand] = { key, ref: 1 };
            index.set(key, hand);
            hand = (hand + 1) % capacity;
            stats.evictions++;
            break;
          }
        }
      } else {
        // Find a free slot
        while (slots[hand] !== null) {
          hand = (hand + 1) % capacity;
        }
        slots[hand] = { key, ref: 1 };
        index.set(key, hand);
        hand = (hand + 1) % capacity;
      }
      stats.size = index.size;
      return { hit: false, evicted };
    }

    function getStats() {
      return Object.assign({}, stats, { hitRate: hitRate(stats), size: index.size });
    }

    function reset() {
      slots.fill(null);
      index.clear();
      hand = 0;
      const fresh = makeBaseStats();
      fresh.capacity = capacity;
      Object.keys(fresh).forEach((k) => { stats[k] = fresh[k]; });
    }

    function keys() { return Array.from(index.keys()); }

    return { access, getStats, reset, keys, name: 'CLOCK' };
  }

  // ---------------------------------------------------------------------------
  // 5. ARC - Adaptive Replacement Cache
  //    Four lists: T1 (recent, first-seen), T2 (frequent, seen 2+ times),
  //    B1 (ghost of T1 evictions), B2 (ghost of T2 evictions).
  //    Adaptive parameter p balances recency vs frequency.
  //    Based on: Megiddo & Modha, "ARC: A Self-Tuning, Low Overhead Replacement
  //    Cache" (FAST 2003).
  //
  //    Faithful implementation notes:
  //    - p adaptation uses real-valued delta: max(1, |B2|/|B1|) on B1 ghost hit,
  //      max(1, |B1|/|B2|) on B2 ghost hit. No Math.ceil (the paper uses the
  //      real-valued ratio, clamped to [0, c]).
  //    - Case IV uses exact equality |T1|+|B1| == c per the paper.
  // ---------------------------------------------------------------------------

  function createARC(capacity) {
    if (capacity <= 0) throw new Error('Capacity must be > 0');
    const T1 = new Map(); // key -> true; recency-ordered (oldest first)
    const T2 = new Map(); // key -> true; recency-ordered
    const B1 = new Map(); // ghost keys evicted from T1
    const B2 = new Map(); // ghost keys evicted from T2
    let p = 0;            // adaptive target size for T1 (0..capacity, real-valued)
    const stats = makeBaseStats();
    stats.capacity = capacity;
    stats.p = 0;

    function t1t2Size() { return T1.size + T2.size; }

    function moveToMRU(map, key) {
      const v = map.get(key);
      map.delete(key);
      map.set(key, v);
    }

    function trimGhost(map) {
      while (map.size > capacity) {
        const k = map.keys().next().value;
        map.delete(k);
      }
    }

    function replace(fromB2) {
      // Evict from T1 or T2 based on p.
      // Paper REPLACE(x, p):
      //   if |T1| >= 1 and (|T1| > p or (x in B2 and |T1| == p)):
      //     move LRU of T1 to MRU of B1
      //   else:
      //     move LRU of T2 to MRU of B2
      if (T1.size > 0 && (T1.size > p || (fromB2 && T1.size === p))) {
        const oldest = T1.keys().next().value;
        T1.delete(oldest);
        B1.set(oldest, true);
        trimGhost(B1);
        stats.evictions++;
        return oldest;
      } else if (T2.size > 0) {
        const oldest = T2.keys().next().value;
        T2.delete(oldest);
        B2.set(oldest, true);
        trimGhost(B2);
        stats.evictions++;
        return oldest;
      }
      // Fallback: evict from T1 if T2 empty
      if (T1.size > 0) {
        const oldest = T1.keys().next().value;
        T1.delete(oldest);
        B1.set(oldest, true);
        trimGhost(B1);
        stats.evictions++;
        return oldest;
      }
      return null;
    }

    function access(key) {
      stats.accesses++;

      // Case I: key in T1 or T2 -> cache hit
      if (T1.has(key)) {
        stats.hits++;
        T1.delete(key);
        T2.set(key, true);
        stats.size = t1t2Size();
        stats.p = p;
        return { hit: true, evicted: null };
      }
      if (T2.has(key)) {
        stats.hits++;
        moveToMRU(T2, key);
        stats.size = t1t2Size();
        stats.p = p;
        return { hit: true, evicted: null };
      }

      // Case II: key in B1 (ghost hit from T1)
      if (B1.has(key)) {
        stats.misses++;
        stats.ghostHits++;
        // Adapt: increase p (favor recency). Canonical ARC (Megiddo & Modha):
        // p = min(c, p + max(1, |B2|/|B1|))  [real-valued ratio, no ceiling]
        const delta = Math.max(1, B2.size / B1.size);
        p = Math.min(capacity, p + delta);
        B1.delete(key);
        let evicted = null;
        if (t1t2Size() >= capacity) {
          evicted = replace(false);
        }
        T2.set(key, true);
        stats.size = t1t2Size();
        stats.p = p;
        return { hit: false, evicted, ghost: true };
      }

      // Case III: key in B2 (ghost hit from T2)
      if (B2.has(key)) {
        stats.misses++;
        stats.ghostHits++;
        // Adapt: decrease p (favor frequency). Canonical ARC (Megiddo & Modha):
        // p = max(0, p - max(1, |B1|/|B2|))  [real-valued ratio, no ceiling]
        const delta = Math.max(1, B1.size / B2.size);
        p = Math.max(0, p - delta);
        B2.delete(key);
        let evicted = null;
        if (t1t2Size() >= capacity) {
          evicted = replace(true);
        }
        T2.set(key, true);
        stats.size = t1t2Size();
        stats.p = p;
        return { hit: false, evicted, ghost: true };
      }

      // Case IV: completely new key (not in T1, T2, B1, or B2)
      // Paper Case IV (Megiddo & Modha FAST 2003 Figure 4):
      //   if |T1| + |B1| == c:
      //     if |T1| < c: delete LRU in B1, then REPLACE
      //     else:        delete LRU in T1 (do not insert into B1)
      //   else if |T1| + |B1| < c:
      //     if |T1|+|T2|+|B1|+|B2| >= 2c: delete LRU in B2
      //     REPLACE
      //   insert key at MRU in T1
      stats.misses++;
      let evicted = null;
      if (t1t2Size() >= capacity) {
        if (T1.size + B1.size === capacity) {
          // L1 (T1+B1) is exactly full
          if (T1.size < capacity) {
            // T1 not full: remove LRU from B1, then REPLACE
            const b1Oldest = B1.keys().next().value;
            B1.delete(b1Oldest);
            evicted = replace(false);
          } else {
            // T1 is exactly full (|T1| = c, |B1| = 0): delete LRU of T1
            // without inserting into B1 to preserve |T1| + |B1| <= c
            evicted = T1.keys().next().value;
            T1.delete(evicted);
            stats.evictions++;
          }
        } else {
          // L1 not full (|T1|+|B1| < c) but total cache (T1+T2) is full:
          // trim B2 if total footprint >= 2c, then REPLACE
          const total = t1t2Size() + B1.size + B2.size;
          if (total >= 2 * capacity && B2.size > 0) {
            const b2Oldest = B2.keys().next().value;
            B2.delete(b2Oldest);
          }
          evicted = replace(false);
        }
      }
      T1.set(key, true);
      stats.size = t1t2Size();
      stats.p = p;
      return { hit: false, evicted };
    }

    function getStats() {
      return Object.assign({}, stats, {
        hitRate: hitRate(stats),
        size: t1t2Size(),
        p,
        t1: T1.size,
        t2: T2.size,
        b1: B1.size,
        b2: B2.size,
      });
    }

    function reset() {
      T1.clear(); T2.clear(); B1.clear(); B2.clear();
      p = 0;
      const fresh = makeBaseStats();
      fresh.capacity = capacity;
      Object.keys(fresh).forEach((k) => { stats[k] = fresh[k]; });
      stats.p = 0;
    }

    function keys() { return [...Array.from(T1.keys()), ...Array.from(T2.keys())]; }

    return { access, getStats, reset, keys, name: 'ARC' };
  }

  // ---------------------------------------------------------------------------
  // 6. S3-FIFO variant - Small/Main/Ghost three-queue scan-resistant eviction
  //
  //    Reference paper: Yang et al., "FIFO Queues Are All You Need for Cache
  //    Eviction" (SOSP 2023), Section 4.1 and Algorithm 1.
  //
  //    This is a VARIANT of S3-FIFO, not a faithful reimplementation. The
  //    following implementation choices differ from the paper:
  //
  //    1. Frequency counter starts at 1 on insertion and increments without
  //       a cap (the paper caps hits at 3 per Section 4.1).
  //    2. Promotion from small to main preserves the accumulated frequency
  //       (the paper clears moved access bits).
  //    3. Ghost admission starts the frequency counter at 1 (the paper's
  //       Algorithm 1 admits ghost hits with different counter semantics).
  //    4. The ghost queue is bounded by total capacity (the paper sizes the
  //       ghost queue like the main queue, i.e. ~90% of capacity; at
  //       capacity 200 that means 180 ghost entries here vs the paper's
  //       smaller bound).
  //
  //    Structure:
  //    - Small FIFO queue (10% of capacity): new keys enter here. Items are
  //      evicted quickly from small unless accessed a second time (freq>1),
  //      in which case they graduate to the Main queue.
  //    - Main FIFO queue (90%): items here have been accessed 2+ times.
  //      Evicted from main only when freq counter drops to 0. On each eviction
  //      sweep, keys with freq > 0 get a second chance: freq is decremented by
  //      1 and the key is reinserted at the tail.
  //    - Ghost queue: tracks recently evicted keys from small. A ghost hit
  //      promotes the key directly into Main on reinsertion.
  // ---------------------------------------------------------------------------

  // Single-slot degenerate case of S3-FIFO (capacity === 1): the small queue
  // holds the only slot and the main queue has capacity 0, so graduation into
  // main is impossible. Every miss evicts the current occupant before
  // inserting (evict-before-insert FIFO semantics); ghost tracking is
  // preserved for stats consistency.
  function createS3FIFOSingleSlot() {
    const capacity = 1;
    let slot = null; // the single cached key (lives in small); main stays empty
    const ghost = [];
    const ghostSet = new Set();
    const stats = makeBaseStats();
    stats.capacity = capacity;

    function access(key) {
      stats.accesses++;
      if (slot === key) {
        stats.hits++;
        stats.size = 1;
        return { hit: true, evicted: null };
      }
      stats.misses++;
      const isGhost = ghostSet.has(key);
      if (isGhost) {
        stats.ghostHits++;
        ghostSet.delete(key);
        const gi = ghost.indexOf(key);
        if (gi >= 0) ghost.splice(gi, 1);
      }
      let evicted = null;
      if (slot !== null) {
        evicted = slot;
        ghost.push(slot);
        ghostSet.add(slot);
        while (ghost.length > capacity) {
          const g = ghost.shift();
          ghostSet.delete(g);
        }
        stats.evictions++;
      }
      slot = key;
      stats.size = 1;
      return { hit: false, evicted, ghost: isGhost };
    }

    function getStats() {
      const size = slot === null ? 0 : 1;
      return Object.assign({}, stats, {
        hitRate: hitRate(stats),
        size,
        smallSize: size,
        mainSize: 0,
        ghostSize: ghostSet.size,
        smallCap: 1,
        mainCap: 0,
      });
    }

    function reset() {
      slot = null;
      ghost.length = 0;
      ghostSet.clear();
      const fresh = makeBaseStats();
      fresh.capacity = capacity;
      Object.keys(fresh).forEach((k) => { stats[k] = fresh[k]; });
    }

    function keys() { return slot === null ? [] : [slot]; }

    return { access, getStats, reset, keys, name: 'S3-FIFO' };
  }

  function createS3FIFO(capacity) {
    if (capacity <= 0) throw new Error('Capacity must be > 0');
    // Capacity 1 degenerates (smallCap=1, mainCap=0): graduation into a
    // zero-capacity main queue would let size exceed capacity. Delegate to
    // the single-slot implementation so size <= capacity holds for every
    // capacity >= 1.
    if (capacity === 1) return createS3FIFOSingleSlot();
    const smallCap = Math.max(1, Math.floor(capacity * 0.1));
    const mainCap = capacity - smallCap;
    // Variant choice: the small-queue frequency counter is uncapped (increments
    // on every hit without bound). The main-queue counter is capped at 3.
    // The SOSP'23 paper caps all counters at 3 and clears moved access bits.
    const MAX_FREQ = 3;

    const small = [];        // FIFO queue of keys in small
    const smallFreq = new Map(); // key -> frequency count (while in small)
    const main = [];         // FIFO queue of keys in main
    const mainFreq = new Map();  // key -> frequency count (while in main, capped at 3)
    const ghost = [];        // FIFO ghost queue (keys evicted from small)
    const ghostSet = new Set();
    const inSmall = new Set();
    const inMain = new Set();

    const stats = makeBaseStats();
    stats.capacity = capacity;

    function evictFromSmall() {
      while (small.length > 0) {
        const key = small[0];
        const f = smallFreq.get(key) || 0;
        if (f > 1) {
          // Graduate to main. Variant choice: promotion preserves the
          // accumulated frequency (capped at MAX_FREQ on entry to main).
          // The SOSP'23 paper clears moved access bits instead.
          small.shift();
          smallFreq.delete(key);
          inSmall.delete(key);
          let graduationEvicted = null;
          if (main.length >= mainCap) {
            graduationEvicted = evictFromMain();
          }
          main.push(key);
          mainFreq.set(key, Math.min(f, MAX_FREQ));
          inMain.add(key);
          // Non-null when graduation itself evicted a key from main
          return graduationEvicted;
        }
        // freq <= 1: evict to ghost
        small.shift();
        smallFreq.delete(key);
        inSmall.delete(key);
        ghost.push(key);
        ghostSet.add(key);
        // Variant choice: ghost queue bounded by total capacity.
        // The SOSP'23 paper sizes the ghost queue like the main queue (~90%).
        while (ghost.length > capacity) {
          const g = ghost.shift();
          ghostSet.delete(g);
        }
        stats.evictions++;
        return key;
      }
      return null;
    }

    function evictFromMain() {
      while (main.length > 0) {
        const key = main[0];
        const f = mainFreq.get(key) || 0;
        if (f > 0) {
          // Second chance: decrement freq, reinsert at tail.
          // Keys with freq > 0 survive one sweep; freq reaches 0 and the key
          // is evicted on the next sweep past it.
          main.shift();
          mainFreq.set(key, f - 1);
          main.push(key);
        } else {
          main.shift();
          mainFreq.delete(key);
          inMain.delete(key);
          stats.evictions++;
          return key;
        }
      }
      return null;
    }

    function access(key) {
      stats.accesses++;

      // Hit in small
      if (inSmall.has(key)) {
        stats.hits++;
        smallFreq.set(key, (smallFreq.get(key) || 0) + 1);
        stats.size = inSmall.size + inMain.size;
        return { hit: true, evicted: null };
      }

      // Hit in main (freq capped at MAX_FREQ = 3)
      if (inMain.has(key)) {
        stats.hits++;
        const cur = mainFreq.get(key) || 0;
        mainFreq.set(key, Math.min(cur + 1, MAX_FREQ));
        stats.size = inSmall.size + inMain.size;
        return { hit: true, evicted: null };
      }

      // Miss - check ghost
      stats.misses++;
      let evicted = null;
      const isGhost = ghostSet.has(key);
      if (isGhost) {
        stats.ghostHits++;
        ghostSet.delete(key);
        const gi = ghost.indexOf(key);
        if (gi >= 0) ghost.splice(gi, 1);
      }

      if (isGhost) {
        // Ghost hit: insert directly into main (bypassing small).
        // Do NOT evict from small here - the key never enters small,
        // so evicting would remove an innocent key while the overall
        // cache may still have free capacity.
        if (inMain.size >= mainCap) {
          const e = evictFromMain();
          if (e !== null && evicted === null) evicted = e;
        }
        main.push(key);
        // Variant choice: ghost admission starts frequency at 1.
        mainFreq.set(key, 1);
        inMain.add(key);
      } else {
        // New key: make room in small, then insert
        if (inSmall.size >= smallCap) {
          evicted = evictFromSmall();
        }
        small.push(key);
        smallFreq.set(key, 1);
        inSmall.add(key);
      }

      stats.size = inSmall.size + inMain.size;
      return { hit: false, evicted, ghost: isGhost };
    }

    function getStats() {
      return Object.assign({}, stats, {
        hitRate: hitRate(stats),
        size: inSmall.size + inMain.size,
        smallSize: inSmall.size,
        mainSize: inMain.size,
        ghostSize: ghostSet.size,
        smallCap,
        mainCap,
      });
    }

    function reset() {
      small.length = 0; main.length = 0; ghost.length = 0;
      smallFreq.clear(); mainFreq.clear();
      ghostSet.clear(); inSmall.clear(); inMain.clear();
      const fresh = makeBaseStats();
      fresh.capacity = capacity;
      Object.keys(fresh).forEach((k) => { stats[k] = fresh[k]; });
    }

    function keys() { return [...Array.from(inSmall), ...Array.from(inMain)]; }

    return { access, getStats, reset, keys, name: 'S3-FIFO' };
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  const policies = {
    LRU: { create: createLRU, label: 'LRU', description: 'Least Recently Used - evicts the least recently accessed key.' },
    LFU: { create: createLFU, label: 'LFU', description: 'Least Frequently Used - evicts the least frequently accessed key (LRU tie-break). O(1) bucketed.' },
    FIFO: { create: createFIFO, label: 'FIFO', description: 'First In First Out - evicts the oldest-inserted key.' },
    CLOCK: { create: createCLOCK, label: 'CLOCK', description: 'Second-Chance - circular buffer with reference bits approximating LRU.' },
    ARC: { create: createARC, label: 'ARC', description: 'Adaptive Replacement Cache - self-tuning recency/frequency balance with ghost lists.' },
    'S3-FIFO': { create: createS3FIFO, label: 'S3-FIFO', description: 'S3-FIFO variant - Small/Main/Ghost queues with uncapped small-queue frequency, frequency-preserving promotion, ghost admission at freq 1, and ghost queue bounded by total capacity. Inspired by Yang et al., "FIFO Queues Are All You Need for Cache Eviction" (SOSP 2023).' },
  };

  const policyNames = Object.keys(policies);

  function create(name, capacity, options) {
    if (!policies[name]) throw new Error('Unknown policy: ' + name);
    return policies[name].create(capacity, options);
  }

  return {
    policies,
    policyNames,
    create,
    // Also export individual creators for direct use
    createLRU,
    createLFU,
    createFIFO,
    createCLOCK,
    createARC,
    createS3FIFO,
  };
});
