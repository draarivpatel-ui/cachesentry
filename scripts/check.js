#!/usr/bin/env node
/**
 * CacheSentry - scripts/check.js
 * Pre-submission validation:
 *   1. Syntax-check all JavaScript files (node --check)
 *   2. Verify zero external URLs are loaded (no http(s):// resource references)
 *   3. Verify .nojekyll exists (for GitHub Pages)
 *
 * Exits 0 on success, 1 on any failure.
 */

'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
let failures = 0;

function pass(msg) { console.log('  PASS  ' + msg); }
function fail(msg) { console.log('  FAIL  ' + msg); failures++; }

// ---------------------------------------------------------------------------
// 1. Syntax check all JS files
// ---------------------------------------------------------------------------

console.log('\n[1/3] Syntax check (node --check)');

const jsFiles = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      walk(full);
    } else if (entry.name.endsWith('.js')) {
      jsFiles.push(full);
    }
  }
}
walk(ROOT);

for (const file of jsFiles) {
  const rel = path.relative(ROOT, file);
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    pass(rel);
  } catch (e) {
    fail(rel + ' - ' + e.stderr?.toString().split('\n')[0] || e.message);
  }
}

// ---------------------------------------------------------------------------
// 2. Zero external URLs
// ---------------------------------------------------------------------------

console.log('\n[2/3] Zero external URL check');

// Patterns that would cause an external network request.
// We allow: XML namespace URIs (http://www.w3.org/...), data: URIs, and #fragment refs.
const EXTERNAL_PATTERNS = [
  { re: /src\s*=\s*["']https?:\/\//i, label: 'src="http..."' },
  { re: /href\s*=\s*["']https?:\/\//i, label: 'href="http..."' },
  { re: /@import\s+(?:url\()?["']?https?:\/\//i, label: 'CSS @import http' },
  { re: /url\(\s*["']?https?:\/\//i, label: 'CSS url(http...)' },
  { re: /fetch\(\s*["'`]https?:\/\//i, label: 'fetch(http...)' },
  { re: /import\s*\(\s*["'`]https?:\/\//i, label: 'dynamic import(http...)' },
  { re: /new\s+Worker\(\s*["'`]https?:\/\//i, label: 'Worker(http...)' },
  { re: /navigator\.sendBeacon\(\s*["'`]https?:\/\//i, label: 'sendBeacon(http...)' },
  { re: /\.open\(\s*["'][A-Z]+["']\s*,\s*["'`]https?:\/\//i, label: 'XHR open(http...)' },
];

// Files to scan (all text files in the app shell)
const scanFiles = [];
function walkText(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      walkText(full);
    } else {
      const ext = path.extname(entry.name).toLowerCase();
      if (['.js', '.html', '.css', '.webmanifest', '.json', '.md'].includes(ext) || entry.name === '.nojekyll') {
        scanFiles.push(full);
      }
    }
  }
}
walkText(ROOT);

let externalFound = false;
for (const file of scanFiles) {
  const rel = path.relative(ROOT, file);
  let content;
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const { re, label } of EXTERNAL_PATTERNS) {
      if (re.test(line)) {
        // Allow XML namespace declarations (not network requests)
        if (line.includes('www.w3.org')) continue;
        fail(rel + ':' + (i + 1) + ' - ' + label + ' -> ' + line.trim().slice(0, 100));
        externalFound = true;
      }
    }
  }
}

if (!externalFound) {
  pass('No external URLs found in ' + scanFiles.length + ' files');
}

// Also check: no <script src> or <link href> pointing outside the app
const htmlFile = path.join(ROOT, 'index.html');
if (fs.existsSync(htmlFile)) {
  const html = fs.readFileSync(htmlFile, 'utf8');
  const scriptSrcs = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]);
  const linkHrefs = [...html.matchAll(/<link[^>]+href=["']([^"']+)["']/gi)].map((m) => m[1]);
  const allRefs = [...scriptSrcs, ...linkHrefs];
  for (const ref of allRefs) {
    if (ref.startsWith('http://') || ref.startsWith('https://') || ref.startsWith('//')) {
      // data: URIs and relative paths are fine
      if (!ref.startsWith('data:')) {
        fail('index.html references external resource: ' + ref);
        externalFound = true;
      }
    }
  }
  if (!externalFound) {
    pass('index.html: all ' + allRefs.length + ' script/link refs are local or data: URIs');
  }
}

// ---------------------------------------------------------------------------
// 3. .nojekyll exists
// ---------------------------------------------------------------------------

console.log('\n[3/3] .nojekyll check');

const nojekyllPath = path.join(ROOT, '.nojekyll');
if (fs.existsSync(nojekyllPath)) {
  pass('.nojekyll exists (GitHub Pages will serve _-prefixed files)');
} else {
  fail('.nojekyll is missing - GitHub Pages would skip files starting with _');
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

console.log('');
if (failures > 0) {
  console.log('CHECK FAILED: ' + failures + ' problem(s) found.');
  process.exit(1);
} else {
  console.log('CHECK PASSED: syntax OK, zero external URLs, .nojekyll present.');
  process.exit(0);
}
