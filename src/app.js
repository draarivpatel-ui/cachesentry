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
    demoRunning: false,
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
      Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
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

    var results = CacheSim.runAll(CachePolicies.policyNames, capacity, trace, { timelineWindows: 20 });
    state.lastResults = results;
    state.lastMRCs = null;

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
  // Comparison table
  // ---------------------------------------------------------------------------

  function formatBytes(b) {
    if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' GB';
    if (b >= 1048576) return (b / 1048576).toFixed(2) + ' MB';
    if (b >= 1024) return (b / 1024).toFixed(2) + ' KB';
    return b + ' B';
  }

  function renderComparisonTable(results) {
    var tbody = $('comparison-tbody');
    tbody.innerHTML = '';

    // Sort by hit rate descending
    var sorted = results.slice().sort(function (a, b) { return b.hitRate - a.hitRate; });

    sorted.forEach(function (r) {
      var tr = el('tr');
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
      tr.appendChild(el('td', { textContent: r.p50LatencyMs.toFixed(3) + ' ms' }));
      tr.appendChild(el('td', { textContent: r.p95LatencyMs.toFixed(3) + ' ms' }));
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
    xLabel.textContent = 'Trace progression (5% windows)';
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
    xLabel.textContent = 'Cache capacity (entries): ' + minCap + ' — ' + maxCap;
    svg.appendChild(xLabel);

    // Lines per policy
    CachePolicies.policyNames.forEach(function (name) {
      var data = mrcData.data[name];
      if (!data) return;
      var color = POLICY_COLORS[name] || '#888';
      var points = data.map(function (d) {
        var x = padL + ((d.capacity - minCap) / capRange) * innerW;
        var y = padT + innerH * (1 - d.hitRate);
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
    lines.push('## Policy Comparison');
    lines.push('');
    lines.push('| Policy | Hit Rate | Miss Rate | Evictions | Ghost Hits | Origin Reads Avoided | Bytes Saved | Cost Saved | p95 Latency |');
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
        ' | ' + r.p95LatencyMs.toFixed(3) + ' ms |');
    });
    lines.push('');
    lines.push('---');
    lines.push('');
    lines.push('*Generated by CacheSentry — an offline-first cache eviction observability workbench. AI-assisted development disclosed in README.md.*');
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
  // Guided Judge Demo
  // ---------------------------------------------------------------------------

  function runGuidedDemo() {
    if (state.demoRunning) return;
    state.demoRunning = true;

    var narration = $('demo-narration');
    var stepsList = $('demo-steps');
    narration.hidden = false;
    stepsList.innerHTML = '';

    var steps = [
      {
        title: 'Step 1: Full-Table Scan vs LRU',
        desc: 'Running a database full-table scan workload. Watch how LRU hit rate collapses when sequential scans flush the cache with one-time keys.',
        workload: 'fullTableScan',
        params: { seed: 42, n: 10000, keySpace: 5000, hotSetSize: 50, scanInterval: 500 },
        capacity: 200,
      },
      {
        title: 'Step 2: ARC & S3-FIFO Resist the Scan',
        desc: 'The same trace against ARC and S3-FIFO. Their ghost lists and frequency counters identify one-time scan keys and protect the hot set. Compare the hit rates in the table above.',
        workload: 'fullTableScan',
        params: { seed: 42, n: 10000, keySpace: 5000, hotSetSize: 50, scanInterval: 500 },
        capacity: 200,
        highlight: ['ARC', 'S3-FIFO'],
      },
      {
        title: 'Step 3: Thundering Herd / Stampede Impact',
        desc: 'Now a TTL expiry stampede: all hot keys expire simultaneously and are re-requested in a burst. Observe how different policies absorb the miss storm.',
        workload: 'stampede',
        params: { seed: 42, n: 10000, keySpace: 500, hotSize: 80, expiryInterval: 300 },
        capacity: 200,
      },
      {
        title: 'Step 4: Zipfian Baseline',
        desc: 'Finally, a realistic Zipfian web API workload. All policies perform well here — the differences emerge under stress. This is the baseline for comparison.',
        workload: 'zipfian',
        params: { seed: 42, n: 10000, keySpace: 1000, alpha: 1.0 },
        capacity: 200,
      },
    ];

    var currentStep = 0;

    function renderStep(idx) {
      stepsList.innerHTML = '';
      steps.forEach(function (s, i) {
        var li = el('li', { className: i === idx ? 'active' : '' });
        li.appendChild(el('strong', { textContent: s.title + ' — ' }));
        li.appendChild(document.createTextNode(s.desc));
        stepsList.appendChild(li);
      });
    }

    function executeStep(idx) {
      if (idx >= steps.length) {
        state.demoRunning = false;
        renderStep(-1);
        var done = el('li', { className: 'active' });
        done.appendChild(el('strong', { textContent: 'Demo complete. ' }));
        done.appendChild(document.createTextNode('Use the controls above to explore other workloads, adjust capacity, compute MRCs, or export reports.'));
        stepsList.appendChild(done);
        return;
      }

      renderStep(idx);
      var s = steps[idx];

      // Configure UI to match this step
      $('workload-select').value = s.workload;
      renderWorkloadParams();
      Object.keys(s.params).forEach(function (k) {
        var input = $('param-' + k);
        if (input) input.value = s.params[k];
      });
      $('capacity-input').value = s.capacity;

      // Run the simulation
      runSimulation();

      // Auto-compute MRC on the scan step to show the curve divergence
      if (idx === 1) {
        setTimeout(function () { computeMRC(); }, 300);
      }

      currentStep = idx + 1;
      setTimeout(function () { executeStep(currentStep); }, 2500);
    }

    executeStep(0);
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

    $('run-sim').addEventListener('click', runSimulation);
    $('run-mrc').addEventListener('click', computeMRC);
    $('run-demo').addEventListener('click', runGuidedDemo);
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
