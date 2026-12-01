/**
 * Real Google Chrome GUI Playwright launcher, test runner, and honest reporting utilities.
 * Zero bypasses: never mutates app globals, never stubs MediaDevices, never deletes showOpenFilePicker.
 */

import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try {
    return require('playwright');
  } catch {
    // Fallback to global npm root if playwright is installed globally
    try {
      const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
      const globalPkg = path.join(globalRoot, 'playwright');
      if (fs.existsSync(globalPkg)) return require(globalPkg);
    } catch {
      // Ignore npm probe errors
    }
    const nvmFallback = path.join(path.dirname(path.dirname(process.execPath)), 'lib', 'node_modules', 'playwright');
    if (fs.existsSync(nvmFallback)) return require(nvmFallback);
    throw new Error('Playwright package not found locally or globally. Install with: npm i -g playwright');
  }
}

const { chromium } = loadPlaywright();

export const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
export const CHROME_EXECUTABLE = '/usr/bin/google-chrome';
export const DEFAULT_BASE_URL = process.env.E2E_BASE_URL || 'https://tools.widifirmaan.web.id';

export function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

export async function launchRealChrome(options = {}) {
  const denyPermissions = Boolean(options.denyPermissions);
  const fakeWavPath = options.fakeAudioWavPath || path.join(ROOT, 'test-assets', 'sample.wav');
  const args = [
    '--window-size=1440,900',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
  ];
  if (denyPermissions) {
    args.push('--deny-permission-prompts');
  } else {
    args.push(
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${fakeWavPath}`,
      '--enable-usermedia-screen-capturing',
      '--allow-http-screen-capture',
      '--auto-select-desktop-capture-source=Entire screen'
    );
  }
  const browser = await chromium.launch({
    executablePath: CHROME_EXECUTABLE,
    headless: false,
    args,
  });
  return browser;
}

export async function createCleanContext(browser, baseURL, recordVideoDir = null, options = {}) {
  const opts = {
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    baseURL,
    permissions: Array.isArray(options.permissions)
      ? options.permissions
      : ['clipboard-read', 'clipboard-write', 'microphone', 'camera'],
  };
  if (recordVideoDir) {
    ensureDir(recordVideoDir);
    opts.recordVideo = { dir: recordVideoDir, size: { width: 1280, height: 720 } };
  }
  return browser.newContext(opts);
}

const STATIC_EXT_RE = /\.(?:js|mjs|css|html|wasm|png|jpe?g|webp|svg|ico|woff2?|ttf|json)(?:$|\?)/i;

/** Attach strict page error / console error / requestfailed / HTTP >= 400 telemetry to a Playwright page, with clean detach(). */
export function attachPageMonitors(page, options = {}) {
  const telemetry = {
    pageErrors: [],
    ignoredPageErrors: [],
    consoleErrors: [],
    httpErrors: [],
    staticHttpErrors: [],
    requestFailures: [],
    ignoredThirdPartyBeaconFailures: 0,
  };
  const allowPageErrors = Array.isArray(options.allowPageErrors) ? options.allowPageErrors : [];
  const allowHttpStatuses = new Set(options.allowHttpStatuses || []);
  const allowRequestFailureUrls = Array.isArray(options.allowRequestFailureUrls) ? options.allowRequestFailureUrls : [];
  const onPageError = (err) => {
    const txt = String(err);
    if (allowPageErrors.some((re) => (re instanceof RegExp ? re.test(txt) : txt.includes(re)))) {
      telemetry.ignoredPageErrors.push(txt);
      return;
    }
    telemetry.pageErrors.push(txt);
  };
  const onConsole = (msg) => {
    if (msg.type() === 'error') {
      telemetry.consoleErrors.push(msg.text());
    }
  };
  const onRequestFailed = (req) => {
    const url = req.url();
    const errText = req.failure()?.errorText || 'failed';
    if (allowRequestFailureUrls.some((re) => (re instanceof RegExp ? re.test(url) : url.includes(re)))) {
      return;
    }
    // Edge-injected Cloudflare Web Analytics beacon may be blocked by local DNS/hosts ad-blocking; track exact count only for matching Chromium console noise
    if (
      url.startsWith('https://static.cloudflareinsights.com/beacon.min.js') &&
      (errText === 'net::ERR_CONNECTION_REFUSED' || errText === 'net::ERR_BLOCKED_BY_CLIENT')
    ) {
      telemetry.ignoredThirdPartyBeaconFailures += 1;
      return;
    }
    // Canceled requests (navigation away while WASM/iframe loads, AbortController upload/search cancel)
    if (errText === 'net::ERR_ABORTED') return;
    telemetry.requestFailures.push(`${errText} ${url}`);
  };
  const onResponse = (res) => {
    const status = res.status();
    const url = res.url();
    if (status >= 500 && !allowHttpStatuses.has(status)) {
      telemetry.httpErrors.push(`${status} ${url}`);
    } else if (status >= 400 && !allowHttpStatuses.has(status)) {
      const parsedPath = (() => {
        try {
          return new URL(url).pathname;
        } catch {
          return url;
        }
      })();
      if (STATIC_EXT_RE.test(parsedPath) || parsedPath === '/' || parsedPath.startsWith('/tools/') || parsedPath.startsWith('/apps/')) {
        telemetry.staticHttpErrors.push(`${status} ${url}`);
      } else if (!options.ignoreApi4xx) {
        telemetry.httpErrors.push(`${status} ${url}`);
      }
    }
  };
  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  page.on('requestfailed', onRequestFailed);
  page.on('response', onResponse);
  telemetry.detach = () => {
    page.off('pageerror', onPageError);
    page.off('console', onConsole);
    page.off('requestfailed', onRequestFailed);
    page.off('response', onResponse);
  };
  return telemetry;
}

/** Merge extra secondary page telemetry into active test telemetry cleanly. */
export function monitorSecondaryPage(page, parentMon, options = {}) {
  const sec = attachPageMonitors(page, options);
  return {
    telemetry: sec,
    flushAndDetach() {
      sec.detach();
      if (!parentMon) return sec;
      parentMon.pageErrors.push(...sec.pageErrors);
      parentMon.consoleErrors.push(...sec.consoleErrors);
      parentMon.httpErrors.push(...sec.httpErrors);
      parentMon.staticHttpErrors.push(...sec.staticHttpErrors);
      parentMon.requestFailures.push(...sec.requestFailures);
      parentMon.ignoredThirdPartyBeaconFailures =
        (parentMon.ignoredThirdPartyBeaconFailures || 0) + (sec.ignoredThirdPartyBeaconFailures || 0);
      return sec;
    },
  };
}

/**
 * Execute a named real-user test case and capture a failure screenshot without hiding failures.
 */
export function createSuiteRunner(suiteName, artifactDir) {
  ensureDir(artifactDir);
  const results = [];

  async function runCase(name, page, fn, caseOptions = {}) {
    const started = Date.now();
    const mon = attachPageMonitors(page, {
      ignoreApi4xx: caseOptions.ignoreApi4xx !== undefined ? caseOptions.ignoreApi4xx : true,
      allowHttpStatuses: caseOptions.allowHttpStatuses,
      allowRequestFailureUrls: caseOptions.allowRequestFailureUrls,
    });
    const allowConsoleErrors = Boolean(caseOptions.allowConsoleErrors);
    const takeFailShot = async () => {
      const safeSlug = `${suiteName}_${name}`.replace(/[^a-z0-9_-]+/gi, '_').slice(0, 90);
      const shotPath = path.join(artifactDir, `FAIL_${safeSlug}.png`);
      try {
        await page.screenshot({ path: shotPath, fullPage: false });
        return shotPath;
      } catch (shotErr) {
        return `(screenshot failed: ${shotErr.message})`;
      }
    };
    try {
      const detail = await fn(mon);
      const durationMs = Date.now() - started;
      let beaconConsoleAllowance = mon.ignoredThirdPartyBeaconFailures || 0;
      const unexpectedConsole = allowConsoleErrors
        ? []
        : mon.consoleErrors.filter((txt) => {
            if (/^Failed to load resource:.*the server responded with a status of (4\d\d)/.test(txt)) return false;
            if (
              beaconConsoleAllowance > 0 &&
              /^Failed to load resource:.*(?:ERR_CONNECTION_REFUSED|ERR_BLOCKED_BY_CLIENT)/.test(txt)
            ) {
              beaconConsoleAllowance -= 1;
              return false;
            }
            return true;
          });
      const allHttp = [...mon.httpErrors, ...mon.staticHttpErrors, ...mon.requestFailures];
      const entry = {
        suite: suiteName,
        name,
        status: 'PASS',
        durationMs,
        detail: detail || '',
        pageErrors: mon.pageErrors,
        consoleErrors: mon.consoleErrors,
        httpErrors: allHttp,
      };
      // Fail strictly if an unexpected unhandled runtime pageerror, console error, static >=400, 5xx, or failed request occurred
      if (mon.pageErrors.length > 0 || allHttp.length > 0 || unexpectedConsole.length > 0) {
        entry.status = 'FAIL';
        entry.screenshot = await takeFailShot();
        entry.error = `Runtime errors: pageErrors=${mon.pageErrors.join(' | ')} consoleErrors=${unexpectedConsole.join(' | ')} httpErrors=${allHttp.join(' | ')}`;
      }
      results.push(entry);
      const icon = entry.status === 'PASS' ? 'PASS' : 'FAIL';
      console.log(`  [${icon}] ${suiteName} :: ${name} (${durationMs}ms)${entry.detail ? ' — ' + entry.detail : ''}`);
      if (entry.status === 'FAIL') console.error(`         Error: ${entry.error}`);
      return entry;
    } catch (err) {
      const durationMs = Date.now() - started;
      const shotPath = await takeFailShot();
      const entry = {
        suite: suiteName,
        name,
        status: 'FAIL',
        durationMs,
        error: err?.stack ? `${err.message}\n${err.stack.split('\n').slice(1, 4).join('\n')}` : String(err),
        screenshot: shotPath,
        pageErrors: mon.pageErrors,
        consoleErrors: mon.consoleErrors,
        httpErrors: [...mon.httpErrors, ...mon.staticHttpErrors, ...mon.requestFailures],
      };
      results.push(entry);
      console.log(`  [FAIL] ${suiteName} :: ${name} (${durationMs}ms) — ${err?.message || String(err)}`);
      if (mon.consoleErrors.length > 0) {
        console.error(`         Console errors: ${mon.consoleErrors.slice(0, 5).join(' | ')}`);
      }
      return entry;
    } finally {
      mon.detach();
    }
  }

  return { runCase, results };
}

/** Trigger a real UI download and return `{ filename, bytes, size }` safely. Retries once on transient browser-canceled save. */
export async function captureDownloadBytes(page, triggerAction, tmpDir, timeoutMs = 30000) {
  ensureDir(tmpDir);
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: timeoutMs }),
        triggerAction(),
      ]);
      const suggested = path.basename(download.suggestedFilename() || 'download.bin');
      const dest = path.join(tmpDir, `${Date.now()}_${Math.floor(Math.random() * 1000)}_${suggested}`);
      await download.saveAs(dest);
      const failure = await download.failure();
      if (failure) {
        throw new Error(`Browser download failed (${suggested}): ${failure}`);
      }
      const bytes = fs.readFileSync(dest);
      return { filename: suggested, path: dest, bytes, size: bytes.length };
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || err);
      if (attempt === 0 && /canceled/i.test(msg)) {
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

/** Upload file via real hidden/visible <input type="file"> using Playwright filechooser when clicked. */
export async function uploadViaFileChooser(page, clickAction, filePaths, timeoutMs = 10000) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: timeoutMs }),
    clickAction(),
  ]);
  await chooser.setFiles(filePaths);
}

export function assertAsciiMagic(bytes, offset, expectedStr, label = 'file') {
  const actual = bytes.subarray(offset, offset + expectedStr.length).toString('latin1');
  if (actual !== expectedStr) {
    throw new Error(`Expected ${label} magic "${expectedStr}" at offset ${offset}, got "${actual}"`);
  }
}

/** Generate valid minimal fixture files (BMP/PNG/TXT/WAV) only for E2E uploads if not in test-assets. */
export function buildSampleTextFile(destDir, filename, content) {
  ensureDir(destDir);
  const full = path.join(destDir, filename);
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

/** Generate a mono PCM16 WAV sine-tone fixture for headless/fake-mic audio tests. */
export function buildToneWavFile(destDir, filename, freqHz, durationSec = 3, sampleRate = 44100) {
  ensureDir(destDir);
  const full = path.join(destDir, filename);
  const numSamples = Math.max(1, Math.floor(sampleRate * durationSec));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  const amp = 24576;
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amp);
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  fs.writeFileSync(full, buf);
  return full;
}

/** Build a valid minimal ASCII DXF drawing with a LINE entity for CADCraft tests. */
export function buildSampleDxf(destDir, filename = 'e2e_square.dxf') {
  ensureDir(destDir);
  const dxf = [
    '0', 'SECTION',
    '2', 'HEADER',
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'ENTITIES',
    '0', 'LINE',
    '8', '0',
    '10', '0.0', '20', '0.0', '30', '0.0',
    '11', '100.0', '21', '100.0', '31', '0.0',
    '0', 'ENDSEC',
    '0', 'EOF',
    '',
  ].join('\n');
  const full = path.join(destDir, filename);
  fs.writeFileSync(full, dxf, 'utf8');
  return full;
}

/** Dispatch a real browser Drag & Drop event containing a File onto a dropzone selector. */
export async function simulateDropzoneFile(page, dropzoneSelector, filePath, mimeType = 'application/octet-stream') {
  const bytes = Array.from(fs.readFileSync(filePath));
  const fileName = path.basename(filePath);
  await page.evaluate(
    ({ sel, byteArr, name, type }) => {
      const target = document.querySelector(sel);
      if (!target) throw new Error('Dropzone not found: ' + sel);
      const file = new File([new Uint8Array(byteArr)], name, { type });
      const dt = new DataTransfer();
      dt.items.add(file);
      for (const evtName of ['dragenter', 'dragover', 'drop']) {
        const evt = new DragEvent(evtName, { bubbles: true, cancelable: true, dataTransfer: dt });
        target.dispatchEvent(evt);
      }
    },
    { sel: dropzoneSelector, byteArr: bytes, name: fileName, type: mimeType }
  );
}

/** Verify a `.btn-icon` control did not overflow past square compact button bounds. */
export async function assertCompactIconButton(page, selector, maxWidthPx = 48) {
  const box = await page.locator(selector).boundingBox();
  if (!box || box.width > maxWidthPx) {
    throw new Error(`Expected compact icon button ${selector} <= ${maxWidthPx}px wide, got ${JSON.stringify(box)}`);
  }
}

/** Decode an image Buffer on an offscreen browser canvas and return dimensions, alpha counts & corner RGB. */
export async function inspectImageBuffer(page, imageBuffer, mimeType = 'image/png') {
  return await page.evaluate(
    async ({ byteArr, type }) => {
      const blob = new Blob([new Uint8Array(byteArr)], { type });
      const bmp = await createImageBitmap(blob);
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let transparentCount = 0;
      let opaqueCount = 0;
      for (let i = 3; i < data.length; i += 4) {
        const a = data[i];
        if (a < 255) transparentCount++;
        if (a > 0) opaqueCount++;
      }
      return {
        width: c.width,
        height: c.height,
        transparentCount,
        opaqueCount,
        cornerRgb: [data[0], data[1], data[2], data[3]],
      };
    },
    { byteArr: Array.from(imageBuffer), type: mimeType }
  );
}

/** Decode a PNG Buffer on an offscreen browser canvas and verify real alpha transparency + subject presence. */
export async function assertPngHasAlphaTransparency(page, pngBuffer, label = 'PNG') {
  const stats = await inspectImageBuffer(page, pngBuffer, 'image/png');
  if (stats.transparentCount === 0 || stats.opaqueCount === 0) {
    throw new Error(`${label} alpha check failed: ${JSON.stringify(stats)}`);
  }
  return stats;
}

/** Inspect PDF page count & page dimensions via already-loaded browser window.PDFLib. */
export async function inspectPdfBuffer(page, pdfBuffer) {
  return await page.evaluate(async (byteArr) => {
    if (!window.PDFLib) throw new Error('window.PDFLib not available on current page');
    const doc = await window.PDFLib.PDFDocument.load(new Uint8Array(byteArr));
    return {
      pageCount: doc.getPageCount(),
      sizes: doc.getPages().map((p) => p.getSize()),
    };
  }, Array.from(pdfBuffer));
}

/** Generate a valid binary WebP image file using Chrome canvas encoding. */
export async function buildSampleWebpFile(page, destDir, filename = 'sample_qa.webp') {
  ensureDir(destDir);
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 100;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#0ea5e9';
    ctx.fillRect(0, 0, 160, 100);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(40, 20, 80, 60);
    const dataUrl = c.toDataURL('image/webp', 0.9);
    return dataUrl.split(',')[1];
  });
  const full = path.join(destDir, filename);
  fs.writeFileSync(full, Buffer.from(b64, 'base64'));
  return full;
}

/** Generate a valid 64x64 fully transparent PNG (alpha=0) for negative stego/palette tests. */
export async function buildTransparentPngFile(page, destDir, filename = 'empty_alpha.png') {
  ensureDir(destDir);
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    return c.toDataURL('image/png').split(',')[1];
  });
  const full = path.join(destDir, filename);
  fs.writeFileSync(full, Buffer.from(b64, 'base64'));
  return full;
}

/** Read current text from browser clipboard. */
export async function readClipboardText(page) {
  return await page.evaluate(() => navigator.clipboard.readText());
}

/** Poll browser clipboard text cleanly until predicate returns truthy or timeout elapses. */
export async function waitForClipboardMatch(page, predicateFn, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    try {
      last = await readClipboardText(page);
      if (predicateFn(last)) return last;
    } catch {
      // Transient clipboard focus timing; retry until deadline
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for clipboard match (last: ${String(last).slice(0, 80)})`);
}

/** Read PNG image size from browser clipboard if present. */
export async function readClipboardPngSize(page) {
  return await page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      if (item.types.includes('image/png')) {
        const blob = await item.getType('image/png');
        return blob.size;
      }
    }
    return 0;
  });
}

/** Run `actionFn`, capture & accept the next dialog deterministically without deadlock or fixed sleep. */
export async function captureNextDialog(page, actionFn, timeoutMs = 5000) {
  const effectiveTimeout = Math.max(timeoutMs || 5000, 5000);
  let resolveDialog;
  let rejectDialog;
  const waiter = new Promise((resolve, reject) => {
    resolveDialog = resolve;
    rejectDialog = reject;
  });
  let timer = null;
  const handler = async (d) => {
    clearTimeout(timer);
    const msg = d.message();
    await d.accept().catch(() => {});
    resolveDialog(msg);
  };
  timer = setTimeout(() => {
    page.off('dialog', handler);
    rejectDialog(new Error(`Timed out after ${effectiveTimeout}ms waiting for dialog`));
  }, effectiveTimeout);
  page.once('dialog', handler);
  try {
    await actionFn();
    return await waiter;
  } finally {
    clearTimeout(timer);
    page.off('dialog', handler);
  }
}
