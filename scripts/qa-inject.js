(function() {
  var results = [];
  var errors = [];
  window.addEventListener('error', function(e) { errors.push('window.error: ' + e.message); });

  setTimeout(function() {
    try {
      results.push('title=' + document.title);
      results.push('policies=' + (typeof CachePolicies !== 'undefined' ? 'ok' : 'MISSING'));
      results.push('workloads=' + (typeof CacheWorkloads !== 'undefined' ? 'ok' : 'MISSING'));
      results.push('sim=' + (typeof CacheSim !== 'undefined' ? 'ok' : 'MISSING'));

      var select = document.getElementById('workload-select');
      results.push('workload_options=' + select.options.length);
      results.push('theme_toggle=' + (document.getElementById('theme-toggle') ? 'ok' : 'MISSING'));
      results.push('sim_badge=' + (document.querySelector('.sim-badge') ? document.querySelector('.sim-badge').textContent : 'MISSING'));

      document.getElementById('run-sim').click();

      setTimeout(function() {
        try {
          results.push('results_visible=' + !document.getElementById('results').hidden);
          results.push('table_rows=' + document.getElementById('comparison-tbody').children.length);
          results.push('timeline_children=' + document.getElementById('timeline-chart').children.length);
          results.push('heatmap_rows=' + document.getElementById('heatmap').children.length);

          document.getElementById('run-mrc').click();

          setTimeout(function() {
            try {
              results.push('mrc_children=' + document.getElementById('mrc-chart').children.length);

              var themeBefore = document.documentElement.getAttribute('data-theme');
              document.getElementById('theme-toggle').click();
              var themeAfter = document.documentElement.getAttribute('data-theme');
              results.push('theme_changed=' + (themeBefore !== themeAfter));

              select.value = 'fullTableScan';
              select.dispatchEvent(new Event('change'));
              document.getElementById('run-sim').click();

              setTimeout(function() {
                try {
                  results.push('table_rows_after_switch=' + document.getElementById('comparison-tbody').children.length);

                  var docEl = document.documentElement;
                  results.push('has_overflow=' + (docEl.scrollWidth > docEl.clientWidth));
                  results.push('scrollWidth=' + docEl.scrollWidth);
                  results.push('clientWidth=' + docEl.clientWidth);

                  results.push('demo_button=' + (document.getElementById('run-demo') ? 'ok' : 'MISSING'));
                  results.push('export_json=' + (document.getElementById('export-json') ? 'ok' : 'MISSING'));
                  results.push('export_md=' + (document.getElementById('export-md') ? 'ok' : 'MISSING'));

                  var footer = document.querySelector('.app-footer');
                  results.push('footer_disclaimer=' + (footer && footer.textContent.toLowerCase().indexOf('simulation') >= 0 ? 'ok' : 'MISSING'));

                  var scripts = document.querySelectorAll('script[src]');
                  var externalScripts = [];
                  scripts.forEach(function(s) {
                    var src = s.getAttribute('src');
                    if (src && src.indexOf('http') === 0) externalScripts.push(src);
                  });
                  results.push('external_scripts=' + externalScripts.length);

                  var links = document.querySelectorAll('link[href]');
                  var externalLinks = [];
                  links.forEach(function(l) {
                    var href = l.getAttribute('href');
                    if (href && href.indexOf('http') === 0) externalLinks.push(href);
                  });
                  results.push('external_links=' + externalLinks.length);

                } catch(e) { errors.push('late: ' + e.message); }
                finish();
              }, 1500);
            } catch(e) { errors.push('mrc: ' + e.message); finish(); }
          }, 1500);
        } catch(e) { errors.push('results: ' + e.message); finish(); }
      }, 1500);
    } catch(e) { errors.push('setup: ' + e.message); finish(); }
  }, 2000);

  function finish() {
    var output = { status: errors.length === 0 ? 'PASS' : 'FAIL', errors: errors, results: results, timestamp: new Date().toISOString() };
    var div = document.createElement('div');
    div.id = 'qa-results';
    div.textContent = JSON.stringify(output, null, 2);
    div.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;background:#000;color:#0f0;padding:20px;font-family:monospace;font-size:12px;max-height:100vh;overflow:auto;';
    document.body.appendChild(div);
    document.title = 'UIQA:' + output.status;
  }

  setTimeout(function() {
    if (!document.getElementById('qa-results')) { errors.push('TIMEOUT'); finish(); }
  }, 12000);
})();
