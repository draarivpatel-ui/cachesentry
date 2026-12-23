/**
 * CacheSentry — src/app.js
 * Interactive Observability Studio UI logic.
 * Depends on: CachePolicies (policies.js), CacheWorkloads (workloads.js), CacheSim (simulate.js)
 */

(function () {
  'use strict';

  var POLICY_COLORS = {
    'LRU': '#6366f1',
    'LFU': '#22c55e',
    'FIFO': '#f59e0b',
    'CLOCK': '#ef4444',
    'ARC': '#06b6d4',
    'S3-FIFO': '#a855f7',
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
  // Simulation run
  // ---------------------------------------------------------------------------

  function runSimulation() {
    var wp = collectParams();
    var capacity = Math.max(1, Number($('capacity-input').value) || 200);
    var trace = CacheWorkloads.workloads[wp.name].generate(wp.params);

    if (trace.length === 0) {
      alert('Trace is empty. Please configure the workload or paste a custom trace.');
      return;
    }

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
    renderHeatmap(results[0]); // heatmap is workload-level, same keys for all policies
    $('mrc-chart').innerHTML = '';
    $('mrc-chart').appendChild(svgEl('text', { x: 20, y: 30, class: 'chart-label', textContent: 'Click "Compute MRC" to generate the miss ratio curve.' }));

    $('results').hidden = false;
    $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function computeMRC() {
    if (!state.lastTrace) {
      alert('Run a simulation first.');
      return;
    }
    var capacity = state.lastCapacity;
    var capacities = [];
    for (var f = 0.1; f <= 2.01; f += 0.19) {
      capacities.push(Math.max(1, Math.round(capacity * f)));
    }
    // Deduplicate
    capacities = capacities.filter(function (v, i, a) { return a.indexOf(v) === i; });

    var mrcs = CacheSim.computeAllMRCs(CachePolicies.policyNames, state.lastTrace, capacities, { timelineWindows: 1 });
    state.lastMRCs = { capacities: capacities, data: mrcs };
    renderMRCChart(state.lastMRCs);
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
    var lru = null;
    results.forEach(function (r) { if (r.policy === 'LRU') lru = r; });
    var baseline = lru || sorted[sorted.length - 1];
    var hitDelta = (winner.hitRate - baseline.hitRate) * 100;
    var latDelta = baseline.avgLatencyMs > 0
      ? ((baseline.avgLatencyMs - winner.avgLatencyMs) / baseline.avgLatencyMs) * 100
      : 0;
    return {
      winner: winner.policy,
      baseline: baseline.policy,
      hitDeltaPts: hitDelta,
      latencyDeltaPct: latDelta,
    };
  }

  function recommendationText(rec) {
    if (!rec) return '';
    var parts = [];
    parts.push('Best for this trace: ' + rec.winner);
    if (rec.hitDeltaPts > 0.05) {
      parts.push('(+' + rec.hitDeltaPts.toFixed(1) + ' pts hit rate over ' + rec.baseline);
    } else {
      parts.push('(matches ' + rec.baseline + ' on hit rate');
    }
    if (rec.latencyDeltaPct > 0.05) {
      parts.push(', -' + rec.latencyDeltaPct.toFixed(1) + '% avg latency)');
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
    var W = 480, H = 260, padL = 44, padR = 16, padT = 16, padB = 36;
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
      var color = POLICY_COLORS[r.policy] || '#888';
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
  // MRC chart
  // ---------------------------------------------------------------------------

  function renderMRCChart(mrcData) {
    var svg = $('mrc-chart');
    svg.innerHTML = '';
    var W = 480, H = 260, padL = 44, padR = 16, padT = 16, padB = 36;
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

    // X labels (capacity)
    var xLabel = svgEl('text', { x: padL + innerW / 2, y: H - 8, 'text-anchor': 'middle', class: 'chart-label' });
    xLabel.textContent = 'Cache capacity (entries): ' + minCap + ' to ' + maxCap + ' (miss ratio, lower is better)';
    svg.appendChild(xLabel);

    // Lines per policy - plot true Miss Ratio (1 - hitRate), lower is better.
    // This is the standard MRC convention: miss ratio decreases as capacity grows.
    CachePolicies.policyNames.forEach(function (name) {
      var data = mrcData.data[name];
      if (!data) return;
      var color = POLICY_COLORS[name] || '#888';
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

  function renderLegend(svg, names, W, H) {
    var legendY = H - 22;
    var startX = 60;
    var itemWidth = (W - 120) / names.length;
    names.forEach(function (name, i) {
      var color = POLICY_COLORS[name] || '#888';
      var gx = startX + i * itemWidth;
      svg.appendChild(svgEl('line', { x1: gx, y1: legendY, x2: gx + 14, y2: legendY, stroke: color, 'stroke-width': 3, 'stroke-linecap': 'round' }));
      var t = svgEl('text', { x: gx + 18, y: legendY + 3, class: 'chart-label' });
      t.textContent = name;
      svg.appendChild(t);
    });
  }

  // ---------------------------------------------------------------------------
  // Heatmap
  // ---------------------------------------------------------------------------

  function renderHeatmap(result) {
    var container = $('heatmap');
    container.innerHTML = '';
    var topKeys = result.topKeys.slice(0, 20);
    var maxCount = topKeys.length > 0 ? topKeys[0].count : 1;

    topKeys.forEach(function (k) {
      var row = el('div', { className: 'heatmap-row' });
      row.appendChild(el('span', { className: 'heatmap-key', textContent: k.key, title: k.key }));
      var bg = el('div', { className: 'heatmap-bar-bg' });
      var bar = el('div', { className: 'heatmap-bar' });
      bar.style.width = ((k.count / maxCount) * 100).toFixed(1) + '%';
      bg.appendChild(bar);
      row.appendChild(bg);
      row.appendChild(el('span', { className: 'heatmap-count', textContent: k.count.toLocaleString() }));
      container.appendChild(row);
    });
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  function exportJSON() {
    if (!state.lastResults) return;
    var report = {
      tool: 'CacheSentry',
      version: '1.0.0',
      generatedAt: new Date().toISOString(),
      disclaimer: 'All figures are deterministic simulation outputs, not live telemetry.',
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
    var rec = state.lastRecommendation || computeRecommendation(state.lastResults);
    var lines = [];
    lines.push('# CacheSentry Simulation Report');
    lines.push('');
    lines.push('> **Disclaimer:** All figures are deterministic simulation outputs using a fixed cost model (origin read = 2.0ms, cache hit = 0.05ms, 1KB/entry). This is NOT live Redis or system telemetry.');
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
      lines.push('');
    }
    lines.push('## Policy Comparison');
    lines.push('');
    lines.push('| Policy | Hit Rate | Miss Rate | Evictions | Ghost Hits | Origin Reads Avoided | Bytes Saved | Cost Saved | Avg Latency |');
    lines.push('|--------|----------|-----------|-----------|------------|---------------------|-------------|------------|-------------|');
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
  // Guided Judge Demo (manual Next/Prev, no auto-advance)
  // ---------------------------------------------------------------------------

  function buildDemoSteps() {
    return [
      {
        title: 'Step 1: Full-Table Scan - LRU Collapses',
        desc: 'A database full-table scan flushes the cache with one-time sequential keys every 250 requests. LRU has no defense: each scan evicts the entire hot set, and the hit rate craters. Watch the timeline chart - LRU (indigo) drops sharply during each scan window while the hot set is evicted.',
        workload: 'fullTableScan',
        params: { seed: 42, n: 10000, keySpace: 5000, hotSetSize: 50, scanInterval: 250 },
        capacity: 200,
        highlight: ['LRU'],
      },
      {
        title: 'Step 2: Same Trace - S3-FIFO & ARC Resist',
        desc: 'The identical scan trace, but now look at S3-FIFO (purple) and ARC (cyan) - highlighted in the table. S3-FIFO filters one-time scan keys through its small queue before they reach main. ARC uses ghost lists to detect the scan pattern. Both keep the hot set cached while LRU collapses. The hit-rate gap is dramatic.',
        workload: 'fullTableScan',
        params: { seed: 42, n: 10000, keySpace: 5000, hotSetSize: 50, scanInterval: 250 },
        capacity: 200,
        highlight: ['S3-FIFO', 'ARC'],
        computeMRC: true,
      },
      {
        title: 'Step 3: Thundering Herd - Real Miss Storm',
        desc: 'A TTL expiry stampede: between bursts, cold keys flush the hot set from the cache (simulating simultaneous expiry). When the next burst hits, every hot key request is a real miss. Watch the timeline - recency-based policies like LRU and FIFO suffer a miss wall each cycle, while frequency-aware policies absorb the storm.',
        workload: 'stampede',
        params: { seed: 42, n: 10000, keySpace: 500, hotSize: 80, expiryInterval: 400 },
        capacity: 200,
        highlight: ['LRU', 'LFU'],
      },
      {
        title: 'Step 4: Zipfian Baseline - All Policies Shine',
        desc: 'A realistic Zipfian web API workload with no scans or stampedes. All six policies perform well because the hot set fits comfortably in cache. This is the baseline: the differences between policies only emerge under stress (Steps 1-3). Use this as the control when evaluating the scan and stampede results.',
        workload: 'zipfian',
        params: { seed: 42, n: 10000, keySpace: 1000, alpha: 1.0 },
        capacity: 200,
        highlight: [],
      },
    ];
  }

  function renderDemoStep(idx) {
    var steps = state.demoSteps;
    var stepsList = $('demo-steps');
    var counter = $('demo-step-counter');
    stepsList.innerHTML = '';

    steps.forEach(function (s, i) {
      var li = el('li', { className: i === idx ? 'active' : '' });
      li.appendChild(el('strong', { textContent: s.title + ': ' }));
      li.appendChild(document.createTextNode(s.desc));
      stepsList.appendChild(li);
    });

    if (counter) {
      counter.textContent = 'Step ' + (idx + 1) + ' of ' + steps.length;
    }

    var prevBtn = $('demo-prev');
    var nextBtn = $('demo-next');
    if (prevBtn) prevBtn.disabled = idx <= 0;
    if (nextBtn) {
      nextBtn.disabled = idx >= steps.length - 1;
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

  function runGuidedDemo() {
    if (state.demoRunning) return;
    state.demoRunning = true;
    state.demoSteps = buildDemoSteps();
    state.demoStepIndex = 0;

    var narration = $('demo-narration');
    narration.hidden = false;

    executeDemoStep(0);
  }

  function demoNext() {
    if (!state.demoSteps) return;
    var next = state.demoStepIndex + 1;
    if (next >= state.demoSteps.length) {
      // Demo complete
      state.demoRunning = false;
      var stepsList = $('demo-steps');
      var done = el('li', { className: 'active' });
      done.appendChild(el('strong', { textContent: 'Demo complete. ' }));
      done.appendChild(document.createTextNode('Use the controls above to explore other workloads, adjust capacity, compute MRCs, or export reports.'));
      stepsList.appendChild(done);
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

    $('run-sim').addEventListener('click', function () {
      state.lastHighlight = null;
      runSimulation();
    });
    $('run-mrc').addEventListener('click', computeMRC);
    $('run-demo').addEventListener('click', runGuidedDemo);
    $('demo-prev').addEventListener('click', demoPrev);
    $('demo-next').addEventListener('click', demoNext);
    $('export-json').addEventListener('click', exportJSON);
    $('export-md').addEventListener('click', exportMarkdown);

    $('dismiss-demo').addEventListener('click', function () {
      $('demo-banner').style.display = 'none';
    });

    // Keyboard: Ctrl+Enter runs simulation from anywhere
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        runSimulation();
      }
    });

    registerSW();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
