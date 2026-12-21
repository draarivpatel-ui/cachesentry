#!/usr/bin/env node
/**
 * CacheSentry — scripts/qa.js
 * Headless Chromium QA via Chrome DevTools Protocol (no npm dependencies).
 * Checks: console errors, page errors, horizontal overflow, external requests.
 * Usage: node scripts/qa.js
 */

'use strict';

const { spawn, execSync } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(__dirname, '..');
const INDEX_PATH = 'file://' + path.join(ROOT, 'index.html');

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
];

let chromeProc = null;
let debugPort = 9222;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function startChrome() {
  chromeProc = spawn(CHROME_PATH, [
    '--headless', '--disable-gpu', '--no-sandbox',
    `--remote-debugging-port=${debugPort}`,
    '--remote-allow-origins=*',
    'about:blank',
  ], { stdio: 'pipe' });

  // Wait for DevTools endpoint
  for (let i = 0; i < 30; i++) {
    try {
      const resp = await httpGet(`http://127.0.0.1:${debugPort}/json/version`);
      if (resp) return;
    } catch (e) { /* retry */ }
    await sleep(300);
  }
  throw new Error('Chrome DevTools endpoint did not become ready');
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { resolve(data); }
      });
    }).on('error', reject);
  });
}

function httpPut(url) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: 'PUT' }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { resolve(data); }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

// Minimal WebSocket client for CDP
class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      // Use raw WebSocket via Node's built-in (Node 22+) or the 'ws' pattern
      // Node 18+ has no built-in WebSocket client; use a raw TCP upgrade
      const url = new URL(this.wsUrl);
      const key = Buffer.from(Math.random().toString()).toString('base64').slice(0, 24).padEnd(24, 'A');
      const sock = require('net').connect(url.port, url.hostname, () => {
        sock.write(
          `GET ${url.pathname} HTTP/1.1\r\n` +
          `Host: ${url.host}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\n` +
          `Sec-WebSocket-Version: 13\r\n\r\n`
        );
      });

      let handshakeDone = false;
      let buffer = Buffer.alloc(0);

      sock.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        if (!handshakeDone) {
          const headerEnd = buffer.indexOf('\r\n\r\n');
          if (headerEnd === -1) return;
          handshakeDone = true;
          buffer = buffer.slice(headerEnd + 4);
          resolve();
        }
        this._processFrames(buffer, sock);
        buffer = Buffer.alloc(0);
      });

      sock.on('error', reject);
      this.sock = sock;
    });
  }

  _processFrames(buffer, sock) {
    let offset = 0;
    while (offset < buffer.length) {
      if (offset + 2 > buffer.length) break;
      const b0 = buffer[offset];
      const b1 = buffer[offset + 1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let headerLen = 2;

      if (payloadLen === 126) {
        if (offset + 4 > buffer.length) break;
        payloadLen = buffer.readUInt16BE(offset + 2);
        headerLen = 4;
      } else if (payloadLen === 127) {
        if (offset + 10 > buffer.length) break;
        payloadLen = Number(buffer.readBigUInt64BE(offset + 2));
        headerLen = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (offset + headerLen + maskLen + payloadLen > buffer.length) break;

      let payload = buffer.slice(offset + headerLen + maskLen, offset + headerLen + maskLen + payloadLen);
      if (masked) {
        const mask = buffer.slice(offset + headerLen, offset + headerLen + 4);
        payload = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
      }

      if (opcode === 1) { // text frame
        try {
          const msg = JSON.parse(payload.toString());
          if (msg.id && this.pending.has(msg.id)) {
            const { resolve, reject } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (msg.error) reject(new Error(JSON.stringify(msg.error)));
            else resolve(msg.result);
          } else if (msg.method) {
            this.events.push(msg);
          }
        } catch (e) { /* ignore */ }
      }

      offset += headerLen + maskLen + payloadLen;
    }
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      this.pending.set(id, { resolve, reject });
      const msg = JSON.stringify({ id, method, params });
      const payload = Buffer.from(msg);
      const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
      const masked = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));

      let header;
      if (payload.length < 126) {
        header = Buffer.from([0x81, 0x80 | payload.length]);
      } else if (payload.length < 65536) {
        header = Buffer.alloc(4);
        header[0] = 0x81; header[1] = 0x80 | 126;
        header.writeUInt16BE(payload.length, 2);
      } else {
        header = Buffer.alloc(10);
        header[0] = 0x81; header[1] = 0x80 | 127;
        header.writeBigUInt64BE(BigInt(payload.length), 2);
      }

      this.sock.write(Buffer.concat([header, mask, masked]));
    });
  }

  close() {
    if (this.sock) this.sock.destroy();
  }
}

async function runQA() {
  console.log('CacheSentry Browser QA\n');
  console.log('Starting headless Chrome...');
  await startChrome();
  console.log('Chrome ready.\n');

  const targets = await httpGet(`http://127.0.0.1:${debugPort}/json/list`);
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('No page target found');

  const client = new CDPClient(page.webSocketDebuggerUrl);
  await client.connect();

  const allResults = [];

  for (const vp of VIEWPORTS) {
    console.log(`\n=== ${vp.name} (${vp.width}x${vp.height}) ===`);

    const consoleErrors = [];
    const pageErrors = [];
    const externalRequests = [];

    await client.send('Runtime.enable');
    await client.send('Page.enable');
    await client.send('Network.enable');
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: vp.name === 'mobile',
    });

    // Collect events
    const origProcess = client._processFrames.bind(client);
    client._processFrames = function (buffer, sock) {
      // Let the original handler process, then scan events
      origProcess(buffer, sock);
      for (const evt of client.events) {
        if (evt.method === 'Runtime.consoleAPICalled' && evt.params.type === 'error') {
          consoleErrors.push(evt.params.args.map((a) => a.value || a.description).join(' '));
        }
        if (evt.method === 'Runtime.exceptionThrown') {
          pageErrors.push(evt.params.exceptionDetails.text + ': ' + (evt.params.exceptionDetails.exception?.description || ''));
        }
        if (evt.method === 'Network.requestWillBeSent') {
          const url = evt.params.request.url;
          if (!url.startsWith('file://') && !url.startsWith('data:') && !url.startsWith('blob:')) {
            externalRequests.push(url);
          }
        }
      }
      client.events = [];
    };

    // Navigate
    await client.send('Page.navigate', { url: INDEX_PATH });
    await sleep(3000);

    // Check horizontal overflow
    const overflowResult = await client.send('Runtime.evaluate', {
      expression: `(() => {
        const doc = document.documentElement;
        const body = document.body;
        return {
          scrollWidth: Math.max(doc.scrollWidth, body.scrollWidth),
          clientWidth: doc.clientWidth,
          hasOverflow: Math.max(doc.scrollWidth, body.scrollWidth) > doc.clientWidth,
        };
      })()`,
      returnByValue: true,
    });
    const overflow = overflowResult.result.value;

    // Run a simulation by clicking the button
    await client.send('Runtime.evaluate', {
      expression: `document.getElementById('run-sim').click()`,
    });
    await sleep(2000);

    // Check results are visible
    const resultsVisible = await client.send('Runtime.evaluate', {
      expression: `!document.getElementById('results').hidden`,
      returnByValue: true,
    });

    // Count table rows
    const rowCount = await client.send('Runtime.evaluate', {
      expression: `document.getElementById('comparison-tbody').children.length`,
      returnByValue: true,
    });

    // Compute MRC
    await client.send('Runtime.evaluate', {
      expression: `document.getElementById('run-mrc').click()`,
    });
    await sleep(2000);

    // Check MRC chart has content
    const mrcHasContent = await client.send('Runtime.evaluate', {
      expression: `document.getElementById('mrc-chart').children.length > 0`,
      returnByValue: true,
    });

    // Try export (check no errors thrown)
    await client.send('Runtime.evaluate', {
      expression: `document.getElementById('export-json').click()`,
    });
    await sleep(500);

    // Check theme toggle
    await client.send('Runtime.evaluate', {
      expression: `document.getElementById('theme-toggle').click()`,
    });
    await sleep(300);
    const themeAfter = await client.send('Runtime.evaluate', {
      expression: `document.documentElement.getAttribute('data-theme')`,
      returnByValue: true,
    });

    const result = {
      viewport: vp.name,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      externalRequests: externalRequests.length,
      hasHorizontalOverflow: overflow.hasOverflow,
      scrollWidth: overflow.scrollWidth,
      clientWidth: overflow.clientWidth,
      resultsVisible: resultsVisible.result.value,
      tableRows: rowCount.result.value,
      mrcHasContent: mrcHasContent.result.value,
      themeToggleWorks: themeAfter.result.value === 'light' || themeAfter.result.value === 'dark',
      consoleErrorDetails: consoleErrors,
      pageErrorDetails: pageErrors,
      externalRequestDetails: externalRequests,
    };

    allResults.push(result);

    console.log(`  Console errors:    ${result.consoleErrors} ${result.consoleErrors > 0 ? JSON.stringify(consoleErrors) : ''}`);
    console.log(`  Page errors:       ${result.pageErrors} ${result.pageErrors > 0 ? JSON.stringify(pageErrors) : ''}`);
    console.log(`  External requests: ${result.externalRequests} ${result.externalRequests > 0 ? JSON.stringify(externalRequests) : ''}`);
    console.log(`  Horizontal overflow: ${result.hasHorizontalOverflow} (scrollWidth=${result.scrollWidth}, clientWidth=${result.clientWidth})`);
    console.log(`  Results visible:   ${result.resultsVisible}`);
    console.log(`  Table rows:        ${result.tableRows}`);
    console.log(`  MRC chart rendered: ${result.mrcHasContent}`);
    console.log(`  Theme toggle:      ${result.themeToggleWorks}`);

    client.events = [];
  }

  client.close();
  chromeProc.kill();

  // Summary
  console.log('\n=== SUMMARY ===');
  let allPassed = true;
  for (const r of allResults) {
    const passed = r.consoleErrors === 0 && r.pageErrors === 0 &&
      r.externalRequests === 0 && !r.hasHorizontalOverflow &&
      r.resultsVisible && r.tableRows === 6 && r.mrcHasContent;
    console.log(`${r.viewport}: ${passed ? 'PASS' : 'FAIL'}`);
    if (!passed) allPassed = false;
  }

  console.log('');
  if (allPassed) {
    console.log('ALL QA CHECKS PASSED');
    process.exit(0);
  } else {
    console.log('QA CHECKS FAILED');
    process.exit(1);
  }
}

runQA().catch((e) => {
  console.error('QA failed:', e);
  if (chromeProc) chromeProc.kill();
  process.exit(1);
});
