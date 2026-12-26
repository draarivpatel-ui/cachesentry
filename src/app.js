/**
 * CacheSentry - src/app.js
 * Interactive Observability Studio UI logic.
 * Depends on: CachePolicies (policies.js), CacheWorkloads (workloads.js), CacheSim (simulate.js)
 */

(function () {
  'use strict';

  var POLICY_COLORS = {
    'LRU': 'var(--policy-lru)',
    'LFU': 'var(--policy-lfu)',
    'FIFO': 'var(--policy-fifo)',
    'CLOCK': 'var(--policy-clock)',
    'ARC': 'var(--policy-arc)',
    'S3-FIFO': 'var(--policy-s3fifo)',
  };

  // Related real-world policies for context only. These are NOT production
  // equivalents: the simulated exact implementations cannot promise equivalent
  // production results. Redis, for example, uses approximate LRU/LFU.
  var RELATED_POLICY = {
    'LRU': 'Related policy: Redis allkeys-lru (Redis uses approximate LRU)',
    'LFU': 'Related policy: Redis allkeys-lfu (Redis uses approximate LFU)',
    'FIFO': 'Related policy: simple queue-based eviction',
    'CLOCK': 'Related policy: Linux page cache clock-sweep',
    'ARC': 'Related policy: ZFS ARC (adaptive hybrid, Megiddo & Modha FAST 2003)',
    'S3-FIFO': 'Related policy: S3-FIFO variant (Yang et al., SOSP 2023)',
  };

  var state = {
    lastResults: null,
    lastMRCs: null,
    lastTrace: null,
    lastWorkloadName: null,
    lastCapacity: null,
    lastHighlight: null,
    lastRecommendation: null,
    demoRunning: false,
    demoStepIndex: 0,
    demoSteps: null,
    resultsStale: false,
    mrcComputeToken: 0,
  };

  // ---------------------------------------------------------------------------
  // DOM helpers
  // ---------------------------------------------------------------------------

  function $(id) { return document.getElementById(id); }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'textContent') node.textContent = attrs[k];
        else if (k === 'className') node.className = attrs[k];
        else node.setAttribute(k, attrs[k]);
      });
    }
    if (children) {
      children.forEach(function (c) { node.appendChild(c); });
    }
    return node;
  }

  function svgEl(tag, attrs) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'textContent') node.textContent = attrs[k];
        else node.setAttribute(k, attrs[k]);
      });
    }
    return node;
  }

  // ---------------------------------------------------------------------------
  // Inline status banner (replaces alert())
  // ---------------------------------------------------------------------------

  var statusTimer = null;

  function showStatus(message, isError) {
    var banner = $('status-banner');
    if (!banner) return;
    banner.textContent = message;
    banner.className = isError ? 'status-banner status-error' : 'status-banner status-info';
    banner.hidden = false;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(function () {
      banner.hidden = true;
    }, isError ? 8000 : 4000);
  }

  // ---------------------------------------------------------------------------
  // Theme toggle
  // ---------------------------------------------------------------------------

  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem('cachesentry-theme'); } catch (e) { /* file:// may block */ }
    var prefersLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
    var theme = saved || (prefersLight ? 'light' : 'dark');
    document.documentElement.setAttribute('data-theme', theme);

    $('theme-toggle').addEventListener('click', function () {
      var current = document.documentElement.getAttribute('data-theme');
      var next = current === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem('cachesentry-theme', next); } catch (e) { /* ignore */ }
    });
  }

  // ---------------------------------------------------------------------------
  // Workload selection & params
  // ---------------------------------------------------------------------------

  function initWorkloadSelect() {
    var select = $('workload-select');
    CacheWorkloads.workloadNames.forEach(function (name) {
      var w = CacheWorkloads.workloads[name];
      var opt = el('option', { value: name, textContent: w.label });
      select.appendChild(opt);
    });

    select.addEventListener('change', function () { renderWorkloadParams(); });
    renderWorkloadParams();
  }

  function renderWorkloadParams() {
    var name = $('workload-select').value;
    var w = CacheWorkloads.workloads[name];
    $('workload-desc').textContent = w.description;

    var container = $('workload-params');
    container.innerHTML = '';

    w.params.forEach(function (p) {
      var group = el('div', { className: 'control-group' });
      var label = el('label', { for: 'param-' + p.name, textContent: p.label });
      var input = el('input', {
        type: p.type,
        id: 'param-' + p.name,
        value: p.default,
        min: p.min,
        max: p.max,
      });
      if (p.step) input.setAttribute('step', p.step);
      // Attach stale-tracking listeners to each dynamically created input
      input.addEventListener('input', markResultsStale);
      input.addEventListener('change', markResultsStale);
      group.appendChild(label);
      group.appendChild(input);
      container.appendChild(group);
    });

    // Show/hide custom trace textarea
    $('custom-trace-group').hidden = name !== 'custom';
  }

  function collectParams() {
    var name = $('workload-select').value;
    var w = CacheWorkloads.workloads[name];
    var params = {};
    w.params.forEach(function (p) {
      var input = $('param-' + p.name);
      if (input) {
        params[p.name] = p.type === 'number' ? Number(input.value) : input.value;
      }
    });
    if (name === 'custom') {
      params.text = $('custom-trace-input').value;
    }
    return { name: name, params: params };
  }

  // ---------------------------------------------------------------------------
  // Input validation (strict integer + domain checks)
  // ---------------------------------------------------------------------------

  /**
   * Validate all inputs before generation. Returns null if valid, or an
   * error message string if invalid. Enforces:
   *   - All numeric inputs are finite, non-empty, and (except Zipf alpha)
   *     strict integers.
   *   - Capacity and counts are >= 1.
   *   - For shifting hotspot: 2 * hotSize <= keySpace.
   *   - Custom trace: non-empty after parsing, bound on request count.
   */
  function validateInputs() {
    var name = $('workload-select').value;
    var w = CacheWorkloads.workloads[name];

    // Capacity must be a strict positive integer
    var capInput = $('capacity-input');
    var capRaw = capInput.value.trim();
    if (capRaw === '') return 'Capacity is required.';
    var capVal = Number(capRaw);
    if (!isFinite(capVal)) return 'Capacity must be a finite number.';
    if (!Number.isInteger(capVal)) return 'Capacity must be a whole number (got ' + capRaw + ').';
    if (capVal < 1) return 'Capacity must be at least 1.';
    if (capVal > 100000) return 'Capacity must be at most 100,000.';

    // Per-workload param validation
    for (var i = 0; i < w.params.length; i++) {
      var p = w.params[i];
      var input = $('param-' + p.name);
      if (!input) continue;
      var raw = input.value.trim();
      if (raw === '') return p.label + ' is required.';
      var val = Number(raw);
      if (!isFinite(val)) return p.label + ' must be a finite number.';
      // Zipf alpha is the only fractional numeric param
      if (p.name !== 'alpha' && !Number.isInteger(val)) {
        return p.label + ' must be a whole number (got ' + raw + ').';
      }
      if (p.min !== undefined && val < p.min) return p.label + ' must be at least ' + p.min + '.';
      if (p.max !== undefined && val > p.max) return p.label + ' must be at most ' + p.max + '.';
    }

    // Shifting hotspot: require 2 * hotSize <= keySpace so the two phases
    // occupy disjoint ranges within the key space.
    if (name === 'shiftingHotspot') {
      var ks = Number($('param-keySpace').value);
      var hs = Number($('param-hotSize').value);
      if (2 * hs > ks) {
        return 'Shifting Hotspot requires 2 x Hot Set Size <= Key Space (got 2 x ' + hs + ' = ' + (2 * hs) + ' > ' + ks + ').';
      }
    }

    // Custom trace: bound pasted request count
    if (name === 'custom') {
      var text = $('custom-trace-input').value;
      if (!text || !text.trim()) return 'Custom trace is empty. Paste at least one key.';
      var lineCount = text.split(/\r?\n/).filter(function (l) { return l.trim(); }).length;
      if (lineCount > 100000) {
        return 'Custom trace is too large (' + lineCount + ' lines). Maximum is 100,000 lines.';
      }
    }

    return null;
  }

  // ---------------------------------------------------------------------------
  // Stale-result tracking
  // ---------------------------------------------------------------------------

  function markResultsStale() {
    if (!state.lastResults) return;
    state.resultsStale = true;
    var banner = $('recommendation-banner');
    if (banner && !banner.hidden) {
      banner.classList.add('results-stale');
    }
    var exportJson = $('export-json');
    var exportMd = $('export-md');
    if (exportJson) exportJson.disabled = true;
    if (exportMd) exportMd.disabled = true;
    showStatus('Inputs changed. Results are stale - rerun the simulation to refresh and re-enable exports.', true);
  }

  function clearStale() {
    state.resultsStale = false;
    var banner = $('recommendation-banner');
    if (banner) banner.classList.remove('results-stale');
    var exportJson = $('export-json');
    var exportMd = $('export-md');
    if (exportJson) exportJson.disabled = false;
    if (exportMd) exportMd.disabled = false;
  }

  function attachStaleListeners() {
    // Static controls only. Workload param inputs get listeners in
    // renderWorkloadParams() since they are recreated on every workload change.
    var controls = document.querySelectorAll(
      '#workload-select, #capacity-input, #custom-trace-input'
    );
    controls.forEach(function (c) {
      c.addEventListener('input', markResultsStale);
      c.addEventListener('change', markResultsStale);
    });
  }

  // ---------------------------------------------------------------------------
  // Simulation run
  // ---------------------------------------------------------------------------

  function runSimulation() {
    // Validate all inputs before generation
    var validationError = validateInputs();
    if (validationError) {
      showStatus(validationError, true);
      return;
    }

    // Call reportValidity() on all inputs to surface native validation UI
    var allInputs = document.querySelectorAll('#capacity-input, .workload-params input, #custom-trace-input');
    allInputs.forEach(function (input) {
      if (typeof input.reportValidity === 'function') input.reportValidity();
    });

    var wp = collectParams();
    var capacity = Number($('capacity-input').value);
    var trace;
    try {
      trace = CacheWorkloads.workloads[wp.name].generate(wp.params);
    } catch (e) {
      showStatus('Trace generation failed: ' + e.message, true);
      return;
    }

    if (trace.length === 0) {
      showStatus('Trace is empty. Please configure the workload or paste a custom trace.', true);
      return;
    }

    // Bound total request count
    if (trace.length > 100000) {
      showStatus('Trace too large (' + trace.length + ' requests). Maximum is 100,000.', true);
      return;
    }

    clearStale();
    state.lastTrace = trace;
    state.lastWorkloadName = wp.name;
    state.lastCapacity = capacity;

    // Use 50 timeline windows so scan bursts and stampede miss storms are
    // visible as sharp drops instead of being averaged flat over 500-req windows.
    var results = CacheSim.runAll(CachePolicies.policyNames, capacity, trace, { timelineWindows: 50 });
    state.lastResults = results;
    state.lastMRCs = null;

    renderRecommendationBanner(results);
    renderComparisonTable(results);
    renderTimelineChart(results);
    var winningResult = results.slice().sort(function (a, b) { return b.hitRate - a.hitRate; })[0];
    renderHeatmap(winningResult);
    $('mrc-chart').innerHTML = '';
    $('mrc-chart').setAttribute('viewBox', '0 0 480 280');
    $('mrc-chart').appendChild(svgEl('text', { x: 240, y: 140, 'text-anchor': 'middle', class: 'chart-label', textContent: 'Select Compute MRC to plot the curve.' }));
    $('mrc-sizing').hidden = true;
    $('mrc-sizing').textContent = '';

    $('results').hidden = false;
  }

  function computeMRC() {
    // Recompute from current validated controls, not stale state.
    var validationError = validateInputs();
    if (validationError) {
      showStatus(validationError, true);
      return;
    }

    var wp = collectParams();
    var capacity = Number($('capacity-input').value);
    var trace;
    try {
      trace = CacheWorkloads.workloads[wp.name].generate(wp.params);
    } catch (e) {
      showStatus('Trace generation failed: ' + e.message, true);
      return;
    }
    if (trace.length === 0) {
      showStatus('Trace is empty. Cannot compute MRC.', true);
      return;
    }

    // Update lastTrace/lastCapacity so exports reflect the current run
    state.lastTrace = trace;
    state.lastWorkloadName = wp.name;
    state.lastCapacity = capacity;

    var capacities = [];
    for (var f = 0.1; f <= 2.01; f += 0.19) {
      capacities.push(Math.max(1, Math.round(capacity * f)));
    }
    // Deduplicate
    capacities = capacities.filter(function (v, i, a) { return a.indexOf(v) === i; });

    var mrcs = CacheSim.computeAllMRCs(CachePolicies.policyNames, trace, capacities, { timelineWindows: 1 });
    state.lastMRCs = { capacities: capacities, data: mrcs };
    renderMRCChart(state.lastMRCs);
    renderSizingRecommendation(state.lastMRCs);
  }

  /**
   * Non-blocking MRC computation for the Inspect button.
   * Computes curve points asynchronously in small batches using a lightweight
   * hits-only loop. Discards stale work if a new run starts (via token).
   * @param {string[]} trace - the trace to compute MRCs on
   * @param {number} capacity - base capacity for sampling
   * @param {function} onDone - callback when all batches complete
   */
  function computeMRCAsync(trace, capacity, onDone) {
    var token = ++state.mrcComputeToken;
    var capacities = [];
    for (var f = 0.1; f <= 2.01; f += 0.19) {
      capacities.push(Math.max(1, Math.round(capacity * f)));
    }
    capacities = capacities.filter(function (v, i, a) { return a.indexOf(v) === i; });

    var policyNames = CachePolicies.policyNames;
    var data = {};
    policyNames.forEach(function (n) { data[n] = []; });

    // Build a flat work list: one task per (policy, capacity) pair
    var tasks = [];
    policyNames.forEach(function (name) {
      capacities.forEach(function (cap) {
        tasks.push({ policy: name, capacity: cap });
      });
    });

    var BATCH_SIZE = 6; // one capacity per policy per batch
    var cursor = 0;

    function processBatch() {
      // Discard stale work if a newer run started
      if (token !== state.mrcComputeToken) return;

      var end = Math.min(cursor + BATCH_SIZE, tasks.length);
      for (var i = cursor; i < end; i++) {
        var t = tasks[i];
        var point = CacheSim.runPolicyHitsOnly(t.policy, t.capacity, trace);
        data[t.policy].push(point);
      }
      cursor = end;

      if (cursor < tasks.length) {
        // Yield to the event loop so the UI stays responsive
        setTimeout(processBatch, 0);
      } else {
        // All done - sort each policy's points by capacity and render
        policyNames.forEach(function (n) {
          data[n].sort(function (a, b) { return a.capacity - b.capacity; });
        });
        if (token === state.mrcComputeToken) {
          state.lastMRCs = { capacities: capacities, data: data };
          renderMRCChart(state.lastMRCs);
          renderSizingRecommendation(state.lastMRCs);
          if (onDone) onDone();
        }
      }
    }

    // Start async processing
    setTimeout(processBatch, 0);
  }

  // ---------------------------------------------------------------------------
  // Recommendation banner + comparison table
  // ---------------------------------------------------------------------------

  function formatBytes(b) {
    if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' GB';
    if (b >= 1048576) return (b / 1048576).toFixed(2) + ' MB';
    if (b >= 1024) return (b / 1024).toFixed(2) + ' KB';
    return b + ' B';
  }

  function computeRecommendation(results) {
    if (!results || results.length === 0) return null;
    var sorted = results.slice().sort(function (a, b) { return b.hitRate - a.hitRate; });
    var winner = sorted[0];

    // Detect a tie: if the top two policies have identical hit rates, suppress
    // winner and production recommendations entirely.
    var isTie = sorted.length > 1 && Math.abs(sorted[0].hitRate - sorted[1].hitRate) < 1e-12;
    if (isTie) {
      // Check if ALL policies tie (complete tie)
      var allTie = sorted.every(function (r) { return Math.abs(r.hitRate - sorted[0].hitRate) < 1e-12; });
      return {
        isTie: true,
        allTie: allTie,
        tiedPolicies: sorted.filter(function (r) { return Math.abs(r.hitRate - sorted[0].hitRate) < 1e-12; }).map(function (r) { return r.policy; }),
        tiedHitRate: sorted[0].hitRate,
      };
    }

    var lru = null;
    results.forEach(function (r) { if (r.policy === 'LRU') lru = r; });
    var baseline = lru || sorted[sorted.length - 1];
    var hitDelta = (winner.hitRate - baseline.hitRate) * 100;
    var latDelta = baseline.avgLatencyMs > 0
      ? ((baseline.avgLatencyMs - winner.avgLatencyMs) / baseline.avgLatencyMs) * 100
      : 0;
    return {
      isTie: false,
      winner: winner.policy,
      baseline: baseline.policy,
      hitDeltaPts: hitDelta,
      latencyDeltaPct: latDelta,
      relatedPolicy: RELATED_POLICY[winner.policy] || '',
    };
  }

  function recommendationText(rec) {
    if (!rec) return '';
    if (rec.isTie) {
      if (rec.allTie) {
        return 'All ' + rec.tiedPolicies.length + ' policies tie at ' +
          (rec.tiedHitRate * 100).toFixed(2) + '% hit rate on this trace. ' +
          'No winner: the reuse distance defeats every policy equally. ' +
          'No production recommendation is made when policies tie.';
      }
      return 'Tie between ' + rec.tiedPolicies.join(', ') + ' at ' +
        (rec.tiedHitRate * 100).toFixed(2) + '% hit rate. ' +
        'No production recommendation is made when policies tie.';
    }
    var parts = [];
    parts.push('Best for this trace: ' + rec.winner);
    if (rec.hitDeltaPts > 0.05) {
      parts.push(' (+' + rec.hitDeltaPts.toFixed(1) + ' pts hit rate over ' + rec.baseline);
    } else {
      parts.push(' (matches ' + rec.baseline + ' on hit rate');
    }
    if (rec.latencyDeltaPct > 0.05) {
      parts.push(', -' + rec.latencyDeltaPct.toFixed(1) + '% modeled avg latency)');
    } else {
      parts.push(')');
    }
    return parts.join('');
  }

  function renderRecommendationBanner(results) {
    var banner = $('recommendation-banner');
    if (!banner) return;
    var rec = computeRecommendation(results);
    state.lastRecommendation = rec;
    if (!rec) { banner.textContent = ''; banner.hidden = true; return; }
    banner.hidden = false;
    banner.innerHTML = '';
    var main = el('span', { className: 'rec-policy', textContent: recommendationText(rec) });
    banner.appendChild(main);
    if (!rec.isTie && rec.relatedPolicy) {
      var prod = el('span', {
        className: 'rec-detail',
        textContent: '  ' + rec.relatedPolicy,
      });
      banner.appendChild(prod);
    }
  }

  function renderComparisonTable(results) {
    var tbody = $('comparison-tbody');
    tbody.innerHTML = '';

    // Sort by hit rate descending
    var sorted = results.slice().sort(function (a, b) { return b.hitRate - a.hitRate; });
    var highlight = state.lastHighlight || [];

    sorted.forEach(function (r) {
      var tr = el('tr');
      if (highlight.indexOf(r.policy) !== -1) tr.className = 'row-highlight';
      var pct = (r.hitRate * 100).toFixed(1);
      var barWidth = Math.max(2, r.hitRate * 80);

      tr.appendChild(el('td', { className: 'policy-name', textContent: r.policy }));

      var hitTd = el('td');
      var bar = el('span', { className: 'hit-rate-bar' });
      bar.style.width = barWidth + 'px';
      bar.style.background = POLICY_COLORS[r.policy] || 'var(--accent)';
      hitTd.appendChild(bar);
      hitTd.appendChild(document.createTextNode(pct + '%'));
      tr.appendChild(hitTd);

      tr.appendChild(el('td', { textContent: (r.missRate * 100).toFixed(1) + '%' }));
      tr.appendChild(el('td', { textContent: r.evictions.toLocaleString() }));
      tr.appendChild(el('td', { textContent: r.ghostHits.toLocaleString() }));
      tr.appendChild(el('td', { textContent: r.originReadsAvoided.toLocaleString() }));
      tr.appendChild(el('td', { textContent: formatBytes(r.bytesSaved) }));
      tr.appendChild(el('td', { textContent: r.costSavedMs.toFixed(0) + ' ms' }));
      tr.appendChild(el('td', { textContent: r.avgLatencyMs.toFixed(3) + ' ms' }));
      tbody.appendChild(tr);
    });
  }

  // ---------------------------------------------------------------------------
  // Timeline chart (SVG line chart)
  // ---------------------------------------------------------------------------

  function renderTimelineChart(results) {
    var svg = $('timeline-chart');
    svg.innerHTML = '';
    var W = 480, H = 300, padL = 44, padR = 30, padT = 16, padB = 70;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);

    var innerW = W - padL - padR;
    var innerH = H - padT - padB;
    var nWindows = results[0].timeline.length;

    // Axes
    svg.appendChild(svgEl('line', { x1: padL, y1: padT, x2: padL, y2: H - padB, class: 'chart-axis' }));
    svg.appendChild(svgEl('line', { x1: padL, y1: H - padB, x2: W - padR, y2: H - padB, class: 'chart-axis' }));

    // Y axis labels (0%, 25%, 50%, 75%, 100%)
    for (var g = 0; g <= 4; g++) {
      var yVal = g * 0.25;
      var y = padT + innerH * (1 - yVal);
      svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, class: 'chart-grid-line' }));
      var label = svgEl('text', { x: padL - 6, y: y + 3, 'text-anchor': 'end', class: 'chart-label' });
      label.textContent = (yVal * 100) + '%';
      svg.appendChild(label);
    }

    // X axis label
    var xLabel = svgEl('text', { x: padL + innerW / 2, y: H - 8, 'text-anchor': 'middle', class: 'chart-label' });
    xLabel.textContent = 'Trace progression (' + nWindows + ' windows)';
    svg.appendChild(xLabel);

    // Lines per policy
    results.forEach(function (r) {
      var color = POLICY_COLORS[r.policy] || 'var(--text)';
      var points = [];
      for (var i = 0; i < nWindows; i++) {
        var x = padL + (i / (nWindows - 1 || 1)) * innerW;
        var y = padT + innerH * (1 - r.timeline[i].hitRate);
        points.push(x.toFixed(1) + ',' + y.toFixed(1));
      }
      svg.appendChild(svgEl('polyline', { points: points.join(' '), class: 'chart-line', stroke: color }));
    });

    // Legend
    renderLegend(svg, results.map(function (r) { return r.policy; }), W, H);
  }

  // ---------------------------------------------------------------------------
  // MRC chart with capacity ticks and knee-finder sizing recommendation
  // ---------------------------------------------------------------------------

  function renderMRCChart(mrcData) {
    var svg = $('mrc-chart');
    svg.innerHTML = '';
    var W = 480, H = 300, padL = 44, padR = 30, padT = 16, padB = 70;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);

    var innerW = W - padL - padR;
    var innerH = H - padT - padB;
    var capacities = mrcData.capacities;
    var minCap = Math.min.apply(null, capacities);
    var maxCap = Math.max.apply(null, capacities);
    var capRange = maxCap - minCap || 1;

    // Axes
    svg.appendChild(svgEl('line', { x1: padL, y1: padT, x2: padL, y2: H - padB, class: 'chart-axis' }));
    svg.appendChild(svgEl('line', { x1: padL, y1: H - padB, x2: W - padR, y2: H - padB, class: 'chart-axis' }));

    // Y labels
    for (var g = 0; g <= 4; g++) {
      var yVal = g * 0.25;
      var y = padT + innerH * (1 - yVal);
      svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, class: 'chart-grid-line' }));
      var label = svgEl('text', { x: padL - 6, y: y + 3, 'text-anchor': 'end', class: 'chart-label' });
      label.textContent = (yVal * 100) + '%';
      svg.appendChild(label);
    }

    // X axis capacity tick labels (crisp, positioned above the legend row)
    var tickCount = Math.min(capacities.length, 6);
    var tickStep = Math.max(1, Math.ceil(capacities.length / tickCount));
    for (var t = 0; t < capacities.length; t += tickStep) {
      var cap = capacities[t];
      var tx = padL + ((cap - minCap) / capRange) * innerW;
      svg.appendChild(svgEl('line', { x1: tx, y1: H - padB, x2: tx, y2: H - padB + 4, class: 'chart-axis' }));
      var tickLabel = svgEl('text', {
        x: tx,
        y: H - padB + 14,
        'text-anchor': 'middle',
        class: 'chart-label',
      });
      tickLabel.textContent = cap >= 1000 ? (cap / 1000).toFixed(1) + 'k' : String(cap);
      svg.appendChild(tickLabel);
    }

    // X axis title
    var xLabel = svgEl('text', { x: padL + innerW / 2, y: H - 8, 'text-anchor': 'middle', class: 'chart-label' });
    xLabel.textContent = 'Cache capacity (entries)';
    svg.appendChild(xLabel);

    // Lines per policy - plot true Miss Ratio (1 - hitRate), lower is better.
    CachePolicies.policyNames.forEach(function (name) {
      var data = mrcData.data[name];
      if (!data) return;
      var color = POLICY_COLORS[name] || 'var(--text)';
      var points = data.map(function (d) {
        var x = padL + ((d.capacity - minCap) / capRange) * innerW;
        var missRatio = 1 - d.hitRate;
        var y = padT + innerH * (1 - missRatio);
        return x.toFixed(1) + ',' + y.toFixed(1);
      });
      svg.appendChild(svgEl('polyline', { points: points.join(' '), class: 'chart-line', stroke: color }));
    });

    renderLegend(svg, CachePolicies.policyNames, W, H);
  }

  /**
   * Sizing recommendation from sampled MRC data.
   * Reports the smallest SAMPLED capacity reaching >= 95% hit rate.
   * This is NOT claimed as the exact minimum across unsampled capacities.
   * If no sampled point reaches 95%, reports the best achieved hit rate.
   */
  function renderSizingRecommendation(mrcData) {
    var container = $('mrc-sizing');
    if (!container) return;
    container.hidden = false;
    container.innerHTML = '';

    var TARGET = 0.95;
    var bestKnee = null;
    var bestOverall = null;

    CachePolicies.policyNames.forEach(function (name) {
      var data = mrcData.data[name];
      if (!data || data.length === 0) return;
      for (var i = 0; i < data.length; i++) {
        var entry = data[i];
        if (entry.hitRate >= TARGET) {
          if (
            !bestKnee ||
            entry.capacity < bestKnee.capacity ||
            (entry.capacity === bestKnee.capacity && entry.hitRate > bestKnee.hitRate)
          ) {
            bestKnee = { policy: name, capacity: entry.capacity, hitRate: entry.hitRate };
          }
        }
        if (
          !bestOverall ||
          entry.hitRate > bestOverall.hitRate ||
          (entry.hitRate === bestOverall.hitRate && entry.capacity < bestOverall.capacity)
        ) {
          bestOverall = { policy: name, capacity: entry.capacity, hitRate: entry.hitRate };
        }
      }
    });

    var sizingText = '';
    if (bestKnee) {
      sizingText = 'Sizing: smallest sampled capacity reaching >= ' + (TARGET * 100) + '% hit rate is ' +
        bestKnee.capacity.toLocaleString() + ' entries using ' + bestKnee.policy +
        ' (sampled points only; not the exact minimum across unsampled capacities)' +
        (RELATED_POLICY[bestKnee.policy] ? ' - ' + RELATED_POLICY[bestKnee.policy] : '');
    } else if (bestOverall) {
      sizingText = 'Sizing: best sampled hit rate is ' + (bestOverall.hitRate * 100).toFixed(1) +
        '% at ' + bestOverall.capacity.toLocaleString() + ' entries using ' + bestOverall.policy +
        ' (target ' + (TARGET * 100) + '% not reached at any sampled capacity)' +
        (RELATED_POLICY[bestOverall.policy] ? ' - ' + RELATED_POLICY[bestOverall.policy] : '');
    }

    container.textContent = sizingText;
    container.className = 'sizing-recommendation';
  }

  function renderLegend(svg, names, W, H) {
    var legendY = H - 32;
    var startX = 22;
    var itemWidth = (W - 44) / names.length;
    names.forEach(function (name, i) {
      var color = POLICY_COLORS[name] || 'var(--text)';
      var gx = startX + i * itemWidth;
      svg.appendChild(svgEl('line', { x1: gx, y1: legendY, x2: gx + 14, y2: legendY, stroke: color, 'stroke-width': 3, 'stroke-linecap': 'round' }));
      var t = svgEl('text', { x: gx + 18, y: legendY + 3, class: 'chart-label' });
      t.textContent = name;
      svg.appendChild(t);
    });
  }

  // ---------------------------------------------------------------------------
  // Heatmap: Top 20 Keys (Hits vs Misses) stacked bar chart
  // ---------------------------------------------------------------------------

  function renderHeatmap(result) {
    var caption = $('heatmap-caption');
    if (caption) {
      caption.textContent = 'Top 20 Keys (Hits vs Misses, ' + result.policy + ')';
    }
    var container = $('heatmap');
    container.setAttribute('aria-label', 'Stacked bar chart of hits vs misses for top 20 keys (' + result.policy + ')');
    container.innerHTML = '';
    var topKeys = result.topKeys.slice(0, 20);
    var maxCount = topKeys.length > 0 ? topKeys[0].count : 1;

    topKeys.forEach(function (k) {
      var row = el('div', { className: 'heatmap-row' });
      row.appendChild(el('span', { className: 'heatmap-key', textContent: k.key, title: k.key + ' (' + k.hits + ' hits, ' + k.misses + ' misses)' }));
      var bg = el('div', { className: 'heatmap-bar-bg' });
      // Stacked bar: hits (green) + misses (red)
      var totalWidth = (k.count / maxCount) * 100;
      var hitPct = k.count > 0 ? (k.hits / k.count) * totalWidth : 0;
      var missPct = k.count > 0 ? (k.misses / k.count) * totalWidth : 0;

      var hitBar = el('div', { className: 'heatmap-bar heatmap-bar-hit' });
      hitBar.style.width = hitPct.toFixed(1) + '%';
      var missBar = el('div', { className: 'heatmap-bar heatmap-bar-miss' });
      missBar.style.width = missPct.toFixed(1) + '%';

      bg.appendChild(hitBar);
      bg.appendChild(missBar);
      row.appendChild(bg);
      row.appendChild(el('span', { className: 'heatmap-count', textContent: k.count.toLocaleString() }));
      container.appendChild(row);
    });

    // Legend for hit/miss colors
    var legend = el('div', { className: 'heatmap-legend' });
    var hitSwatch = el('span', { className: 'heatmap-swatch heatmap-swatch-hit' });
    var missSwatch = el('span', { className: 'heatmap-swatch heatmap-swatch-miss' });
    var hitItem = el('span', { className: 'heatmap-legend-item' });
    hitItem.appendChild(hitSwatch);
    hitItem.appendChild(document.createTextNode(' Hits'));
    var missItem = el('span', { className: 'heatmap-legend-item' });
    missItem.appendChild(missSwatch);
    missItem.appendChild(document.createTextNode(' Misses'));
    legend.appendChild(hitItem);
    legend.appendChild(missItem);
    container.appendChild(legend);
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  function exportJSON() {
    if (!state.lastResults) return;
    if (state.resultsStale) {
      showStatus('Results are stale. Rerun the simulation before exporting.', true);
      return;
    }
    var report = {
      tool: 'CacheSentry',
      version: '1.1.0',
      generatedAt: new Date().toISOString(),
      disclaimer: 'All figures are deterministic simulation outputs using a fixed cost model, not live telemetry.',
      workload: state.lastWorkloadName,
      capacity: state.lastCapacity,
      traceLength: state.lastTrace ? state.lastTrace.length : 0,
      costModel: CacheSim.COST_MODEL,
      recommendation: state.lastRecommendation || computeRecommendation(state.lastResults),
      results: state.lastResults.map(function (r) {
        return {
          policy: r.policy,
          hitRate: r.hitRate,
          missRate: r.missRate,
          hits: r.hits,
          misses: r.misses,
          evictions: r.evictions,
          ghostHits: r.ghostHits,
          originReadsAvoided: r.originReadsAvoided,
          bytesSaved: r.bytesSaved,
          costSavedMs: r.costSavedMs,
          avgLatencyMs: r.avgLatencyMs,
          p50LatencyMs: r.p50LatencyMs,
          p95LatencyMs: r.p95LatencyMs,
          distinctKeys: r.distinctKeys,
        };
      }),
      mrc: state.lastMRCs || null,
    };
    downloadFile(JSON.stringify(report, null, 2), 'cachesentry-report.json', 'application/json');
  }

  function exportMarkdown() {
    if (!state.lastResults) return;
    if (state.resultsStale) {
      showStatus('Results are stale. Rerun the simulation before exporting.', true);
      return;
    }
    var rec = state.lastRecommendation || computeRecommendation(state.lastResults);
    var lines = [];
    lines.push('# CacheSentry Simulation Report');
    lines.push('');
    lines.push('> **Disclaimer:** All figures are deterministic simulation outputs using a fixed cost model (origin read = 2.0ms, cache hit = 0.05ms, 1KB/entry). This is NOT live Redis or system telemetry. Latency metrics are modeled values from a two-value step function, not measured percentiles.');
    lines.push('');
    lines.push('- **Workload:** ' + state.lastWorkloadName);
    lines.push('- **Cache capacity:** ' + state.lastCapacity + ' entries');
    lines.push('- **Trace length:** ' + (state.lastTrace ? state.lastTrace.length : 0) + ' requests');
    lines.push('- **Generated:** ' + new Date().toISOString());
    lines.push('');
    if (rec) {
      lines.push('## Recommendation');
      lines.push('');
      lines.push('**' + recommendationText(rec) + '**');
      if (!rec.isTie && rec.relatedPolicy) {
        lines.push('');
        lines.push(rec.relatedPolicy);
      }
      lines.push('');
    }
    lines.push('## Policy Comparison');
    lines.push('');
    lines.push('| Policy | Hit Rate | Miss Rate | Evictions | Ghost Hits | Origin Reads Avoided | Bytes Saved | Cost Saved | Modeled Avg Latency |');
    lines.push('|--------|----------|-----------|-----------|------------|---------------------|-------------|------------|---------------------|');
    var sorted = state.lastResults.slice().sort(function (a, b) { return b.hitRate - a.hitRate; });
    sorted.forEach(function (r) {
      lines.push('| ' + r.policy +
        ' | ' + (r.hitRate * 100).toFixed(2) + '%' +
        ' | ' + (r.missRate * 100).toFixed(2) + '%' +
        ' | ' + r.evictions +
        ' | ' + r.ghostHits +
        ' | ' + r.originReadsAvoided +
        ' | ' + formatBytes(r.bytesSaved) +
        ' | ' + r.costSavedMs.toFixed(0) + ' ms' +
        ' | ' + r.avgLatencyMs.toFixed(3) + ' ms |');
    });
    lines.push('');
    lines.push('---');
    lines.push('');
    lines.push('*Generated by CacheSentry - an offline-first cache eviction observability workbench. AI-assisted development disclosed in README.md.*');
    downloadFile(lines.join('\n'), 'cachesentry-report.md', 'text/markdown');
  }

  function downloadFile(content, filename, mimeType) {
    var blob = new Blob([content], { type: mimeType });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 100);
  }


  // ---------------------------------------------------------------------------
  // Scan race: LRU vs ARC on the guided walkthrough's first scan trace
  // ---------------------------------------------------------------------------

  function formatInteger(value) {
    return Math.round(value).toLocaleString('en-US');
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  var scanRacePlayback = {
    rafId: null,
    data: null,
    media: null,
  };

  function cancelScanRaceFrame() {
    if (scanRacePlayback.rafId !== null) {
      cancelAnimationFrame(scanRacePlayback.rafId);
      scanRacePlayback.rafId = null;
    }
  }

  function renderStrip(strip, capacity, recent, frequent) {
    // Anchor ARC's frequent list on the right. Unfilled slots remain empty.
    const protectedCells = frequent ? frequent.cells : '';
    const cells = recent.cells.padEnd(capacity - protectedCells.length, ' ') + protectedCells;
    for (let i = 0; i < cells.length; i++) {
      const slot = strip.children[i];
      const kind = cells[i] === ' ' ? '' : cells[i];
      if (slot.className !== kind) slot.className = kind;
    }
    strip.style.setProperty('--protected', 100 * protectedCells.length / capacity + '%');
    function describe(list) {
      return list.cells.length + ' occupied, ' + list.hot + ' hot, ' + list.scan + ' scan';
    }
    strip.setAttribute('aria-label', frequent
      ? 'ARC T1 ' + describe(recent) + '. T2 protected ' + describe(frequent)
      : 'LRU ' + describe(recent));
  }

  function renderScanRacePosition(race, position) {
    const frame = race.frames[position];
    const { requests, lru, arc, recency, t1, t2 } = frame;
    const scale = Math.max(race.lruHits, race.arcHits, 1);

    // At the first-scan pause (request 450), both policies have 157 hits so the
    // cumulative saved-reads number reads 0. Show the crisp differentiator
    // instead: ARC keeps 43 hot keys in T2 while LRU holds zero. Restore the
    // cumulative saved-reads count at every other frame.
    const isFirstScanPause = race.firstEnd !== undefined && position === race.firstEnd;
    if (isFirstScanPause && t2.hot > 0) {
      $('saved-number').textContent = formatInteger(t2.hot);
      $('scan-race-saved').querySelector('span:last-child').textContent = ' hot keys kept by ARC';
    } else {
      $('saved-number').textContent = formatInteger(arc - lru);
      $('scan-race-saved').querySelector('span:last-child').textContent = ' fewer origin reads with ARC';
    }

    $('scan-race-lru-count').textContent = formatInteger(lru) + ' hits';
    $('scan-race-arc-count').textContent = formatInteger(arc) + ' hits';
    $('scan-race-lru-fill').style.transform = 'scaleX(' + lru / scale + ')';
    $('scan-race-arc-fill').style.transform = 'scaleX(' + arc / scale + ')';
    $('scan-race-request-count').textContent = formatInteger(requests) + ' / ' + formatInteger(race.requests) + ' requests';
    $('scan-race-playhead').style.left = 100 * requests / race.requests + '%';
    $('scan-seek').value = position;
    $('scan-seek').setAttribute('aria-valuetext', requests + ' requests, LRU ' + recency.hot + ' hot, ARC ' + (t1.hot + t2.hot) + ' hot');
    $('lru-hot').textContent = recency.hot + ' hot';
    $('arc-hot').textContent = (t1.hot + t2.hot) + ' hot';
    $('t2-hot').textContent = t2.hot + ' in T2';
    $('arc-split').textContent = 'T1 ' + t1.cells.length + ' / T2 ' + t2.cells.length;
    renderStrip($('lru-slots'), race.capacity, recency);
    renderStrip($('arc-slots'), race.capacity, t1, t2);
  }

  function finishScanRace(race) {
    cancelScanRaceFrame();
    renderScanRacePosition(race, race.frames.length - 1);
    $('scan-race-live').textContent = formatInteger(race.saved) + ' fewer origin reads with ARC on this full-table scan.';
  }

  function prepareScanRace(race) {
    scanRacePlayback.data = race;
    $('scan-race-meta').append(
      el('span', { textContent: formatInteger(race.requests) + ' requests' }),
      el('span', { textContent: race.capacity + ' slots each' })
    );
    for (const strip of [$('lru-slots'), $('arc-slots')]) {
      strip.style.gridTemplateColumns = 'repeat(' + race.capacity + ', 1fr)';
      for (let i = 0; i < race.capacity; i++) strip.appendChild(el('i'));
    }

    // The full history stays visible as a seekable overview, including with reduced motion.
    const peak = Math.max(...race.frames.map(f => Math.max(f.recency.hot, f.t1.hot + f.t2.hot)));
    $('hot-history').setAttribute('viewBox', '0 -3 ' + race.requests + ' ' + (peak + 6));
    $('history-lru').setAttribute('points', race.frames.map(f => f.requests + ',' + (peak - f.recency.hot)).join(' '));
    $('history-arc').setAttribute('points', race.frames.map(f => f.requests + ',' + (peak - f.t1.hot - f.t2.hot)).join(' '));
    race.bursts.forEach(burst => {
      const tick = el('span', { className: 'scan-tick' });
      tick.style.left = 100 * burst.start / race.requests + '%';
      $('scan-race-ticks').appendChild(tick);
    });
    const first = race.bursts[0];
    race.firstEnd = race.frames.findIndex(f => f.requests >= first.start + first.length);
    const seek = position => {
      cancelScanRaceFrame();
      $('scan-race-live').textContent = '';
      renderScanRacePosition(race, position);
    };
    $('scan-seek').max = race.frames.length - 1;
    $('scan-seek').addEventListener('pointerdown', cancelScanRaceFrame);
    $('scan-seek').addEventListener('input', event => seek(Number(event.target.value)));
    $('first-scan').addEventListener('click', () => {
      seek(race.firstEnd);
      $('scan-race-live').textContent = $('scan-seek').getAttribute('aria-valuetext');
    });
    initRace(race);
  }

  function initRace(race) {
    cancelScanRaceFrame();
    $('scan-race-live').textContent = '';
    renderScanRacePosition(race, 0);

    if (window.matchMedia && !scanRacePlayback.media) {
      scanRacePlayback.media = window.matchMedia('(prefers-reduced-motion: reduce)');
      var onMotionChange = function () {
        if (scanRacePlayback.media.matches && scanRacePlayback.data) {
          finishScanRace(scanRacePlayback.data);
        }
      };
      if (scanRacePlayback.media.addEventListener) {
        scanRacePlayback.media.addEventListener('change', onMotionChange);
      } else if (scanRacePlayback.media.addListener) {
        scanRacePlayback.media.addListener(onMotionChange);
      }
    }

    if (prefersReducedMotion()) {
      finishScanRace(race);
      return;
    }

    var start = null;
    var play = function (now) {
      if (prefersReducedMotion()) {
        finishScanRace(race);
        return;
      }
      if (start === null) start = now;
      // Slow down the first burst, then compress the remaining repeated scans.
      const elapsed = now - start;
      const last = race.frames.length - 1;
      const position = elapsed < 2000
        ? race.firstEnd * Math.min(1, elapsed / 1600)
        : race.firstEnd + (last - race.firstEnd) * Math.min(1, (elapsed - 2000) / 2600);
      if (Number($('scan-seek').value) !== Math.floor(position)) {
        renderScanRacePosition(race, Math.floor(position));
      }
      if (position < last) {
        scanRacePlayback.rafId = requestAnimationFrame(play);
      } else {
        finishScanRace(race);
      }
    };
    scanRacePlayback.rafId = requestAnimationFrame(play);
  }

  // ---------------------------------------------------------------------------
  // Guided walkthrough (manual Next/Prev, no auto-advance)
  // ---------------------------------------------------------------------------


  function buildScanRace(step, workloads, sim) {
    const bursts = [];
    const trace = workloads.workloads[step.workload].generate(step.params, (start, length) => {
      bursts.push({ start, length });
    });
    const frames = sim.scanFrames(trace, step.capacity, bursts);
    const last = frames[frames.length - 1];
    return {
      frames, bursts, requests: trace.length, capacity: step.capacity,
      interval: Math.max(250, Math.floor(step.params.scanInterval)),
      lruHits: last.lru, arcHits: last.arc, saved: last.arc - last.lru,
    };
  }

  function buildDemoSteps() {
    return [
      {
        title: 'Step 1: Full-Table Scan - LRU Collapses',
        desc: 'Every 250 requests, the database reads 200 rows in sequence. Select "End of first scan" to see those rows fill every LRU slot. The next hot key needs an origin read. On this trace LRU records 634 hits while ARC records 1,715.',
        workload: 'fullTableScan',
        params: { seed: 42, n: 10000, keySpace: 5000, hotSetSize: 50, scanInterval: 250 },
        capacity: 200,
        highlight: ['LRU'],
      },
      {
        title: 'Step 2: Same Trace - S3-FIFO & ARC Resist',
        desc: 'ARC admits new rows into T1. Repeated accesses move keys to T2, which retains 43 hot keys through the first scan. The S3-FIFO variant filters one-time reads through a small queue. On this trace: LRU 634, LFU 1,713, FIFO 635, CLOCK 636, ARC 1,715, S3-FIFO 1,699 hits. ARC leads LFU by only two hits; do not read this as broad ARC dominance.',
        workload: 'fullTableScan',
        params: { seed: 42, n: 10000, keySpace: 5000, hotSetSize: 50, scanInterval: 250 },
        capacity: 200,
        highlight: ['S3-FIFO', 'ARC'],
        computeMRC: true,
      },
      {
        title: 'Step 3: Thundering Herd - All Policies Tie at Zero',
        desc: 'An eviction-based expiry approximation: between bursts, cold keys are streamed to evict the hot set from a capacity-limited cache. This generator approximates expiry through evictions only; it uses no time-based expiry and models no parallel request workers. On this deterministic trace (seed 42, 10,000 requests, key space 500, hot set 80, expiry interval 400, capacity 200), all six policies record 0 hits out of 10,000. The reuse distance - 420 distinct cold keys between bursts against a 200-slot cache - defeats every policy equally. All six tie at 0%, so no winner and no production recommendation is shown.',
        workload: 'stampede',
        params: { seed: 42, n: 10000, keySpace: 500, hotSize: 80, expiryInterval: 400 },
        capacity: 200,
        highlight: ['LRU', 'LFU'],
      },
      {
        title: 'Step 4: Zipfian Baseline - Measured Spread',
        desc: 'A realistic Zipfian web API workload with no scans or stampedes. The hot set fits comfortably in cache, so all six policies perform well - but they are not equal. Measured on this exact trace (seed 42, 10,000 requests, key space 1,000, alpha 1.0, capacity 200): LFU leads with 7,392 hits, ARC 7,231, S3-FIFO 7,174, LRU 6,921, CLOCK 6,802, FIFO 6,407. The spread between best (LFU 7,392) and worst (FIFO 6,407) is 985 hits. Differences between policies emerge under stress and under skew.',
        workload: 'zipfian',
        params: { seed: 42, n: 10000, keySpace: 1000, alpha: 1.0 },
        capacity: 200,
        highlight: [],
      },
    ];
  }

  function renderDemoStep(idx) {
    var steps = state.demoSteps;
    var narrationBox = $('demo-narration-text');
    var counter = $('demo-step-counter');

    // Show ONLY the active step's narration (not a wall of all steps)
    var s = steps[idx];
    if (narrationBox) {
      narrationBox.innerHTML = '';
      narrationBox.appendChild(el('strong', { textContent: s.title + '. ' }));
      narrationBox.appendChild(document.createTextNode(s.desc));
    }

    if (counter) {
      counter.textContent = 'Step ' + (idx + 1) + ' of ' + steps.length;
    }

    var prevBtn = $('demo-prev');
    var nextBtn = $('demo-next');
    if (prevBtn) prevBtn.disabled = idx <= 0;
    if (nextBtn) {
      nextBtn.disabled = false;
      nextBtn.textContent = idx >= steps.length - 1 ? 'Done' : 'Next';
    }
  }

  function executeDemoStep(idx) {
    var steps = state.demoSteps;
    if (idx < 0 || idx >= steps.length) return;

    state.demoStepIndex = idx;
    renderDemoStep(idx);
    var s = steps[idx];

    // Configure UI to match this step
    $('workload-select').value = s.workload;
    renderWorkloadParams();
    Object.keys(s.params).forEach(function (k) {
      var input = $('param-' + k);
      if (input) input.value = s.params[k];
    });
    $('capacity-input').value = s.capacity;

    // Set highlight BEFORE running so the table renders with highlights
    state.lastHighlight = s.highlight || [];

    // Run the simulation (renders table with highlight already set)
    runSimulation();

    // Auto-compute MRC on steps that request it
    if (s.computeMRC) {
      computeMRC();
    }
  }

  function runInteractiveDemo() {
    state.demoRunning = true;
    state.demoSteps = buildDemoSteps();
    state.demoStepIndex = 0;

    var narration = $('demo-narration');
    narration.hidden = false;

    executeDemoStep(0);

    initRace(scanRacePlayback.data);

    // On mobile (narrow screens), scroll the narration + Next button into view
    // so the user sees the walkthrough text and can advance without hunting.
    // On desktop, scroll to the demo banner (race) as before.
    var isNarrow = window.matchMedia && window.matchMedia('(max-width: 620px)').matches;
    if (isNarrow) {
      narration.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
      narration.focus({ preventScroll: true });
    } else {
      $('demo-banner').scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
      narration.focus({ preventScroll: true });
    }
  }

  function demoNext() {
    if (!state.demoSteps) return;
    var next = state.demoStepIndex + 1;
    if (next >= state.demoSteps.length) {
      // Demo complete
      state.demoRunning = false;
      var narrationBox = $('demo-narration-text');
      if (narrationBox) {
        narrationBox.innerHTML = '';
        narrationBox.appendChild(el('strong', { textContent: 'Demo complete. ' }));
        narrationBox.appendChild(document.createTextNode('Use the controls below to explore other workloads, adjust capacity, compute MRCs, or export reports.'));
      }
      var counter = $('demo-step-counter');
      if (counter) counter.textContent = 'All ' + state.demoSteps.length + ' steps complete';
      var nextBtn = $('demo-next');
      if (nextBtn) nextBtn.disabled = true;
      return;
    }
    executeDemoStep(next);
  }

  function demoPrev() {
    if (!state.demoSteps) return;
    var prev = state.demoStepIndex - 1;
    if (prev < 0) return;
    executeDemoStep(prev);
  }

  function dismissDemo() {
    state.demoRunning = false;
    $('demo-narration').hidden = true;
  }


  function inspectScanPolicies() {
    // Scroll and paint the results panel FIRST so the click feels instant.
    // The heavy simulation and MRC computation are deferred to after paint.
    var results = $('results');
    results.classList.add('inspect-focus');
    results.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
    results.focus({ preventScroll: true });
    $('demo-narration').hidden = true;

    // Show a placeholder in the MRC chart while curves compute async.
    var mrcChart = $('mrc-chart');
    mrcChart.innerHTML = '';
    mrcChart.setAttribute('viewBox', '0 0 480 280');
    mrcChart.appendChild(svgEl('text', {
      x: 240, y: 140, 'text-anchor': 'middle', class: 'chart-label',
      textContent: 'Computing miss ratio curves...',
    }));

    // Defer the heavy work to after the browser has painted the scroll.
    // This keeps click-to-paint latency well under 100ms.
    requestAnimationFrame(function () {
      setTimeout(function () {
        state.demoSteps = buildDemoSteps();
        executeDemoStep(0);

        // Then compute the 66 MRC curve points asynchronously in small batches
        // using a lightweight hits-only loop. Stale work is discarded on new runs.
        var trace = state.lastTrace;
        var capacity = state.lastCapacity;
        computeMRCAsync(trace, capacity);
      }, 0);
    });
  }

  // ---------------------------------------------------------------------------
  // Service worker registration (offline support; no-op on file://)
  // ---------------------------------------------------------------------------

  function registerSW() {
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').catch(function () { /* offline still works via cache headers */ });
    }
  }

  // ---------------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------------

  function init() {
    initTheme();
    initWorkloadSelect();
    attachStaleListeners();

    $('run-sim').addEventListener('click', function () {
      state.lastHighlight = null;
      runSimulation();
    });
    $('run-mrc').addEventListener('click', computeMRC);
    $('run-demo').addEventListener('click', runInteractiveDemo);
    $('inspect-policies').addEventListener('click', inspectScanPolicies);
    $('replay-scan').addEventListener('click', function () {
      initRace(scanRacePlayback.data);
    });
    $('demo-prev').addEventListener('click', demoPrev);
    $('demo-next').addEventListener('click', demoNext);
    $('export-json').addEventListener('click', exportJSON);
    $('export-md').addEventListener('click', exportMarkdown);

    $('dismiss-demo').addEventListener('click', dismissDemo);

    // Keyboard: Ctrl+Enter runs simulation from anywhere
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        state.lastHighlight = null;
        runSimulation();
      }
    });

    registerSW();

    // P0-1: Auto-run the default simulation on startup so results and charts
    // are immediately visible (no empty form wall).
    runSimulation();
    prepareScanRace(buildScanRace(buildDemoSteps()[0], CacheWorkloads, CacheSim));
  }

  if(typeof module==='object' && module.exports){module.exports={buildDemoSteps,buildScanRace};return;}

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
