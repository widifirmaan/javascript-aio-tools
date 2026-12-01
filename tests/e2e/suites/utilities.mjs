/**
 * Real-Chrome GUI E2E test suite for all 23 browser utilities (`tools/*.html`).
 * Covers every interactive tab, preset, format, slider, toggle, clipboard copy,
 * drag-drop/file-upload, real download, and negative/error state across all 23 tools.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT,
  ensureDir,
  launchRealChrome,
  createCleanContext,
  createSuiteRunner,
  attachPageMonitors,
  monitorSecondaryPage,
  captureDownloadBytes,
  uploadViaFileChooser,
  assertAsciiMagic,
  buildSampleTextFile,
  simulateDropzoneFile,
  assertCompactIconButton,
  assertPngHasAlphaTransparency,
  inspectImageBuffer,
  inspectPdfBuffer,
  buildSampleWebpFile,
  buildTransparentPngFile,
  buildToneWavFile,
  readClipboardText,
  waitForClipboardMatch,
  readClipboardPngSize,
  captureNextDialog,
} from '../helpers/chrome-runner.mjs';

async function probeRealAudioTunerTone(baseURL, parentMon, wavPath, checkFn) {
  const probeBrowser = await launchRealChrome({ fakeAudioWavPath: wavPath });
  try {
    const probeCtx = await createCleanContext(probeBrowser, baseURL);
    const probePage = await probeCtx.newPage();
    const probeMon = monitorSecondaryPage(probePage, parentMon);
    try {
      await probePage.goto('/tools/audio-tuner.html', { waitUntil: 'networkidle' });
      await probePage.locator('#sliderSensitivity').fill('0.03');
      await probePage.locator('#sliderSensitivity').dispatchEvent('input');
      await probePage.locator('#btnToggleMic').click();
      await probePage.waitForFunction(checkFn, null, { timeout: 12000 });
      const snap = await probePage.evaluate(() => ({
        note: (document.getElementById('noteDisplay')?.textContent || '').trim(),
        octave: (document.getElementById('octaveDisplay')?.textContent || '').trim(),
        freq: (document.getElementById('freqDisplay')?.textContent || '').trim(),
        status: (document.getElementById('tuneStatusText')?.textContent || '').trim(),
        needleLeft: parseFloat(document.getElementById('centsNeedle')?.style.left || '50'),
      }));
      const micLabel = await probePage.locator('#btnToggleMic').getAttribute('aria-label').catch(() => '');
      if (micLabel === 'Stop Listening') await probePage.locator('#btnToggleMic').click().catch(() => {});
      return snap;
    } finally {
      probeMon.flushAndDetach();
      await probeCtx.close();
    }
  } finally {
    await probeBrowser.close();
  }
}

const ASSETS = path.join(ROOT, 'test-assets');

function buildTwoPagePdf(destDir, filename = 'e2e_twopage.pdf') {
  ensureDir(destDir);
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 7 0 R >> >> >> endobj',
    '4 0 obj << /Length 38 >> stream\nBT /F1 20 Tf 72 700 Td (Page 1) Tj ET\nendstream endobj',
    '5 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >> endobj',
    '6 0 obj << /Length 38 >> stream\nBT /F1 20 Tf 72 700 Td (Page 2) Tj ET\nendstream endobj',
    '7 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (const o of objs) {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += o + '\n';
  }
  const xrefPos = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    out += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  out += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  const full = path.join(destDir, filename);
  fs.writeFileSync(full, out, 'utf8');
  return full;
}

function parseFilter(filterRegex) {
  if (!filterRegex) return null;
  return new RegExp(filterRegex, 'i');
}

export async function runUtilitiesSuite(browser, baseURL, artifactDir, options = {}) {
  const { runCase, results } = createSuiteRunner('Utilities23', artifactDir);
  const filterRe = parseFilter(options.filter);
  const tmpDir = path.join(artifactDir, 'downloads_utilities');
  const tmpFixtureDir = path.join(artifactDir, 'fixtures_utilities');
  ensureDir(tmpDir);
  ensureDir(tmpFixtureDir);
  const context = await createCleanContext(browser, baseURL);
  const page = await context.newPage();

  const shouldRun = (label) => !filterRe || filterRe.test(label);
  let sharedMultiPagePdfPath = null;

  try {
    if (shouldRun('01 image-compressor')) {
      await runCase('01 image-compressor :: JPG+PNG+dropzone, quality size scaling, corrupt guard & reset', page, async () => {
        await page.goto('/tools/image-compressor.html', { waitUntil: 'networkidle' });
        await page.locator('#dropzone').waitFor({ state: 'visible', timeout: 5000 });
        const origSampleSize = fs.statSync(path.join(ASSETS, 'sample.jpg')).size;
        await simulateDropzoneFile(page, '#dropzone', path.join(ASSETS, 'sample.jpg'), 'image/jpeg');
        await page.locator('#download-btn').waitFor({ state: 'visible', timeout: 15000 });
        assert.ok((await page.locator('#original-size').innerText()).trim().length > 0);
        assert.ok(await page.locator('#savings').innerText().then((s) => /\d+(\.\d+)?\s*(Bytes|KB|MB)\s*\(\d+(\.\d+)?%\)/i.test(s)), 'Expected numeric savings text');

        let prevCompTxt = '';
        for (const q of [90, 80, 70, 50]) {
          await page.locator(`button[onclick="setQuality(${q})"]`).click();
          await page.waitForTimeout(180);
          assert.equal(await page.locator('#quality-value').innerText(), `${q}%`);
          assert.equal(await page.locator(`button[onclick="setQuality(${q})"]`).evaluate((el) => el.classList.contains('active')), true);
          if (q === 90) prevCompTxt = await page.locator('#compressed-size').innerText();
          if (q === 50) assert.notEqual(await page.locator('#compressed-size').innerText(), prevCompTxt);
        }
        await page.locator('button[onclick="setQuality(90)"]').click();
        await page.waitForTimeout(180);
        const dl90 = await captureDownloadBytes(page, () => page.locator('#download-btn').click(), tmpDir);

        await page.locator('#quality-slider').fill('35');
        await page.locator('#quality-slider').dispatchEvent('input');
        await page.locator('#quality-slider').dispatchEvent('change');
        await page.waitForTimeout(220);
        assert.equal(await page.locator('#quality-value').innerText(), '35%');
        const compressedLabel = await page.locator('#compressed-size').innerText();
        const savingsText = await page.locator('#savings').innerText();
        assert.match(savingsText, /\(\d+(\.\d+)?%\)/);

        const dlJpg = await captureDownloadBytes(page, () => page.locator('#download-btn').click(), tmpDir);
        assert.ok(dlJpg.bytes[0] === 0xff && dlJpg.bytes[1] === 0xd8 && dlJpg.bytes[2] === 0xff, 'Expected JPEG SOI magic');
        assert.ok(dlJpg.size < dl90.size && dlJpg.size < origSampleSize, `Expected q35 (${dlJpg.size}B) < q90 (${dl90.size}B) and original (${origSampleSize}B)`);

        await page.locator('#quality-slider').fill('10');
        await page.locator('#quality-slider').dispatchEvent('input');
        await page.waitForTimeout(180);
        const dl10 = await captureDownloadBytes(page, () => page.locator('#download-btn').click(), tmpDir);
        assert.ok(dl10.size < dlJpg.size, `Expected q10 (${dl10.size}B) < q35 (${dlJpg.size}B)`);

        const dims90 = await inspectImageBuffer(page, dl90.bytes, 'image/jpeg');
        const dims35 = await inspectImageBuffer(page, dlJpg.bytes, 'image/jpeg');
        assert.equal(dims35.width, dims90.width);
        assert.equal(dims35.height, dims90.height);

        await page.locator('button[onclick="resetCompressor()"]').click();
        assert.ok(await page.locator('#compressorArea').evaluate((el) => el.classList.contains('d-none')));
        assert.equal(await page.locator('#quality-slider').inputValue(), '80');
        assert.equal(await page.locator('#quality-value').innerText(), '80%');

        const webpPath = await buildSampleWebpFile(page, tmpFixtureDir, 'comp_input.webp');
        await page.locator('#file-input').setInputFiles(webpPath);
        await page.locator('#download-btn').waitFor({ state: 'visible', timeout: 15000 });
        const dlWebp = await captureDownloadBytes(page, () => page.locator('#download-btn').click(), tmpDir);
        assert.ok(dlWebp.bytes[0] === 0xff && dlWebp.bytes[1] === 0xd8 && dlWebp.bytes[2] === 0xff);
        await page.locator('button[onclick="resetCompressor()"]').click();

        const badJpg = buildSampleTextFile(tmpFixtureDir, 'corrupt_img.jpg', 'NOT_A_REAL_JPEG_IMAGE');
        const compErrMsg = await captureNextDialog(page, () => page.locator('#file-input').setInputFiles(badJpg), 5000);
        assert.match(compErrMsg, /Unable to decode/i, `Expected corrupt image alert in compressor, got: ${compErrMsg}`);

        const zeroSvgComp = buildSampleTextFile(tmpFixtureDir, 'zero_comp.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"></svg>');
        const zeroCompMsg = await captureNextDialog(page, () => page.locator('#file-input').setInputFiles(zeroSvgComp), 5000);
        assert.match(zeroCompMsg, /zero width or height|Unable to decode/i, `Expected 0x0 image alert, got: ${zeroCompMsg}`);

        await page.locator('#file-input').setInputFiles(path.join(ASSETS, 'sample.png'));
        await page.locator('#download-btn').waitFor({ state: 'visible', timeout: 15000 });
        const dlPng = await captureDownloadBytes(page, () => page.locator('#download-btn').click(), tmpDir);
        assert.ok(dlPng.bytes[0] === 0xff && dlPng.bytes[1] === 0xd8 && dlPng.bytes[2] === 0xff, 'Expected compressed PNG->JPEG magic');
        return `drop+q35=${compressedLabel} (${dlJpg.size}B < q90=${dl90.size}B), png->jpg=${dlPng.size}B`;
      });
    }

    if (shouldRun('02 remove-bg')) {
      await runCase('02 remove-bg :: PNG + drop JPG portrait segmentation, alpha pixel check & reset', page, async () => {
        await page.goto('/tools/remove-bg.html', { waitUntil: 'networkidle' });
        await page.locator('#imageInput').setInputFiles(path.join(ASSETS, 'sample.png'));
        await page.locator('#previewSection').waitFor({ state: 'visible', timeout: 10000 });
        assert.equal(await page.locator('#downloadLink').evaluate((el) => el.classList.contains('disabled')), true);
        // Verify clicking disabled anchor does not trigger navigation or download
        await page.locator('#downloadLink').click({ force: true });
        assert.equal(await page.locator('#downloadLink').getAttribute('href'), null);
        await page.waitForFunction(
          () => {
            const st = document.getElementById('resultStatus')?.textContent || '';
            const dl = document.getElementById('downloadLink');
            const orig = document.getElementById('origImagePreview');
            const img = document.getElementById('resultImage');
            return /completed|done|ready/i.test(st) && dl && !dl.classList.contains('disabled') && dl.href.includes('blob:') && orig && orig.naturalWidth > 0 && img && img.complete && img.naturalWidth > 0;
          },
          null,
          { timeout: 60000 }
        );
        assert.match(await page.locator('#origInfo').innerText(), /\d+\u00D7\d+.*KB/);

        const dlPng = await captureDownloadBytes(page, () => page.locator('#downloadLink').click(), tmpDir);
        assert.equal(dlPng.bytes[0], 0x89);
        assertAsciiMagic(dlPng.bytes, 1, 'PNG', 'removed_bg PNG #1');
        const alphaPng = await assertPngHasAlphaTransparency(page, dlPng.bytes, 'RemoveBG PNG');

        await page.locator('button[onclick="resetTool()"]').click();
        assert.ok(await page.locator('#previewSection').evaluate((el) => el.classList.contains('d-none')));

        // Corrupt image rejection guard in remove-bg + error icon indicator + spinner stopped
        const badBg = buildSampleTextFile(tmpFixtureDir, 'corrupt_bg.png', 'NOT_A_VALID_PNG_IMAGE');
        const bgErr = await captureNextDialog(page, () => page.locator('#imageInput').setInputFiles(badBg), 10000);
        await page.waitForFunction(() => /Error/i.test(document.getElementById('resultStatus')?.textContent || ''), null, { timeout: 10000 });
        assert.match(bgErr, /Error processing image/i, `Expected corrupt remove-bg alert, got: ${bgErr}`);
        assert.equal(await page.locator('#downloadErrorIcon').evaluate((el) => !el.classList.contains('d-none')), true, 'Expected visible error icon on corrupt image failure');
        await page.locator('button[onclick="resetTool()"]').click();
        assert.ok(await page.locator('#previewSection').evaluate((el) => el.classList.contains('d-none')));

        // Second run via real dropzone onto #dropzone using sample.jpg
        await simulateDropzoneFile(page, '#dropzone', path.join(ASSETS, 'sample.jpg'), 'image/jpeg');
        await page.locator('#previewSection').waitFor({ state: 'visible', timeout: 10000 });
        await page.waitForFunction(
          () => {
            const st = document.getElementById('resultStatus')?.textContent || '';
            const dl = document.getElementById('downloadLink');
            const img = document.getElementById('resultImage');
            return /completed|done|ready/i.test(st) && dl && !dl.classList.contains('disabled') && dl.href.includes('blob:') && img && img.complete;
          },
          null,
          { timeout: 60000 }
        );
        const dlJpg = await captureDownloadBytes(page, () => page.locator('#downloadLink').click(), tmpDir);
        assert.equal(dlJpg.bytes[0], 0x89);
        assertAsciiMagic(dlJpg.bytes, 1, 'PNG', 'removed_bg PNG #2');
        const alphaJpg = await assertPngHasAlphaTransparency(page, dlJpg.bytes, 'RemoveBG JPG');
        await page.locator('button[onclick="resetTool()"]').click();
        return `png(${alphaPng.transparentCount}t)->${dlPng.size}B, dropJpg(${alphaJpg.transparentCount}t)->${dlJpg.size}B`;
      }, { allowConsoleErrors: true });
    }

    if (shouldRun('03 qr-code')) {
      await runCase('03 qr-code :: 6 types, URL/WiFi/vCard roundtrips, too-large guard, clipboard PNG/text, drop & camera', page, async () => {
        await page.goto('/tools/qr-code.html', { waitUntil: 'networkidle' });
        assert.equal((await page.locator('#lblSize').innerText()).trim(), '260 x 260 px');
        const payloadUrl = 'https://tools.widifirmaan.web.id/?qa=qr2026';
        await page.locator('#inputUrl').fill(payloadUrl);
        await page.locator('#qrColorDark').fill('#111827');
        await page.locator('#qrColorLight').fill('#ffffff');
        await page.locator('#qrSize').fill('320');
        await page.locator('#qrSize').dispatchEvent('input');
        await page.locator('#qrcodeContainer img:visible, #qrcodeContainer canvas:visible').first().waitFor({ state: 'visible', timeout: 10000 });
        assert.ok((await page.locator('#lblSize').innerText()).includes('320'));
        await page.locator('#btnCopyQr').click();
        await page.waitForTimeout(80);
        await page.locator('#btnCopyQr').click();
        await page.waitForTimeout(250);
        const clipPngBytes = await readClipboardPngSize(page);
        assert.ok(clipPngBytes > 100, `Expected PNG copied to clipboard, got ${clipPngBytes}B`);
        await page.waitForFunction(() => Boolean(document.querySelector('#btnCopyQr i.bi-clipboard')), null, { timeout: 4000 });

        const urlPng = await captureDownloadBytes(page, () => page.locator('#btnDownloadPng').click(), tmpDir);
        assert.equal(urlPng.bytes[0], 0x89);
        assertAsciiMagic(urlPng.bytes, 1, 'PNG', 'QR PNG');

        // WiFi nopass check + WPA special chars escaping
        await page.locator('#qrType').selectOption('wifi');
        await page.locator('#wifiSsid').fill('OpenGuestNet');
        await page.locator('#wifiAuth').selectOption('nopass');
        await page.waitForTimeout(100);
        const wifiOpenPng = await captureDownloadBytes(page, () => page.locator('#btnDownloadPng').click(), tmpDir);

        await page.locator('#wifiSsid').fill('QA_Studio_5G');
        await page.locator('#wifiPassword').fill('SecretWifi99');
        await page.locator('#wifiAuth').selectOption('WPA');
        await page.waitForTimeout(150);
        const wifiPng = await captureDownloadBytes(page, () => page.locator('#btnDownloadPng').click(), tmpDir);

        // Text overflow error check + valid Text/WhatsApp/Email/vCard PNG downloads for full 6-type roundtrip
        await page.locator('#qrType').selectOption('text');
        await page.locator('#inputText').fill('X'.repeat(3500));
        await page.waitForFunction(() => /too large/i.test(document.getElementById('qrcodeContainer')?.innerText || ''), null, { timeout: 5000 });
        assert.equal(await page.locator('#btnDownloadPng').isDisabled(), true, 'Expected Download disabled on QR overflow');
        assert.equal(await page.locator('#btnCopyQr').isDisabled(), true, 'Expected Copy disabled on QR overflow');

        await page.locator('#inputText').fill('QA Plain Text QR 2026');
        await page.locator('#qrcodeContainer img:visible, #qrcodeContainer canvas:visible').first().waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await page.locator('#btnDownloadPng').isDisabled(), false);
        const textPng = await captureDownloadBytes(page, () => page.locator('#btnDownloadPng').click(), tmpDir);

        await page.locator('#qrType').selectOption('whatsapp');
        await page.locator('#waPhone').fill('628123456789');
        await page.locator('#waMessage').fill('Hello QA');
        await page.waitForTimeout(100);
        const waPng = await captureDownloadBytes(page, () => page.locator('#btnDownloadPng').click(), tmpDir);

        await page.locator('#qrType').selectOption('email');
        await page.locator('#emailTo').fill('qa@example.com');
        await page.locator('#emailSubject').fill('Subject');
        await page.locator('#emailBody').fill('Body text');
        await page.waitForTimeout(100);
        const emailPng = await captureDownloadBytes(page, () => page.locator('#btnDownloadPng').click(), tmpDir);

        await page.locator('#qrType').selectOption('vcard');
        await page.locator('#vcardName').fill('Widi QA');
        await page.locator('#vcardPhone').fill('+62812345678');
        await page.locator('#vcardEmail').fill('w@widifirmaan.web.id');
        await page.locator('#vcardOrg').fill('QA Lab');
        await page.locator('#qrcodeContainer img:visible, #qrcodeContainer canvas:visible').first().waitFor({ state: 'visible', timeout: 5000 });
        const vcardPng = await captureDownloadBytes(page, () => page.locator('#btnDownloadPng').click(), tmpDir);

        // Scan ALL 6 QR types back (URL via dropzone, plus Text, WhatsApp, Email, WiFi, vCard) & check #btnOpenScanLink
        await page.locator('#scan-tab').click();
        await simulateDropzoneFile(page, '#scannerDropzone', urlPng.path, 'image/png');
        await page.locator('#scanResultBox').waitFor({ state: 'visible', timeout: 10000 });
        assert.equal((await page.locator('#scanResultText').inputValue()).trim(), payloadUrl);
        await page.locator('#btnCopyScan').click();
        await page.waitForTimeout(150);
        assert.equal((await readClipboardText(page)).trim(), payloadUrl);
        await page.locator('#btnOpenScanLink:not(.d-none)').waitFor({ state: 'visible', timeout: 5000 });

        await page.locator('#fileQrScan').setInputFiles(textPng.path);
        await page.waitForFunction(() => (document.getElementById('scanResultText')?.value || '') === 'QA Plain Text QR 2026');
        assert.ok(await page.locator('#btnOpenScanLink').evaluate((el) => el.classList.contains('d-none')));

        await page.locator('#fileQrScan').setInputFiles(waPng.path);
        await page.waitForFunction(() => (document.getElementById('scanResultText')?.value || '').startsWith('https://wa.me/628123456789'));
        assert.equal(await page.locator('#btnOpenScanLink').evaluate((el) => el.classList.contains('d-none')), false);

        await page.locator('#fileQrScan').setInputFiles(emailPng.path);
        await page.waitForFunction(() => (document.getElementById('scanResultText')?.value || '').startsWith('mailto:qa@example.com'));

        await page.locator('#fileQrScan').setInputFiles(wifiOpenPng.path);
        await page.waitForFunction(() => (document.getElementById('scanResultText')?.value || '').includes('T:nopass;;'));
        assert.equal((await page.locator('#scanResultText').inputValue()).trim(), 'WIFI:S:OpenGuestNet;T:nopass;;');

        await page.locator('#fileQrScan').setInputFiles(wifiPng.path);
        await page.waitForFunction(() => (document.getElementById('scanResultText')?.value || '').includes('QA_Studio_5G'));
        assert.ok((await page.locator('#scanResultText').inputValue()).includes('WIFI:'));
        assert.ok(await page.locator('#btnOpenScanLink').evaluate((el) => el.classList.contains('d-none')));

        await page.locator('#fileQrScan').setInputFiles(vcardPng.path);
        await page.waitForFunction(() => (document.getElementById('scanResultText')?.value || '').includes('BEGIN:VCARD'));
        const scannedVc = await page.locator('#scanResultText').inputValue();
        assert.ok(scannedVc.includes('FN:Widi QA') && scannedVc.includes('ORG:QA Lab') && scannedVc.includes('TEL:+62812345678'));
        assert.ok(await page.locator('#btnOpenScanLink').evaluate((el) => el.classList.contains('d-none')));

        await page.locator('#fileQrScan').setInputFiles(path.join(ASSETS, 'sample.jpg'));
        await page.waitForFunction(() => /No QR code found/i.test(document.getElementById('scanEmptyNotice')?.innerText || ''), null, { timeout: 8000 });

        // Live camera video element readiness check + return tab
        await page.locator('#btnStartCamera').click();
        await page.locator('#btnStopCamera').waitFor({ state: 'visible', timeout: 10000 });
        await page.waitForFunction(() => {
          const v = document.querySelector('#cameraReader video');
          return v && v.readyState >= 1 && v.videoWidth > 0;
        }, null, { timeout: 10000 });
        await page.locator('#btnStopCamera').click();
        await page.locator('#btnStartCamera').waitFor({ state: 'visible', timeout: 5000 });

        await page.locator('#generate-tab').click();
        await page.locator('#qrType').waitFor({ state: 'visible', timeout: 4000 });
        return `clipPNG=${clipPngBytes}B + drop+URL/WiFi/vCard roundtrips + overflow guard + video active`;
      });
    }

    if (shouldRun('04 pdf-tools')) {
      await runCase('04a pdf-tools :: dropzones, <2 guard, reorder/remove, merge 2 PDFs (page count) & WebP/JPG/PNG Img2PDF', page, async () => {
        await page.goto('/tools/pdf-tools.html', { waitUntil: 'networkidle' });
        await simulateDropzoneFile(page, '#dropzoneMergePdf', path.join(ASSETS, 'sample.pdf'), 'application/pdf');
        await page.waitForFunction(() => document.getElementById('mergeFileCount')?.textContent?.trim() === '1');

        const mergeGuardMsg = await captureNextDialog(page, () => page.locator('#btnMergePdf').click(), 5000);
        assert.ok(/2 PDF/i.test(mergeGuardMsg), `Expected <2 PDF guard alert, got: ${mergeGuardMsg}`);

        await page.locator('#mergeFileInput').setInputFiles([path.join(ASSETS, 'scanned-sample.pdf'), path.join(ASSETS, 'secret.txt')]);
        await page.locator('#mergeWarningBanner:not(.d-none)').waitFor({ state: 'visible', timeout: 5000 });
        assert.match(await page.locator('#mergeWarningBanner').innerText(), /skipped/i);
        await page.waitForFunction(() => document.getElementById('mergeFileCount')?.textContent?.trim() === '2');
        await page.locator('button[onclick="moveMergeFile(1, -1)"]').click();
        assert.deepEqual(await page.locator('#mergeFileList .js-pdf-name').allInnerTexts(), ['scanned-sample.pdf', 'sample.pdf']);
        await page.locator('button[onclick="removeMergeFile(1)"]').click();
        assert.equal(await page.locator('#mergeFileCount').innerText(), '1');
        await page.locator('#mergeFileInput').setInputFiles(path.join(ASSETS, 'sample.pdf'));
        await page.waitForFunction(() => document.getElementById('mergeFileCount')?.textContent?.trim() === '2');

        await page.locator('#btnMergePdf').click();
        await page.locator('#btnDownloadMerged').waitFor({ state: 'visible', timeout: 20000 });
        const mergedDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadMerged').click(), tmpDir);
        assertAsciiMagic(mergedDl.bytes, 0, '%PDF-', 'Merged 2-page PDF');
        const mergedMeta = await inspectPdfBuffer(page, mergedDl.bytes);
        assert.equal(mergedMeta.pageCount, 2, `Expected 2 merged PDF pages, got ${mergedMeta.pageCount}`);
        assert.notEqual(
          JSON.stringify(mergedMeta.sizes[0]),
          JSON.stringify(mergedMeta.sizes[1]),
          'Expected page 1 (scanned-sample) and page 2 (sample) dimensions to differ so order is verifiable'
        );
        sharedMultiPagePdfPath = mergedDl.path;

        await page.locator('#btnClearMerge').click();
        assert.equal(await page.locator('#mergeFileCount').innerText(), '0');

        // Image to PDF: dropzone drag + click chooser + skipped file banner + up/down reorder + removeImgFile + A4 dimension check
        await page.locator('#img2pdf-tab').click();
        const webpPath = await buildSampleWebpFile(page, tmpFixtureDir, 'qa_img2pdf.webp');
        await simulateDropzoneFile(page, '#dropzoneImg2Pdf', webpPath, 'image/webp');
        await uploadViaFileChooser(page, () => page.locator('#dropzoneImg2Pdf').click(), [
          path.join(ASSETS, 'sample.jpg'),
          path.join(ASSETS, 'secret.txt'),
          path.join(ASSETS, 'sample.png'),
        ]);
        await page.locator('#imgWarningBanner:not(.d-none)').waitFor({ state: 'visible', timeout: 5000 });
        assert.match(await page.locator('#imgWarningBanner').innerText(), /skipped/i);
        await page.waitForFunction(() => document.getElementById('imgFileCount')?.textContent?.trim() === '3');
        await page.locator('button[onclick="moveImgFile(0, 1)"]').click();
        assert.deepEqual(await page.locator('#imgFileList .js-img-name').allInnerTexts(), [
          'sample.jpg',
          'qa_img2pdf.webp',
          'sample.png',
        ]);
        await page.locator('button[onclick="removeImgFile(0)"]').click();
        assert.equal(await page.locator('#imgFileCount').innerText(), '2');
        await page.locator('button[onclick="moveImgFile(1, -1)"]').click();
        assert.deepEqual(await page.locator('#imgFileList .js-img-name').allInnerTexts(), [
          'sample.png',
          'qa_img2pdf.webp',
        ]);
        await page.locator('#imgPageSize').selectOption('original');
        await page.locator('#imgOrientation').selectOption('auto');
        await page.locator('#btnConvertImg2Pdf').click();
        await page.locator('#btnDownloadImgPdf').waitFor({ state: 'visible', timeout: 20000 });
        const origDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadImgPdf').click(), tmpDir);
        const origMeta = await inspectPdfBuffer(page, origDl.bytes);
        assert.equal(origMeta.pageCount, 2);
        assert.ok(origMeta.sizes.some((s) => Math.round(s.width) === 160 && Math.round(s.height) === 100), `Expected original 160x100 WebP page size, got ${JSON.stringify(origMeta.sizes)}`);

        await page.locator('#imgPageSize').selectOption('a4');
        await page.locator('#imgOrientation').selectOption('portrait');
        await page.locator('#btnConvertImg2Pdf').click();
        await page.locator('#btnDownloadImgPdf').waitFor({ state: 'visible', timeout: 20000 });
        const portraitDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadImgPdf').click(), tmpDir);
        const portraitMeta = await inspectPdfBuffer(page, portraitDl.bytes);
        assert.ok(Math.abs(portraitMeta.sizes[0].width - 595.28) < 1 && Math.abs(portraitMeta.sizes[0].height - 841.89) < 1, `Expected exact A4 portrait pt, got ${JSON.stringify(portraitMeta.sizes[0])}`);

        await page.locator('#imgPageSize').selectOption('a4');
        await page.locator('#imgOrientation').selectOption('landscape');
        await page.locator('#btnConvertImg2Pdf').click();
        await page.locator('#btnDownloadImgPdf').waitFor({ state: 'visible', timeout: 20000 });
        const imgPdfDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadImgPdf').click(), tmpDir);
        assertAsciiMagic(imgPdfDl.bytes, 0, '%PDF-', 'Images-to-PDF');
        const imgPdfMeta = await inspectPdfBuffer(page, imgPdfDl.bytes);
        assert.equal(imgPdfMeta.pageCount, 2, `Expected 2 pages in Img2PDF, got ${imgPdfMeta.pageCount}`);
        assert.ok(Math.abs(imgPdfMeta.sizes[0].width - 841.89) < 1 && Math.abs(imgPdfMeta.sizes[0].height - 595.28) < 1, `Expected exact A4 landscape pt, got ${JSON.stringify(imgPdfMeta.sizes[0])}`);
        return `dropzones + merged=${mergedMeta.pageCount}p (${mergedDl.size}B) + WebP/JPG/PNG portrait+landscape+original OK`;
      });

      await runCase('04b pdf-tools :: post-build Clear clickable, empty/corrupt guards & #merge-tab return', page, async () => {
        if (!page.url().includes('/tools/pdf-tools') || !(await page.locator('#btnClearImgs').isVisible())) {
          await page.goto('/tools/pdf-tools.html', { waitUntil: 'networkidle' });
          await page.locator('#img2pdf-tab').click();
          await page.locator('#img2pdfInput').setInputFiles([path.join(ASSETS, 'sample.jpg')]);
          await page.locator('#btnConvertImg2Pdf').click();
          await page.locator('#btnDownloadImgPdf').waitFor({ state: 'visible', timeout: 20000 });
        }
        await page.locator('#btnClearImgs').click({ timeout: 5000 });
        assert.equal(await page.locator('#imgFileCount').innerText(), '0');
        assert.ok(await page.locator('#imgListSection').evaluate((el) => el.classList.contains('d-none')));

        const wrongImgDropMsg = await captureNextDialog(page, () =>
          simulateDropzoneFile(page, '#dropzoneImg2Pdf', path.join(ASSETS, 'secret.txt'), 'text/plain')
        );
        assert.match(wrongImgDropMsg, /valid image/i);

        // Corrupt PNG rejected on Img2PDF build -> clear afterwards
        const badImg2Pdf = buildSampleTextFile(tmpFixtureDir, 'corrupt_img2pdf.png', 'NOT_A_PNG');
        await page.locator('#img2pdfInput').setInputFiles(badImg2Pdf);
        await page.waitForFunction(() => document.getElementById('imgFileCount')?.textContent?.trim() === '1');
        const corruptImgMsg = await captureNextDialog(page, () => page.locator('#btnConvertImg2Pdf').click(), 5000);
        assert.match(corruptImgMsg, /Failed to convert images to PDF/i);
        await page.locator('#btnClearImgs').click();

        await page.locator('#merge-tab').click();
        await page.locator('#mergeFileInput').setInputFiles([path.join(ASSETS, 'sample.pdf')]);
        await page.waitForFunction(() => document.getElementById('mergeFileCount')?.textContent?.trim() === '1');
        const singlePdfMergeMsg = await captureNextDialog(page, () => page.locator('#btnMergePdf').click(), 5000);
        assert.match(singlePdfMergeMsg, /at least 2 PDF/i);
        await page.locator('#btnClearMerge').click();

        const wrongPdfDropMsg = await captureNextDialog(page, () =>
          simulateDropzoneFile(page, '#dropzoneMergePdf', path.join(ASSETS, 'secret.txt'), 'text/plain')
        );
        assert.match(wrongPdfDropMsg, /valid PDF/i);

        const badPdfA = buildSampleTextFile(tmpFixtureDir, 'corrupt_a.pdf', '%PDF-BROKEN-GARBAGE');
        const badPdfB = buildSampleTextFile(tmpFixtureDir, 'corrupt_b.pdf', 'ALSO-BROKEN');
        await page.locator('#mergeFileInput').setInputFiles([badPdfA, badPdfB]);
        await page.waitForFunction(() => document.getElementById('mergeFileCount')?.textContent?.trim() === '2');
        const badMergeMsg = await captureNextDialog(page, () => page.locator('#btnMergePdf').click(), 5000);
        assert.match(badMergeMsg, /Failed to merge/i, `Expected corrupt PDF merge alert, got: ${badMergeMsg}`);
        await page.locator('#btnClearMerge').click();
        return 'Clear button unobstructed, #merge-tab return & corrupt guards OK';
      }, { allowConsoleErrors: true });
    }

    if (shouldRun('05 dev-tools')) {
      await runCase('05 dev-tools :: JSON, Base64/URL/error, active/expired/no-exp/invalid JWT & real clipboard reads', page, async () => {
        await page.goto('/tools/dev-tools.html', { waitUntil: 'networkidle' });
        await page.locator('#btnSampleJson').click();
        await page.locator('#btnMinifyJson').click();
        assert.ok(!(await page.locator('#jsonInput').inputValue()).includes('\n'));

        await page.locator('#btnBeautify2').click();
        const prettyJson = await page.locator('#jsonInput').inputValue();
        assert.ok(prettyJson.includes('\n'));

        await page.locator('#jsonInput').fill('{bad json');
        await page.locator('#btnBeautify2').click();
        assert.match(await page.locator('#jsonStatusAlert').innerText(), /JSON Syntax Error/i);
        await page.locator('#jsonInput').fill('{"edited": true}');
        assert.match(await page.locator('#jsonStatusAlert').innerText(), /Ready to process JSON/i);
        await page.locator('#btnSampleJson').click();
        await page.locator('#btnBeautify2').click();

        const copyAlert = await captureNextDialog(page, () => page.locator('#btnCopyJson').click(), 5000);
        assert.match(copyAlert, /copied/i);
        assert.equal(await readClipboardText(page), prettyJson);

        const jsonDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadJson').click(), tmpDir);
        assert.doesNotThrow(() => JSON.parse(jsonDl.bytes.toString('utf8')));

        await page.locator('#jsonInput').fill('{"broken":');
        await page.locator('#btnMinifyJson').click();
        assert.ok((await page.locator('#jsonStatusAlert').innerText()).includes('JSON Syntax Error'));
        await page.locator('#btnClearJson').click();
        assert.equal(await page.locator('#jsonInput').inputValue(), '');

        await page.locator('#base64-tab').click();
        await page.locator('#b64Input').fill('Hello DevTools 2026!');
        await page.locator('#btnB64Encode').click();
        const b64Out = await page.locator('#b64Output').inputValue();
        assert.equal(b64Out, 'SGVsbG8gRGV2VG9vbHMgMjAyNiE=');

        await page.locator('#b64Input').fill(b64Out);
        await page.locator('#btnB64Decode').click();
        assert.equal(await page.locator('#b64Output').inputValue(), 'Hello DevTools 2026!');

        const b64ClipAlert = await captureNextDialog(page, () => page.locator('#btnCopyB64').click(), 5000);
        assert.match(b64ClipAlert, /copied/i);
        assert.equal(await readClipboardText(page), 'Hello DevTools 2026!');

        const utf8Sample = 'Halo 🌍 café';
        await page.locator('#b64Input').fill(utf8Sample);
        await page.locator('#btnB64Encode').click();
        const b64Utf8 = await page.locator('#b64Output').inputValue();
        await page.locator('#b64Input').fill(b64Utf8);
        await page.locator('#btnB64Decode').click();
        assert.equal(await page.locator('#b64Output').inputValue(), utf8Sample);

        await page.locator('#b64Input').fill('%%%not-valid-base64%%%');
        const b64Err = await captureNextDialog(page, () => page.locator('#btnB64Decode').click(), 5000);
        assert.match(b64Err, /Base64 Decode failed/i);

        await page.locator('#b64Input').fill('a=1&b=hello world');
        await page.locator('#btnUrlEncode').click();
        const urlEnc = await page.locator('#b64Output').inputValue();
        await page.locator('#b64Input').fill(urlEnc);
        await page.locator('#btnUrlDecode').click();
        assert.equal(await page.locator('#b64Output').inputValue(), 'a=1&b=hello world');

        await page.locator('#b64Input').fill('%E0%A4%A');
        const urlErr = await captureNextDialog(page, () => page.locator('#btnUrlDecode').click(), 5000);
        assert.match(urlErr, /URL Decode failed/i);

        await page.locator('#file2B64Input').setInputFiles(path.join(ASSETS, 'secret.txt'));
        await page.waitForFunction(() => (document.getElementById('fileB64Output')?.value || '').startsWith('data:'));
        const fileDataUrl = await page.locator('#fileB64Output').inputValue();
        const decodedFileBytes = Buffer.from(fileDataUrl.split(',')[1], 'base64');
        assert.ok(decodedFileBytes.equals(fs.readFileSync(path.join(ASSETS, 'secret.txt'))), 'Data URL base64 decode mismatch');
        await captureNextDialog(page, () => page.locator('#btnCopyFileB64').click(), 5000);
        assert.equal(await readClipboardText(page), fileDataUrl);

        // JWT active, expired, no-exp, malformed-JSON, clipboard & invalid format checks
        await page.locator('#jwt-tab').click();
        const activeJwt =
          'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
          'eyJzdWIiOiI0MiIsIm5hbWUiOiJXaWRpIiwiZXhwIjoyMDAwMDAwMDAwfQ.' +
          'dummysig';
        await page.locator('#jwtInput').fill(activeJwt);
        await page.locator('#jwtInput').dispatchEvent('input');
        assert.ok((await page.locator('#jwtHeaderOutput').inputValue()).includes('HS256'));
        const decodedClaims = JSON.parse(await page.locator('#jwtPayloadOutput').inputValue());
        assert.equal(decodedClaims.sub, '42');
        assert.equal(decodedClaims.name, 'Widi');
        assert.ok((await page.locator('#jwtExpAlert').innerText()).includes('Token Valid'));
        await page.locator('#btnCopyJwtPayload').click();
        await page.waitForTimeout(120);
        assert.equal(await readClipboardText(page), await page.locator('#jwtPayloadOutput').inputValue());

        const expiredJwt =
          'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
          'eyJzdWIiOiI0MiIsImV4cCI6MTAwMDAwMDAwMH0.' +
          'dummysig';
        await page.locator('#jwtInput').fill(expiredJwt);
        await page.locator('#jwtInput').dispatchEvent('input');
        assert.ok((await page.locator('#jwtExpAlert').innerText()).includes('Token Expired'));

        const noExpJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI0MiJ9.sig';
        await page.locator('#jwtInput').fill(noExpJwt);
        await page.locator('#jwtInput').dispatchEvent('input');
        assert.ok((await page.locator('#jwtExpAlert').innerText()).includes('no `exp`'));

        await page.locator('#jwtInput').fill('bm90LWpzb24.bm90LWpzb24.sig');
        await page.locator('#jwtInput').dispatchEvent('input');
        assert.match(await page.locator('#jwtExpAlert').innerText(), /Failed to decode JWT/i);
        assert.equal(await page.locator('#jwtHeaderOutput').inputValue(), '', 'Expected stale JWT header cleared on decode error');
        assert.equal(await page.locator('#jwtPayloadOutput').inputValue(), '', 'Expected stale JWT payload cleared on decode error');

        await page.locator('#jwtInput').fill('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI0MiJ9');
        await page.locator('#jwtInput').dispatchEvent('input');
        assert.match(await page.locator('#jwtExpAlert').innerText(), /Invalid JWT format/i);

        await page.locator('#jwtInput').fill('not_a_valid_jwt_without_dots');
        await page.locator('#jwtInput').dispatchEvent('input');
        assert.match(await page.locator('#jwtExpAlert').innerText(), /Invalid JWT format/i);

        await page.locator('#btnClearJwt').click();
        assert.equal(await page.locator('#jwtHeaderOutput').inputValue(), '');
        assert.equal(await page.locator('#jwtPayloadOutput').inputValue(), '');

        await page.locator('#json-tab').click();
        await page.locator('#jsonInput').waitFor({ state: 'visible', timeout: 4000 });
        return 'JSON + Base64/URL/error + JWT valid/expired/no-exp/invalid + clipboard verified';
      });
    }

    if (shouldRun('06 calculator')) {
      await runCase('06 calculator :: arithmetic, implicit mult, decimals, sci/keyboard/backspace & div0 error', page, async () => {
        await page.goto('/tools/calculator.html', { waitUntil: 'networkidle' });
        const clickBtn = (text) => page.locator(`button.calc-btn:text-is("${text}")`).click();
        const disp = () => page.locator('#expression1').inputValue();

        await clickBtn('7');
        await clickBtn('+');
        await clickBtn('5');
        await clickBtn('=');
        assert.equal(await disp(), '12');

        await clickBtn('×');
        await clickBtn('2');
        await clickBtn('−');
        await clickBtn('4');
        await clickBtn('÷');
        await clickBtn('2');
        await clickBtn('=');
        assert.equal(await disp(), '22');
        assert.ok((await page.locator('#history').inputValue()).length > 0);

        // Decimals & implicit multiplication (2π, (2)3) & multi-char sci Backspace
        await clickBtn('C');
        await page.keyboard.type('1.5+2.25');
        await page.keyboard.press('Enter');
        assert.equal(await disp(), '3.75');

        await clickBtn('C');
        await clickBtn('2');
        await clickBtn('π');
        await clickBtn('=');
        assert.ok(Math.abs(parseFloat(await disp()) - 2 * Math.PI) < 1e-4);

        // Chained post-solve operators, decimals, unary minus exponent, √(9)!, EXP precedence, (2)3, Error->Ans recovery
        await clickBtn('÷');
        await clickBtn('2');
        await clickBtn('=');
        assert.ok(Math.abs(parseFloat(await disp()) - Math.PI) < 1e-4);

        await clickBtn('C');
        await clickBtn('4');
        await clickBtn('=');
        await clickBtn('x²');
        await clickBtn('=');
        assert.equal(await disp(), '16');
        await clickBtn('Ans');
        await clickBtn('+');
        await clickBtn('1');
        await clickBtn('=');
        assert.equal(await disp(), '17');

        await clickBtn('.');
        await clickBtn('5');
        await clickBtn('=');
        assert.equal(await disp(), '0.5');

        await clickBtn('C');
        await clickBtn('−');
        await clickBtn('2');
        await clickBtn('xʸ');
        await clickBtn('2');
        await clickBtn('=');
        assert.equal(await disp(), '-4');

        await clickBtn('C');
        await clickBtn('√');
        await clickBtn('9');
        await clickBtn(')');
        await clickBtn('!');
        await clickBtn('=');
        assert.equal(await disp(), '6');

        await clickBtn('C');
        await clickBtn('6');
        await clickBtn('÷');
        await clickBtn('2');
        await clickBtn('EXP');
        await clickBtn('3');
        await clickBtn('=');
        assert.equal(await disp(), '0.003');

        await clickBtn('C');
        await clickBtn('(');
        await clickBtn('2');
        await clickBtn(')');
        await clickBtn('3');
        await clickBtn('=');
        assert.equal(await disp(), '6');

        // Error state + Ans recovery check (zero NaN stuck in temp)
        await clickBtn('C');
        await clickBtn('sin');
        await clickBtn('9');
        await clickBtn('0');
        await clickBtn(')');
        await clickBtn('='); // Ans = 1
        await clickBtn('C');
        await clickBtn('(');
        await clickBtn('2');
        await clickBtn('+');
        await clickBtn('=');
        assert.equal(await disp(), 'Error');
        await clickBtn('Ans');
        assert.equal(await disp(), '1');
        await clickBtn('C');
        await clickBtn('log');
        await clickBtn('−');
        await clickBtn('1');
        await clickBtn(')');
        await clickBtn('=');
        assert.equal(await disp(), 'Error');
        await clickBtn('C');
        await clickBtn('Ans');
        assert.equal(await disp(), '');

        await clickBtn('C');
        await clickBtn('sin');
        await page.locator('button.calc-btn:has(i.bi-backspace)').click();
        assert.equal(await disp(), '');

        // Keyboard input support
        await clickBtn('C');
        await page.keyboard.type('2+3*4');
        await page.keyboard.press('Enter');
        assert.equal(await disp(), '14');

        // Scientific buttons: √, sin, cos, tan, log, ln, xʸ, EXP, |x|, π, %, !, Ans, x²
        const checks = [
          { seq: ['C', '(', '2', '+', '3', ')', '×', '4', '='], check: (v) => assert.equal(v, '20') },
          { seq: ['C', '√', '9', ')', '='], check: (v) => assert.equal(v, '3') },
          { seq: ['C', 'sin', '3', '0', ')', '='], check: (v) => assert.equal(v, '0.5') },
          { seq: ['C', 'cos', '0', ')', '='], check: (v) => assert.equal(v, '1') },
          { seq: ['C', 'tan', '4', '5', ')', '='], check: (v) => assert.ok(Math.abs(parseFloat(v) - 1) < 1e-6) },
          { seq: ['C', 'log', '1', '0', '0', ')', '='], check: (v) => assert.equal(v, '2') },
          { seq: ['C', 'ln', 'e', ')', '='], check: (v) => assert.ok(Math.abs(parseFloat(v) - 1) < 1e-6) },
          { seq: ['C', '2', 'xʸ', '3', '='], check: (v) => assert.equal(v, '8') },
          { seq: ['C', '2', 'EXP', '3', '='], check: (v) => assert.equal(v, '2000') },
          { seq: ['C', '|x|', '−', '5', ')', '='], check: (v) => assert.equal(v, '5') },
          { seq: ['C', '5', '0', '%', '='], check: (v) => assert.equal(v, '0.5') },
          { seq: ['C', '1', '0', '0', '÷', '5', '0', '%', '='], check: (v) => assert.equal(v, '200') },
          { seq: ['C', '5', '0', '%', 'x²', '='], check: (v) => assert.equal(v, '0.25') },
          { seq: ['C', '2', 'EXP', 'EXP', '3', '='], check: (v) => assert.equal(v, '2000') },
          { seq: ['C', '2', '.', 'π', '='], check: (v) => assert.ok(Math.abs(parseFloat(v) - 2 * Math.PI) < 1e-4) },
          { seq: ['C', 'log', '−', '1', ')', '+', '5', '='], check: (v) => assert.equal(v, 'Error') },
          { seq: ['C', 'π', '='], check: (v) => assert.ok(Math.abs(parseFloat(v) - Math.PI) < 1e-4) },
          { seq: ['C', '5', '!', '='], check: (v) => assert.equal(v, '120') },
          { seq: ['C', 'sin', '1', '8', '0', ')', '='], check: (v) => assert.equal(v, '0') },
          { seq: ['C', 'cos', '9', '0', ')', '='], check: (v) => assert.equal(v, '0') },
          { seq: ['C', 'log', '−', '1', ')', '='], check: (v) => assert.equal(v, 'Error') },
          { seq: ['C', '√', '−', '4', ')', '='], check: (v) => assert.equal(v, 'Error') },
          { seq: ['C', '(', '−', '1', ')', '!', '='], check: (v) => assert.equal(v, 'Error') },
          { seq: ['C', '5', '÷', '0', '='], check: (v) => assert.equal(v, 'Infinity') },
          { seq: ['+', '1', '='], check: (v) => assert.equal(v, '1') },
          { seq: ['C', '(', '2', '+', '='], check: (v) => assert.equal(v, 'Error') },
          { seq: ['+', '5', '='], check: (v) => assert.equal(v, '5') },
          { seq: ['C', '4', 'x²', '='], check: (v) => assert.equal(v, '16') },
        ];
        for (const item of checks) {
          for (const key of item.seq) await clickBtn(key);
          item.check(await disp());
        }
        assert.ok((await page.locator('#history').inputValue()).includes('Infinity'), 'Expected Infinity result logged to history');
        await page.locator('#clearHistoryBtn').click();
        assert.equal(await page.locator('#history').inputValue(), '', 'Expected #clearHistoryBtn to clear calculation history');
        await clickBtn('7');
        await page.locator('button.calc-btn:text-is("C")').focus();
        await page.keyboard.press('Enter');
        assert.equal(await disp(), '', 'Expected focused C button Enter key to clear display instead of solving');
        await clickBtn('4');
        await clickBtn('x²');
        await clickBtn('=');

        await clickBtn('C');
        await clickBtn('Ans');
        assert.equal(await disp(), '16');

        // Keyboard scientific shortcuts (s, c, t, p, ^, %, !, Delete)
        await clickBtn('C');
        await page.keyboard.type('s30)');
        await page.keyboard.press('Enter');
        assert.equal(await disp(), '0.5');

        await clickBtn('C');
        await page.keyboard.type('2^3');
        await page.keyboard.press('Enter');
        assert.equal(await disp(), '8');

        await clickBtn('C');
        await page.keyboard.type('4!');
        await page.keyboard.press('Enter');
        assert.equal(await disp(), '24');

        await clickBtn('C');
        await page.keyboard.type('12');
        await page.keyboard.press('Delete');
        assert.equal(await disp(), '1');

        await clickBtn('C');
        await clickBtn('1');
        await clickBtn('2');
        await page.locator('button.calc-btn:has(i.bi-backspace)').click();
        assert.equal(await disp(), '1');

        // Uppercase 'P' shortcut inserts pi, -Infinity**2 stays -Infinity, and '2 . Ans' multiplies by Ans
        await clickBtn('C');
        await page.keyboard.press('Shift+P');
        await clickBtn('=');
        assert.ok(Math.abs(parseFloat(await disp()) - Math.PI) < 1e-4, 'Expected Shift+P to insert pi');

        await clickBtn('C');
        for (const k of ['−', '(', '5', '÷', '0', ')', 'x²', '=']) await clickBtn(k);
        assert.equal(await disp(), '-Infinity', 'Expected -(5/0)^2 to evaluate via wrapUnaryExponent to -Infinity');

        await clickBtn('C');
        for (const k of ['5', '=']) await clickBtn(k);
        for (const k of ['C', '2', '.', 'Ans', '=']) await clickBtn(k);
        assert.equal(await disp(), '10', 'Expected 2.Ans with Ans=5 -> 10');

        // Reload initial 0 display -> pressing '=' immediately must not block subsequent digit '5' '='
        await page.goto('/tools/calculator.html', { waitUntil: 'networkidle' });
        await clickBtn('=');
        await clickBtn('5');
        await clickBtn('=');
        assert.equal(await disp(), '5', 'Expected pressing = on initial 0 then 5 = -> 5');

        // Pressing Enter while focused on a header link navigates normally instead of solving calculator
        await page.locator('a[href="../index.html"]').first().focus();
        await Promise.all([
          page.waitForSelector('#tool-grid', { timeout: 10000 }),
          page.keyboard.press('Enter'),
        ]);
        await page.waitForLoadState('networkidle');
        return 'decimals + implicit 2pi/2.Ans + -Infinity^2 + Enter-on-link & Ans verified';
      });
    }

    if (shouldRun('07 image-converter')) {
      await runCase('07a image-converter :: drag-drop PNG -> WebP, corrupt image guard & JPG -> PNG', page, async () => {
        await page.goto('/tools/image-converter.html', { waitUntil: 'networkidle' });
        await simulateDropzoneFile(page, '#dropzone', path.join(ASSETS, 'sample.png'), 'image/png');
        await page.locator('#convert-btn').waitFor({ state: 'visible', timeout: 5000 });

        await page.locator('#formatPills button[data-format="webp"]').click();
        assert.equal(await page.locator('#selectedFormatLabel').innerText(), 'WEBP');
        const webpDl = await captureDownloadBytes(page, () => page.locator('#convert-btn').click(), tmpDir);
        assertAsciiMagic(webpDl.bytes, 0, 'RIFF', 'WebP RIFF');
        assertAsciiMagic(webpDl.bytes, 8, 'WEBP', 'WebP WEBP');

        // Corrupt image file decode error guard on selection before fresh JPG -> PNG
        await page.goto('/tools/image-converter.html', { waitUntil: 'networkidle' });
        const badPng = buildSampleTextFile(tmpFixtureDir, 'corrupt_conv.png', 'NOT_A_PNG');
        const convErrMsg = await captureNextDialog(page, () => page.locator('#image-upload').setInputFiles(badPng), 400);
        assert.match(convErrMsg, /Unable to decode/i, `Expected corrupt decode alert, got: ${convErrMsg}`);
        assert.equal(await page.locator('#convert-btn').isVisible(), false, 'Corrupt image should keep #convert-btn hidden');

        await page.locator('#image-upload').setInputFiles(path.join(ASSETS, 'sample.jpg'));
        await page.locator('#convert-btn').waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await page.locator('#selectedFormatLabel').innerText(), 'JPG');
        await page.locator('#formatPills button[data-format="png"]').click();
        assert.equal(await page.locator('#selectedFormatLabel').innerText(), 'PNG');
        const pngDl = await captureDownloadBytes(page, () => page.locator('#convert-btn').click(), tmpDir);
        assert.equal(pngDl.bytes[0], 0x89);
        assertAsciiMagic(pngDl.bytes, 1, 'PNG', 'Converted PNG');

        // Verify transparent PNG -> PNG & WebP preserve alpha transparency while -> JPEG flattens to white (#ffffff)
        const clearPng = await buildTransparentPngFile(page, tmpFixtureDir, 'clear_to_jpg.png');
        await page.locator('#image-upload').setInputFiles(clearPng);
        await page.locator('#convert-btn').waitFor({ state: 'visible', timeout: 5000 });
        await page.locator('#formatPills button[data-format="png"]').click();
        const alphaKeepPng = await captureDownloadBytes(page, () => page.locator('#convert-btn').click(), tmpDir);
        const alphaStats = await inspectImageBuffer(page, alphaKeepPng.bytes, 'image/png');
        assert.ok(alphaStats.transparentCount > 0, `Expected PNG->PNG to preserve alpha, got ${JSON.stringify(alphaStats)}`);
        await page.locator('#formatPills button[data-format="webp"]').click();
        const alphaKeepWebp = await captureDownloadBytes(page, () => page.locator('#convert-btn').click(), tmpDir);
        const webpAlphaStats = await inspectImageBuffer(page, alphaKeepWebp.bytes, 'image/webp');
        assert.ok(webpAlphaStats.transparentCount > 0, `Expected PNG->WebP to preserve alpha, got ${JSON.stringify(webpAlphaStats)}`);
        await page.locator('#formatPills button[data-format="jpeg"]').click();
        assert.equal(await page.locator('#selectedFormatLabel').innerText(), 'JPG');
        const whiteFlatDl = await captureDownloadBytes(page, () => page.locator('#convert-btn').click(), tmpDir);
        const flatStats = await inspectImageBuffer(page, whiteFlatDl.bytes, 'image/jpeg');
        assert.ok(
          flatStats.cornerRgb[0] >= 245 && flatStats.cornerRgb[1] >= 245 && flatStats.cornerRgb[2] >= 245,
          `Expected transparent->JPEG white flatten, got corner ${JSON.stringify(flatStats.cornerRgb)}`
        );

        const webpInPath = await buildSampleWebpFile(page, tmpFixtureDir, 'conv_webp_in.webp');
        await page.locator('#image-upload').setInputFiles(webpInPath);
        await page.locator('#convert-btn').waitFor({ state: 'visible', timeout: 5000 });
        await page.locator('#formatPills button[data-format="png"]').click();
        const webpToPngDl = await captureDownloadBytes(page, () => page.locator('#convert-btn').click(), tmpDir);
        assert.equal(webpToPngDl.bytes[0], 0x89);
        assertAsciiMagic(webpToPngDl.bytes, 1, 'PNG', 'WebP->PNG');

        await page.locator('#image-upload').setInputFiles(path.join(ASSETS, 'sample.jpg'));
        await page.locator('#convert-btn').waitFor({ state: 'visible', timeout: 5000 });
        return `drop->webp=${webpDl.size}B, webp->png=${webpToPngDl.size}B, corrupt rejected, alpha->jpg white OK`;
      });

      await runCase('07b image-converter :: switch format without reload + resetConverter back to dropzone', page, async () => {
        if (!page.url().includes('/tools/image-converter') || !(await page.locator('#formatPills button[data-format="jpeg"]').isVisible())) {
          await page.goto('/tools/image-converter.html', { waitUntil: 'networkidle' });
          await page.locator('#image-upload').setInputFiles(path.join(ASSETS, 'sample.jpg'));
          await page.locator('#convert-btn').waitFor({ state: 'visible', timeout: 5000 });
        }
        await page.locator('#formatPills button[data-format="jpeg"]').click();
        await page.locator('#convert-btn').waitFor({ state: 'visible', timeout: 4000 });
        const jpgDl = await captureDownloadBytes(page, () => page.locator('#convert-btn').click(), tmpDir);
        assert.ok(jpgDl.bytes[0] === 0xff && jpgDl.bytes[1] === 0xd8 && jpgDl.bytes[2] === 0xff, 'Expected JPEG magic');
        await page.locator('button[onclick="resetConverter()"]').click();
        await page.locator('#dropzone').waitFor({ state: 'visible', timeout: 4000 });
        assert.ok(await page.locator('#converterArea').evaluate((el) => el.classList.contains('d-none')));
        return `jpg=${jpgDl.size}B + reset OK`;
      });
    }

    if (shouldRun('08 text-editor')) {
      await runCase('08 text-editor :: stats, B/I/U/font DOM formatting, repeat import/export TXT & confirm clear', page, async () => {
        await page.goto('/tools/text-editor.html', { waitUntil: 'networkidle' });
        const area = page.locator('#editor-area');
        await area.click();
        const longText = `${Array(220).fill('word').join(' ')}\nSecond line`;
        await area.fill(longText);
        assert.equal((await page.locator('#word-count').innerText()).trim(), 'Words: 222');
        assert.equal((await page.locator('#char-count').innerText()).trim(), `Characters: ${longText.length}`);
        assert.ok((await page.locator('#line-numbers').innerText()).includes('2'));
        assert.match(await page.locator('#reading-time').innerText(), /2 min/);
        assert.equal(await area.evaluate((el) => getComputedStyle(el).whiteSpace), 'pre-wrap');

        // Paste HTML XSS payload -> plain text sanitization ensures no <img>/<script> injected into DOM
        await area.evaluate((el) => {
          const dt = new DataTransfer();
          dt.setData('text/html', '<script>window.__xss=1</script><b>InjectedHtml</b><img src=x onerror=alert(1)>');
          dt.setData('text/plain', '\nPastedSafe');
          el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        });
        assert.equal(await area.locator('script, img').count(), 0, 'Expected plain-text paste sanitization');
        await area.fill(longText);

        await area.click();
        await page.keyboard.press('Control+a');
        await page.locator('#bold-btn').click();
        assert.equal(await page.locator('#bold-btn').getAttribute('aria-pressed'), 'true');
        await page.locator('#italic-btn').click();
        assert.equal(await page.locator('#italic-btn').getAttribute('aria-pressed'), 'true');
        await page.locator('#underline-btn').click();
        assert.equal(await page.locator('#underline-btn').getAttribute('aria-pressed'), 'true');
        await page.locator('#font-family').selectOption('Georgia');
        await page.locator('#font-size').selectOption('5');
        const formattedHtml = await area.innerHTML();
        assert.ok(/<(?:b|strong)\b/i.test(formattedHtml), `Expected bold tag in editor HTML, got: ${formattedHtml.slice(0, 180)}`);
        assert.ok(/<(?:i|em)\b/i.test(formattedHtml), `Expected italic tag in editor HTML`);
        assert.ok(/<u\b/i.test(formattedHtml), `Expected underline tag in editor HTML`);
        assert.ok(/Georgia/i.test(formattedHtml), `Expected font Georgia in editor HTML`);
        assert.ok(/size="5"/i.test(formattedHtml), `Expected font size 5 in editor HTML`);
        // Toggle Bold back off via Ctrl+B shortcut
        await page.keyboard.press('Control+b');
        assert.equal(await page.locator('#bold-btn').getAttribute('aria-pressed'), 'false');

        const mdPath = buildSampleTextFile(tmpFixtureDir, 'draft_qa.md', '# Heading MD\r\nSecond line MD');
        await uploadViaFileChooser(page, () => page.locator('#import-btn').click(), mdPath);
        await page.waitForFunction(() => (document.getElementById('editor-area')?.textContent || '').includes('Heading MD'));
        const dlNormalized = await captureDownloadBytes(page, () => page.locator('#save-btn').click(), tmpDir);
        assert.equal(dlNormalized.bytes.toString('utf8'), '# Heading MD\nSecond line MD');

        const secretPath = path.join(ASSETS, 'secret.txt');
        await uploadViaFileChooser(page, () => page.locator('#import-btn').click(), secretPath);
        const expectedSecret = fs.readFileSync(secretPath, 'utf8');
        await page.waitForFunction(
          (exp) => (document.getElementById('editor-area')?.textContent || '').trim() === exp.trim(),
          expectedSecret,
          { timeout: 10000 }
        );

        const dl = await captureDownloadBytes(page, () => page.locator('#save-btn').click(), tmpDir);
        assert.equal(dl.bytes.toString('utf8').trim(), expectedSecret.trim());

        const dismissPromise = new Promise((resolve) => {
          page.once('dialog', async (d) => {
            await d.dismiss();
            resolve(d.message());
          });
        });
        await page.locator('button[onclick="clearEditor()"]').click();
        await dismissPromise;
        assert.equal((await area.textContent()).trim(), expectedSecret.trim());

        await captureNextDialog(page, () => page.locator('button[onclick="clearEditor()"]').click(), 5000);
        assert.equal((await area.textContent()).trim(), '');
        assert.equal((await page.locator('#word-count').innerText()).trim(), 'Words: 0');
        assert.equal((await page.locator('#char-count').innerText()).trim(), 'Characters: 0');
        assert.equal((await page.locator('#line-numbers').innerText()).trim(), '1');

        // Re-import the exact same filename -> confirms file input value reset works
        await uploadViaFileChooser(page, () => page.locator('#import-btn').click(), secretPath);
        await page.waitForFunction(
          (exp) => (document.getElementById('editor-area')?.textContent || '').trim() === exp.trim(),
          expectedSecret,
          { timeout: 10000 }
        );
        return `222w ~2m + B/I/U/Georgia DOM + repeat import & ${dl.size}B TXT OK`;
      });
    }

    if (shouldRun('09 tire-comp')) {
      await runCase('09 tire-comp :: exact metric delta, circumference, >3% warning, negative guard & reset values', page, async () => {
        await page.goto('/tools/tire-comp.html', { waitUntil: 'networkidle' });
        await page.locator('#width1').fill('205');
        await page.locator('#aspectRatio1').fill('55');
        await page.locator('#diameter1').fill('16');
        await page.locator('#width2').fill('225');
        await page.locator('#aspectRatio2').fill('45');
        await page.locator('#diameter2').fill('17');
        await page.locator('#calculateBtn').click();

        const d1 = await page.locator('#diameter1Result').innerText();
        const d2 = await page.locator('#diameter2Result').innerText();
        const circ = await page.locator('#circumferenceDiffResult').innerText();
        const diffOk = await page.locator('#diameterDiffResult').innerText();
        assert.ok(d1.includes('24.88') && d2.includes('24.97'), `Unexpected diameters: ${d1} vs ${d2}`);
        assert.match(await page.locator('#sidewall1Result').innerText(), /112\.8 mm/);
        assert.match(await page.locator('#sidewall2Result').innerText(), /101\.3 mm/);
        assert.equal(circ.trim(), 'Tire 1: 1985 mm | Tire 2: 1993 mm');
        assert.equal(diffOk.trim(), '+0.09" (+0.38%)');
        assert.match(await page.locator('#fitmentNotice').innerText(), /Safe \(Within ±3% tolerance\)/i);
        assert.match(await page.locator('#speedoResult').innerText(), /100\.4 km\/h/);

        // Test smaller Tire 2 -> negative diameter diff & slower speedo
        await page.locator('#width2').fill('195');
        await page.locator('#aspectRatio2').fill('50');
        await page.locator('#diameter2').fill('15');
        await page.locator('#calculateBtn').click();
        assert.match(await page.locator('#diameterDiffResult').innerText(), /^-/);

        await page.locator('#width2').fill('285');
        await page.locator('#aspectRatio2').fill('50');
        await page.locator('#diameter2').fill('20');
        await page.locator('#calculateBtn').click();
        assert.match(await page.locator('#fitmentNotice').innerText(), /Warning:\s*Difference > 3%/i);

        await page.locator('#width1').fill('-10');
        await page.locator('#calculateBtn').click();
        await page.locator('#messageBox').waitFor({ state: 'visible', timeout: 5000 });
        assert.equal((await page.locator('#rimVisual1').innerText()).trim(), 'R--');
        assert.equal(await page.locator('#tireVisual1').evaluate((el) => el.style.width), '100px');

        await page.locator('button[onclick="resetTires()"]').click();
        assert.equal(await page.locator('#width1').inputValue(), '205');
        assert.equal(await page.locator('#diameter2').inputValue(), '17');
        return `exact ${diffOk}, circ="${circ}" + >3% warning + reset=205/17 OK`;
      });
    }

    if (shouldRun('10 text-diff')) {
      await runCase('10 text-diff :: sample, identical 100%, inline/split DOM, ignore case/spaces, clipboard, swap & clear', page, async () => {
        await page.goto('/tools/text-diff.html', { waitUntil: 'networkidle' });
        await page.locator('#btnLoadSample').click();
        await page.locator('#btnRunDiff').click();
        assert.ok((await page.locator('#diffOutput .diff-row').count()) > 0);
        assert.ok((await page.locator('#badgeAdded').innerText()).startsWith('+'));
        assert.ok((await page.locator('#badgeRemoved').innerText()).startsWith('-'));

        await page.locator('#btnModeSplit').click();
        assert.ok((await page.locator('#diffOutput .diff-side-col').count()) > 0, 'Expected .diff-side-col in split mode');
        await page.locator('#btnModeInline').click();
        assert.equal(await page.locator('#diffOutput .diff-side-col').count(), 0, 'Expected no split cols in inline mode');

        // Identical text case
        await page.locator('#textOriginal').fill('Same line\nSecond');
        await page.locator('#textModified').fill('Same line\nSecond');
        await page.locator('#btnRunDiff').click();
        assert.ok((await page.locator('#badgeSimilarity').innerText()).includes('100'));

        // Case & whitespace tolerance independently
        await page.locator('#textOriginal').fill('Alpha\nBeta');
        await page.locator('#textModified').fill('');
        await page.locator('#btnRunDiff').click();
        assert.equal((await page.locator('#badgeRemoved').innerText()).trim(), '-2');
        assert.equal((await page.locator('#badgeAdded').innerText()).trim(), '+0');
        assert.equal((await page.locator('#badgeUnchanged').innerText()).trim(), '0');

        await page.locator('#textOriginal').fill('Hello World');
        await page.locator('#textModified').fill('hello world');
        await page.locator('#chkIgnoreCase').check();
        await page.locator('#btnRunDiff').click();
        assert.ok((await page.locator('#badgeSimilarity').innerText()).includes('100'));
        await page.locator('#chkIgnoreCase').uncheck();

        await page.locator('#textOriginal').fill('Hello   World');
        await page.locator('#textModified').fill('Hello World');
        await page.locator('#chkIgnoreWhitespace').check();
        await page.locator('#btnRunDiff').click();
        assert.ok((await page.locator('#badgeSimilarity').innerText()).includes('100'));
        await page.locator('#chkIgnoreWhitespace').uncheck();

        await page.locator('#textOriginal').fill('Hello   World');
        await page.locator('#textModified').fill('hello world');
        await page.locator('#btnRunDiff').click();
        const simRaw = await page.locator('#badgeSimilarity').innerText();
        assert.equal(simRaw.trim(), '0% Match', `Expected case+space diff raw similarity 0% Match, got: ${simRaw}`);

        await page.locator('#chkIgnoreCase').check();
        await page.locator('#chkIgnoreWhitespace').check();
        await page.locator('#btnRunDiff').click();
        const simNorm = await page.locator('#badgeSimilarity').innerText();
        assert.ok(simNorm.includes('100'));

        await page.locator('#textOriginal').fill('Line A\nKeep');
        await page.locator('#textModified').fill('Line B\nKeep');
        await page.locator('#btnRunDiff').click();
        await page.locator('#btnCopyDiff').click();
        const diffClip = await waitForClipboardMatch(page, (t) => t.includes('- Line A'), 4000);
        assert.ok(diffClip.includes('- Line A') && diffClip.includes('+ Line B') && diffClip.includes('  Keep'), `Unexpected diff clipboard: ${diffClip}`);

        // Editing text after diff must invalidate stale lastDiffResult so Copy refuses stale diff
        await page.locator('#textOriginal').fill('Edited After Diff');
        const staleDiffAlert = await captureNextDialog(page, () => page.locator('#btnCopyDiff').click(), 5000);
        assert.match(staleDiffAlert, /run a diff comparison first/i);
        await page.locator('#textOriginal').fill('Line A\nKeep');
        await page.locator('#btnRunDiff').click();

        await page.locator('#btnSwap').click();
        assert.equal(await page.locator('#textOriginal').inputValue(), 'Line B\nKeep');
        await page.locator('#btnClearAll').click();
        assert.equal(await page.locator('#textOriginal').inputValue(), '');
        assert.equal(await page.locator('#textModified').inputValue(), '');
        assert.match(await page.locator('#diffOutput').innerText(), /Compare Now/i);
        const emptyCopyAlert = await captureNextDialog(page, () => page.locator('#btnCopyDiff').click(), 5000);
        assert.match(emptyCopyAlert, /run a diff comparison first/i);
        return `split/inline DOM + clipboard + clear + raw=${simRaw} -> ${simNorm}`;
      });
    }

    if (shouldRun('11 password-generator')) {
      await runCase('11 password-generator :: strict charset filters, passphrase capitalization, bulk & clipboard verification', page, async () => {
        await page.goto('/tools/password-generator.html', { waitUntil: 'networkidle' });
        await page.locator('#tabBulk').click();
        assert.equal(await page.locator('#btnCopyBulk').isDisabled(), true, 'Expected #btnCopyBulk disabled before any bulk generation');
        await page.locator('#tabRandom').click();

        const p1 = (await page.locator('#passOutput').innerText()).trim();
        await page.locator('#lengthRange').fill('24');
        await page.locator('#lengthRange').dispatchEvent('input');
        assert.equal((await page.locator('#passOutput').innerText()).trim().length, 24);
        assert.ok((await page.locator('#strengthFill').evaluate((el) => el.style.width)).endsWith('%'));
        const barBox = await page.locator('.strength-meter-bar').boundingBox();
        const fillBox = await page.locator('#strengthFill').boundingBox();
        assert.ok(barBox && barBox.height >= 6, `Expected rendered .strength-meter-bar height >= 6px, got ${JSON.stringify(barBox)}`);
        assert.ok(fillBox && fillBox.height >= 6, `Expected rendered #strengthFill height >= 6px, got ${JSON.stringify(fillBox)}`);

        await page.locator('#chkNoAmbiguous').check();
        await page.locator('#chkSymbols').uncheck();
        await page.locator('#btnRegenerate').click();
        const p3 = (await page.locator('#passOutput').innerText()).trim();
        assert.notEqual(p3, p1);
        assert.equal(p3.length, 24);
        assert.ok(/^[A-Za-z0-9]+$/.test(p3), `Expected alphanumeric only when symbols unchecked: ${p3}`);
        assert.ok(!/[iIl1Lo0O]/.test(p3), `Expected no ambiguous chars (iIl1Lo0O) in ${p3}`);
        assert.ok((await page.locator('#entropyLabel').innerText()).includes('bit'));

        await page.locator('#btnCopyPass').click();
        await page.waitForFunction(() => Boolean(document.querySelector('#btnCopyPass i.bi-check2')), null, { timeout: 4000 });
        assert.equal(await readClipboardText(page), p3);

        // Uncheck all charset toggles -> verify copy/bulk blocked on error message, then digits-only check
        for (const id of ['#chkUpper', '#chkLower', '#chkDigits']) {
          await page.locator(id).uncheck();
        }
        assert.equal((await page.locator('#passOutput').innerText()).trim(), 'Select at least one character type!');
        assert.equal(await page.locator('#btnCopyPass').isDisabled(), true, 'Expected #btnCopyPass disabled when 0 charsets checked');
        await page.locator('#tabBulk').click();
        assert.equal(await page.locator('#btnGenerateBulk').isDisabled(), true, 'Expected #btnGenerateBulk disabled when 0 charsets checked');
        assert.equal(await page.locator('#btnCopyBulk').isDisabled(), true, 'Expected #btnCopyBulk disabled when 0 charsets checked');
        await page.locator('#tabRandom').click();
        await page.locator('#chkDigits').check();
        await page.locator('#btnRegenerate').click();
        assert.equal(await page.locator('#btnCopyPass').isDisabled(), false);
        assert.match((await page.locator('#passOutput').innerText()).trim(), /^\d{24}$/);

        await page.locator('#tabPassphrase').click();
        await page.locator('#wordsRange').fill('5');
        await page.locator('#wordsRange').dispatchEvent('input');
        await page.locator('#selSeparator').selectOption('_');
        await page.locator('#chkCapitalize').uncheck();
        const phraseLower = (await page.locator('#passOutput').innerText()).trim();
        assert.equal(phraseLower.split('_').length, 5);
        assert.equal(phraseLower, phraseLower.toLowerCase());

        await page.locator('#chkCapitalize').check();
        await page.locator('#selSeparator').selectOption('num');
        const phraseNum = (await page.locator('#passOutput').innerText()).trim();
        assert.match(phraseNum, /^[A-Za-z]+(?:\d[A-Za-z]+){4}$/);

        await page.locator('#selSeparator').selectOption('-');
        const phraseCap = (await page.locator('#passOutput').innerText()).trim();
        const capParts = phraseCap.split('-');
        assert.equal(capParts.length, 5);
        assert.ok(capParts.every((w) => /^[A-Z]/.test(w)), `Expected capitalized words, got: ${phraseCap}`);

        await page.locator('#tabBulk').click();
        await page.locator('#selBulkCount').selectOption('10');
        await page.locator('#btnGenerateBulk').click();
        assert.equal(await page.locator('#bulkList .bulk-row').count(), 10);
        const bulkRowBox = await page.locator('#bulkList .bulk-row').first().boundingBox();
        assert.ok(bulkRowBox && bulkRowBox.height >= 24, `Expected styled .bulk-row height >= 24px, got ${JSON.stringify(bulkRowBox)}`);
        const firstBulk = (await page.locator('#bulkList .bulk-row span').first().innerText()).trim();
        assert.equal(firstBulk.split('-').length, 5, `Expected passphrase mode in Bulk tab, got: ${firstBulk}`);
        await page.locator('#bulkList .bulk-row button').first().click();
        assert.equal(await waitForClipboardMatch(page, (t) => t === firstBulk, 4000), firstBulk);

        await page.locator('#btnCopyBulk').click();
        await page.waitForFunction(() => Boolean(document.querySelector('#btnCopyBulk i.bi-check2')), null, { timeout: 4000 });
        assert.equal((await readClipboardText(page)).trim().split('\n').length, 10);

        await page.locator('#tabRandom').click();
        await page.locator('#btnRegenerate').waitFor({ state: 'visible', timeout: 4000 });
        return `no-symbol/ambiguous + strengthBar + CapPhrase + 10x bulk & clipboard verified`;
      });
    }

    if (shouldRun('12 pdf-splitter')) {
      await runCase('12 pdf-splitter :: dropzone, corrupt PDF guard, thumbnails, 1-page split verify & reset', page, async () => {
        await page.goto('/tools/pdf-splitter.html', { waitUntil: 'networkidle' });
        const badPdf = buildSampleTextFile(tmpFixtureDir, 'corrupt_split.pdf', '%PDF-NOT-REAL');
        const splitErr = await captureNextDialog(page, () => page.locator('#pdfInput').setInputFiles(badPdf), 8000);
        assert.match(splitErr, /Error parsing PDF|not a valid PDF/i, `Expected corrupt PDF error, got: ${splitErr}`);

        const pdfToTest = sharedMultiPagePdfPath && fs.existsSync(sharedMultiPagePdfPath)
          ? sharedMultiPagePdfPath
          : buildTwoPagePdf(tmpFixtureDir, 'e2e_twopage.pdf');
        const badDropSplitMsg = await captureNextDialog(
          page,
          () => simulateDropzoneFile(page, '#dropzone', path.join(ASSETS, 'secret.txt'), 'text/plain'),
          5000
        );
        assert.match(badDropSplitMsg, /valid PDF/i);

        // Empty-MIME non-PDF file rejected synchronously before calling pdfjsLib
        const noMimeTxt = buildSampleTextFile(tmpFixtureDir, 'plain_notes.txt', 'hello world');
        const emptyMimeErr = await captureNextDialog(
          page,
          () => simulateDropzoneFile(page, '#dropzone', noMimeTxt, ''),
          5000
        );
        assert.match(emptyMimeErr, /valid PDF|not a valid PDF/i);

        await simulateDropzoneFile(page, '#dropzone', pdfToTest, 'application/pdf');
        await page.locator('#pageGrid .page-thumb-card').first().waitFor({ state: 'visible', timeout: 15000 });
        await page.waitForFunction(() => {
          const canvases = Array.from(document.querySelectorAll('#pageGrid .page-thumb-canvas'));
          if (canvases.length < 2) return false;
          return canvases.every((c) => {
            if (c.width === 0 || c.height === 0) return false;
            const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
            for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0) return true;
            return false;
          });
        }, null, { timeout: 10000 });
        const total = await page.locator('#pageGrid .page-thumb-card').count();

        // Top #btnChangeFile resets cleanly, then re-load
        await page.locator('#btnChangeFile').click();
        await page.locator('#dropzone').waitFor({ state: 'visible', timeout: 5000 });
        await page.locator('#pdfInput').setInputFiles(pdfToTest);
        await page.locator('#pageGrid .page-thumb-card').first().waitFor({ state: 'visible', timeout: 15000 });

        await page.locator('#btnSelectAll').click();
        assert.ok((await page.locator('#selectedCount').innerText()).startsWith(`${total} `));
        await page.locator('#btnSelectOdd').click();
        assert.ok((await page.locator('#selectedCount').innerText()).startsWith(`${Math.ceil(total / 2)} `));
        await page.locator('#btnSelectEven').click();
        assert.ok((await page.locator('#selectedCount').innerText()).startsWith(`${Math.floor(total / 2)} `));
        await page.locator('#btnSelectNone').click();
        assert.ok((await page.locator('#selectedCount').innerText()).startsWith('0 '));

        // Direct .thumb-check click and keyboard Space toggle + card click sync
        const firstChk = page.locator('#pageGrid .page-thumb-card .thumb-check').first();
        await firstChk.click();
        assert.ok((await page.locator('#selectedCount').innerText()).startsWith('1 '));
        await firstChk.press('Space');
        assert.ok((await page.locator('#selectedCount').innerText()).startsWith('0 '));

        await page.locator('#pageGrid .page-thumb-card').first().click();
        assert.ok((await page.locator('#selectedCount').innerText()).startsWith('1 '));
        await page.locator('#rangeInput').fill('99-100');
        const rangeAlert = await captureNextDialog(page, () => page.locator('#btnApplyRange').click(), 5000);
        assert.match(rangeAlert, /No valid page/i);
        await page.locator('#btnSelectNone').click();

        assert.ok(total >= 2, `Expected >=2 pages in PDF splitter test input, got ${total}`);
        await page.locator('#rangeInput').fill('2-1, 1');
        await page.locator('#rangeInput').press('Enter');
        assert.ok((await page.locator('#selectedCount').innerText()).startsWith('2 '));
        await page.locator('#btnSelectNone').click();

        await page.locator('#rangeInput').fill('2');
        await page.locator('#btnApplyRange').click();
        assert.ok((await page.locator('#selectedCount').innerText()).startsWith('1 '));

        await page.locator('#btnSplit').click();
        await page.locator('#btnDownload').waitFor({ state: 'visible', timeout: 15000 });
        const dl = await captureDownloadBytes(page, () => page.locator('#btnDownload').click(), tmpDir);
        assertAsciiMagic(dl.bytes, 0, '%PDF-', 'Extracted PDF');
        const splitMeta = await inspectPdfBuffer(page, dl.bytes);
        assert.equal(splitMeta.pageCount, 1, `Expected extracted PDF to have 1 page, got ${splitMeta.pageCount}`);
        // Also extract Page 1 via #btnSelectOdd -> verify Page 1 size differs from Page 2
        await page.locator('#btnSelectOdd').click();
        await page.locator('#btnSelectEven').click();
        await page.locator('#btnSelectOdd').click();
        const oddDl = await captureDownloadBytes(page, () => page.locator('#btnSplit').click(), tmpDir);
        const oddMeta = await inspectPdfBuffer(page, oddDl.bytes);
        assert.notEqual(
          JSON.stringify(oddMeta.sizes[0]),
          JSON.stringify(splitMeta.sizes[0]),
          'Expected Page 1 (Odd) dimensions to differ from Page 2 (range=2) in sample merged PDF'
        );

        await page.locator('button[onclick="resetSplitter()"]').last().click();
        await page.locator('#dropzone').waitFor({ state: 'visible', timeout: 4000 });
        return `drop + corrupt guard + pages=${total} -> extracted=${splitMeta.pageCount}p (${dl.size}B) + reset OK`;
      }, { allowConsoleErrors: true });
    }

    if (shouldRun('13 color-palette')) {
      await runCase('13 color-palette :: sample, transparent PNG guard, clipboard swatch/CSS/JSON & PNG card', page, async () => {
        await page.goto('/tools/color-palette.html', { waitUntil: 'networkidle' });
        await page.locator('#btnSample').click();
        await page.locator('#swatchesGrid .swatch-card').first().waitFor({ state: 'visible', timeout: 10000 });
        assert.ok(await page.locator('#sourceImagePreview').isVisible());

        for (const cnt of [4, 6, 8, 10]) {
          await page.locator('#colorCountRange').fill(String(cnt));
          await page.locator('#colorCountRange').dispatchEvent('input');
          await page.locator('#colorCountRange').dispatchEvent('change');
          await page.waitForFunction((n) => document.querySelectorAll('#swatchesGrid .swatch-card').length === n, cnt);
        }

        const firstHex = (await page.locator('#swatchesGrid .swatch-card .swatch-hex').first().innerText()).trim();
        const swatchBg = await page.locator('#swatchesGrid .swatch-card .swatch-color').first().evaluate((el) => getComputedStyle(el).backgroundColor);
        assert.match(swatchBg, /^rgb\(\d+,\s*\d+,\s*\d+\)$/i, `Expected rendered swatch background RGB, got ${swatchBg}`);
        await page.locator('#swatchesGrid .swatch-card').first().click();
        assert.equal(await waitForClipboardMatch(page, (t) => t === firstHex, 4000), firstHex);

        const prevSrcJpg = await page.locator('#sourceImagePreview').getAttribute('src');
        await simulateDropzoneFile(page, '#dropzone', path.join(ASSETS, 'sample.jpg'), 'image/jpeg');
        await page.waitForFunction(
          (oldSrc) => {
            const img = document.getElementById('sourceImagePreview');
            const st = document.getElementById('paletteStatus')?.textContent || '';
            return Boolean(img && img.getAttribute('src') !== oldSrc && /Extracted Successfully/i.test(st));
          },
          prevSrcJpg,
          { timeout: 10000 }
        );
        const prevSrcPng = await page.locator('#sourceImagePreview').getAttribute('src');
        await page.locator('#imageFileInput').setInputFiles(path.join(ASSETS, 'sample.png'));
        await page.waitForFunction(
          (oldSrc) => {
            const img = document.getElementById('sourceImagePreview');
            const st = document.getElementById('paletteStatus')?.textContent || '';
            return Boolean(img && img.getAttribute('src') !== oldSrc && /Extracted Successfully/i.test(st));
          },
          prevSrcPng,
          { timeout: 10000 }
        );
        assert.equal(await page.locator('#swatchesGrid .swatch-card').count(), 10);

        await page.locator('#btnCopyCss').click();
        const cssClip = await waitForClipboardMatch(page, (t) => t.includes('--color-1:'), 4000);
        await assertCompactIconButton(page, '#btnCopyCss');
        assert.ok(cssClip.includes('--color-1:'));
        await page.waitForFunction(() => Boolean(document.querySelector('#btnCopyCss i.bi-code-slash')), null, { timeout: 4000 });

        await page.locator('#btnCopyJson').click();
        const rawJsonClip = await waitForClipboardMatch(
          page,
          (t) => {
            try {
              return Array.isArray(JSON.parse(t));
            } catch {
              return false;
            }
          },
          4000
        );
        await assertCompactIconButton(page, '#btnCopyJson');
        const jsonPalette = JSON.parse(rawJsonClip);
        assert.equal(jsonPalette.length, 10);
        await page.waitForFunction(() => Boolean(document.querySelector('#btnCopyJson i.bi-braces')), null, { timeout: 4000 });

        const dl = await captureDownloadBytes(page, () => page.locator('#btnDownloadPalettePng').click(), tmpDir);
        assert.equal(dl.bytes[0], 0x89);
        assertAsciiMagic(dl.bytes, 1, 'PNG', 'Palette card PNG');
        const cardDims = await inspectImageBuffer(page, dl.bytes, 'image/png');
        assert.equal(cardDims.width, 800);
        assert.equal(cardDims.height, 340);

        // Synthetic image with mostly navy + 5% bright crimson focal square -> focal color must appear in extracted swatches
        const focalPngB64 = await page.evaluate(() => {
          const c = document.createElement('canvas');
          c.width = 100; c.height = 100;
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, 100, 100);
          ctx.fillStyle = '#ff1100'; ctx.fillRect(40, 40, 22, 22);
          return c.toDataURL('image/png').split(',')[1];
        });
        const focalPath = path.join(tmpFixtureDir, 'focal_accent.png');
        fs.writeFileSync(focalPath, Buffer.from(focalPngB64, 'base64'));
        await page.locator('#imageFileInput').setInputFiles(focalPath);
        await page.waitForFunction(() =>
          Array.from(document.querySelectorAll('#swatchesGrid .swatch-hex')).some((el) => /#FF1100|#F[EF][0-3]/i.test(el.textContent || ''))
        , null, { timeout: 5000 });

        // 0-dimension SVG guard must update #paletteStatus & disable export controls without IndexSizeError
        const zeroSvgPath = buildSampleTextFile(tmpFixtureDir, 'zero_dim.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"></svg>');
        await page.locator('#imageFileInput').setInputFiles(zeroSvgPath);
        await page.waitForFunction(() => /Image has zero dimensions/i.test(document.getElementById('paletteStatus')?.textContent || ''), null, { timeout: 5000 });
        assert.equal(await page.locator('#btnCopyCss').isDisabled(), true);

        const transparentPath = await buildTransparentPngFile(page, tmpFixtureDir, 'transparent_palette.png');
        await page.locator('#imageFileInput').setInputFiles(transparentPath);
        await page.waitForFunction(() => /No opaque pixels found/i.test(document.getElementById('paletteStatus')?.textContent || ''), null, { timeout: 5000 });
        assert.equal(await page.locator('#btnCopyCss').isDisabled(), true, 'Expected Copy CSS disabled on empty palette');
        assert.equal(await page.locator('#btnCopyJson').isDisabled(), true, 'Expected Copy JSON disabled on empty palette');
        assert.equal(await page.locator('#btnDownloadPalettePng').isDisabled(), true, 'Expected Download PNG disabled on empty palette');

        // Reload cleanly to test #dropzone non-image guard & corrupt image alert
        await page.goto('/tools/color-palette.html', { waitUntil: 'networkidle' });
        await page.locator('#dropzone').waitFor({ state: 'visible', timeout: 4000 });
        const palDropErr = await captureNextDialog(
          page,
          () => simulateDropzoneFile(page, '#dropzone', path.join(ASSETS, 'secret.txt'), 'text/plain'),
          5000
        );
        assert.match(palDropErr, /choose an image file/i);

        const badPalPng = buildSampleTextFile(tmpFixtureDir, 'corrupt_palette.png', 'NOT_A_PNG');
        const palDecodeErr = await captureNextDialog(
          page,
          () => page.locator('#imageFileInput').setInputFiles(badPalPng),
          5000
        );
        assert.match(palDecodeErr, /Unable to decode/i);
        return `4..10 swatches + swatch/CSS/JSON clipboard + PNG=${dl.size}B + zero-dim, transparent & corrupt guards OK`;
      });
    }

    if (shouldRun('14 svg-minifier')) {
      await runCase('14 svg-minifier :: sample + messy SVG stripping DOCTYPE/comments/metadata/editor tags/precision & dl', page, async () => {
        await page.goto('/tools/svg-minifier.html', { waitUntil: 'networkidle' });
        await page.locator('#btnSample').click();
        await page.waitForFunction(() => (document.getElementById('minCodeBox')?.textContent || '').includes('<svg'));

        const messySvgPath = buildSampleTextFile(
          tmpFixtureDir,
          'messy_qa.svg',
          [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">',
            '<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" xmlns:figma="http://figma.com/ns" inkscape:version="1.3" sodipodi:docname="draft.svg" width="100" height="100" viewBox="0 0 100.123456 100.654321">',
            '  <!-- QA COMMENT TO STRIP -->',
            '  <style><![CDATA[.box { fill: #3b82f6; }]]></style>',
            '  <sodipodi:namedview id="nv1" pagecolor="#ffffff"/>',
            '  <figma:artboard name="Artboard1"/>',
            '  <metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">TestMeta</rdf:RDF></metadata>',
            '  <path opacity="0.004" d="M10.123-20.456L0.123.456"/>',
            '  <rect inkscape:label="Rect1" x="10.123456" y="10.654321" width="50.987654" height="50.111111" fill="#3b82f6"/>',
            '  <text x="10" y="90">Hi  <tspan>A</tspan> <tspan>B</tspan></text>',
            '</svg>',
          ].join('\n')
        );

        await page.locator('#svgFileInput').setInputFiles(messySvgPath);
        await page.waitForFunction(() => (document.getElementById('minCodeBox')?.textContent || '').includes('<svg'));
        await page.waitForFunction(() => {
          const orig = document.querySelector('#origPreviewBox img');
          const min = document.querySelector('#minPreviewBox img');
          return orig && orig.complete && orig.naturalWidth > 0 && min && min.complete && min.naturalWidth > 0;
        }, null, { timeout: 5000 });

        const stripped = await page.locator('#minCodeBox').innerText();
        assert.ok(!stripped.includes('<!DOCTYPE'), 'Expected DOCTYPE stripped when #chkDoctype checked');
        assert.ok(!stripped.includes('QA COMMENT'), 'Expected comment stripped when #chkComments checked');
        assert.ok(!stripped.includes('<metadata'), 'Expected metadata stripped when #chkMetadata checked');
        assert.ok(!stripped.includes('xmlns:inkscape') && !stripped.includes('inkscape:version') && !stripped.includes('sodipodi:namedview') && !stripped.includes('figma:'), 'Expected editor elements & namespaces stripped cleanly');
        assert.ok(stripped.includes('<![CDATA['), 'Expected CDATA preserved cleanly inside <style>');
        assert.ok(stripped.includes('opacity="0.004"'), 'Expected tiny non-zero opacity preserved without turning into 0');
        assert.ok(stripped.includes('Hi  <tspan>A</tspan> <tspan>B</tspan>'), 'Expected inline <tspan> spaces preserved');
        assert.ok(!stripped.includes('10.123456'), 'Expected float decimals rounded when #chkPrecision checked');

        // Toggle off each minifier option and assert it preserves the corresponding construct
        const uncheckCases = [
          { sel: '#chkDoctype', expectPresent: '<!DOCTYPE' },
          { sel: '#chkComments', expectPresent: 'QA COMMENT' },
          { sel: '#chkMetadata', expectPresent: '<metadata' },
          { sel: '#chkEditorTags', expectPresent: 'inkscape:' },
          { sel: '#chkPrecision', expectPresent: '10.123456' },
          { sel: '#chkCollapseWhitespace', expectPresent: '\n' },
        ];
        for (const uc of uncheckCases) {
          await page.locator(uc.sel).uncheck();
          const codeNow = await page.locator('#minCodeBox').innerText();
          assert.ok(codeNow.includes(uc.expectPresent), `Unchecking ${uc.sel} should preserve "${uc.expectPresent}"`);
          await page.locator(uc.sel).check();
        }
        assert.equal((await page.locator('#minCodeBox').innerText()).includes('\n'), false, 'Expected collapsed whitespace to remove newlines');

        // Invalid SVG text preserves prior valid filename & codebox + non-SVG drop guard
        const badSvgTxt = buildSampleTextFile(tmpFixtureDir, 'not_an_svg.svg', 'plain text without svg tag');
        const badSvgMsg = await captureNextDialog(page, () => page.locator('#svgFileInput').setInputFiles(badSvgTxt), 5000);
        assert.match(badSvgMsg, /Invalid SVG/i);
        assert.ok((await page.locator('#minCodeBox').innerText()).includes('100.12'));
        const dlPreserved = await captureDownloadBytes(page, () => page.locator('#btnDownloadSvg').click(), tmpDir);
        assert.equal(dlPreserved.filename, 'messy_qa.min.svg');

        await page.goto('/tools/svg-minifier.html', { waitUntil: 'networkidle' });
        const nonSvgDropMsg = await captureNextDialog(
          page,
          () => simulateDropzoneFile(page, '#dropzone', path.join(ASSETS, 'secret.txt'), 'text/plain'),
          5000
        );
        assert.match(nonSvgDropMsg, /valid SVG/i);

        await simulateDropzoneFile(page, '#dropzone', path.join(ASSETS, 'sample.svg'), 'image/svg+xml');
        await page.waitForFunction(() => (document.getElementById('minCodeBox')?.textContent || '').includes('<svg'));
        await page.locator('#btnCopyMin').click();
        const svgClip = await waitForClipboardMatch(page, (t) => t.includes('<svg'), 4000);
        await assertCompactIconButton(page, '#btnCopyMin');
        assert.ok(svgClip.includes('<svg'));

        const dl = await captureDownloadBytes(page, () => page.locator('#btnDownloadSvg').click(), tmpDir);
        const dlSvg = dl.bytes.toString('utf8');
        assert.ok(dlSvg.includes('<svg') && dlSvg.includes('</svg>') && !dlSvg.includes('<figma>'), 'Expected complete minified SVG without editor tags');
        return `messy SVG stripped cleanly, reduction=${await page.locator('#reductionLabel').innerText()}, dl=${dl.size}B`;
      });
    }

    if (shouldRun('15 audio-cutter')) {
      await runCase('15 audio-cutter :: sample synth, dropzone WAV, waveform handle drag, nudge/fade, trim byte check & corrupt guard', page, async () => {
        await page.goto('/tools/audio-cutter.html', { waitUntil: 'networkidle' });
        await page.locator('#btnSampleAudio').click();
        await page.waitForFunction(() => {
          const v = document.getElementById('inputEndTime')?.value || '';
          return v !== '' && v !== '00:00.00';
        });

        const canvasBox = await page.locator('#waveformCanvas').boundingBox();
        const canvasShot = await page.locator('#waveformCanvas').screenshot();
        assert.ok(canvasShot.length > 500, 'Expected drawn waveform canvas');

        await page.locator('#inputStartTime').fill('00:00.50');
        await page.locator('#inputStartTime').dispatchEvent('change');
        await page.locator('#inputEndTime').fill('00:02.00');
        await page.locator('#inputEndTime').dispatchEvent('change');
        assert.equal((await page.locator('#selectedDurationDisplay').innerText()).trim(), '00:01.50');

        await page.locator('#btnStartPlus').click();
        assert.equal(await page.locator('#inputStartTime').inputValue(), '00:01.00');
        await page.locator('#btnStartMinus').click();
        assert.equal(await page.locator('#inputStartTime').inputValue(), '00:00.50');

        // Drag start handle and end handle on #waveformCanvas + Play/Pause resume
        const startHandleX = canvasBox.x + (0.5 / 12.0) * canvasBox.width;
        const handleY = canvasBox.y + canvasBox.height * 0.5;
        await page.mouse.move(startHandleX, handleY);
        await page.mouse.down();
        await page.mouse.move(startHandleX + canvasBox.width * 0.04, handleY, { steps: 6 });
        await page.mouse.up();
        assert.notEqual(await page.locator('#inputStartTime').inputValue(), '00:00.50');

        const endHandleX = canvasBox.x + (2.0 / 12.0) * canvasBox.width;
        await page.mouse.move(endHandleX, handleY);
        await page.mouse.down();
        await page.mouse.move(endHandleX + canvasBox.width * 0.04, handleY, { steps: 6 });
        await page.mouse.up();
        assert.notEqual(await page.locator('#inputEndTime').inputValue(), '00:02.00');

        await page.locator('#inputStartTime').fill('00:00.50');
        await page.locator('#inputStartTime').dispatchEvent('change');
        await page.locator('#inputStartTime').fill('bad-time');
        await page.locator('#inputStartTime').dispatchEvent('change');
        assert.equal(await page.locator('#inputStartTime').inputValue(), '00:00.50', 'Invalid audio timestamp must preserve prior startTime');

        await page.locator('#inputEndTime').fill('00:02.00');
        await page.locator('#inputEndTime').dispatchEvent('change');
        await page.locator('#btnEndMinus').click();
        assert.equal(await page.locator('#inputEndTime').inputValue(), '00:01.50');
        await page.locator('#btnEndPlus').click();
        assert.equal(await page.locator('#inputEndTime').inputValue(), '00:02.00');
        await page.locator('#chkLoop').uncheck();
        await page.locator('#chkFadeIn').check();
        await page.locator('#chkFadeOut').check();

        await page.locator('#btnPlayPause').click();
        await page.waitForFunction(() => /Pause/i.test(document.getElementById('btnPlayPause')?.innerText || ''), null, { timeout: 3000 });
        assert.match(await page.locator('#btnPlayPause').innerText(), /Pause/i);
        await page.locator('#btnPlayPause').click();
        await page.waitForFunction(() => /Play/i.test(document.getElementById('btnPlayPause')?.innerText || ''), null, { timeout: 3000 });
        assert.match(await page.locator('#btnPlayPause').innerText(), /Play/i);
        await page.locator('#btnPlayPause').click();
        await page.waitForFunction(() => /Pause/i.test(document.getElementById('btnPlayPause')?.innerText || ''), null, { timeout: 3000 });
        await page.locator('#btnStop').click();
        await page.waitForFunction(() => /Play/i.test(document.getElementById('btnPlayPause')?.innerText || ''), null, { timeout: 3000 });

        // Verify natural onended playback rewind: short 0.25s clip rewinds playhead back to startTime instead of stuck at endTime
        await page.locator('#inputEndTime').fill('00:00.75');
        await page.locator('#inputEndTime').dispatchEvent('change');
        await page.locator('#btnPlayPause').click();
        await page.waitForFunction(() => /Play/i.test(document.getElementById('btnPlayPause')?.innerText || ''), null, { timeout: 4000 });
        assert.equal((await page.locator('#labelCurrentPlayhead').innerText()).trim(), '00:00.50', 'Expected natural onended to rewind playhead to startTime');

        await page.locator('#inputEndTime').fill('00:02.00');
        await page.locator('#inputEndTime').dispatchEvent('change');

        const dlSample = await captureDownloadBytes(page, () => page.locator('#btnExportWav').click(), tmpDir);
        assertAsciiMagic(dlSample.bytes, 0, 'RIFF', 'Audio RIFF');
        assertAsciiMagic(dlSample.bytes, 8, 'WAVE', 'Audio WAVE');
        const wavSr = dlSample.bytes.readUInt32LE(24);
        const wavCh = dlSample.bytes.readUInt16LE(22);
        const expectedTrimBytes = 44 + Math.floor(1.5 * wavSr) * wavCh * 2;
        assert.equal(dlSample.size, expectedTrimBytes, `Expected exact 1.50s WAV byte length ${expectedTrimBytes}, got ${dlSample.size}`);
        assert.ok(Math.abs(dlSample.bytes.readInt16LE(44)) <= 50, 'Expected Fade In first PCM sample near 0');

        // Verify Fade Out only attenuates final samples while sample 0 remains unattenuated
        await page.locator('#chkFadeIn').uncheck();
        await page.locator('#chkFadeOut').check();
        const dlFadeOutOnly = await captureDownloadBytes(page, () => page.locator('#btnExportWav').click(), tmpDir);
        assert.ok(Math.abs(dlFadeOutOnly.bytes.readInt16LE(dlFadeOutOnly.size - 2)) === 0, 'Expected Fade Out last PCM sample strictly 0');

        await page.locator('#chkFadeOut').uncheck();
        const dlNoFade = await captureDownloadBytes(page, () => page.locator('#btnExportWav').click(), tmpDir);
        assert.equal(dlNoFade.size, expectedTrimBytes);
        assert.ok(!dlSample.bytes.equals(dlNoFade.bytes), 'Expected Fade In/Out toggle to alter exported PCM WAV bytes');

        // Verify non-zero startTime slice (00:01.00..00:02.00) produces distinct PCM samples from 00:00.00..00:01.00
        await page.locator('#inputStartTime').fill('00:00.00');
        await page.locator('#inputStartTime').dispatchEvent('change');
        await page.locator('#inputEndTime').fill('00:01.00');
        await page.locator('#inputEndTime').dispatchEvent('change');
        const dlSlice0 = await captureDownloadBytes(page, () => page.locator('#btnExportWav').click(), tmpDir);
        await page.locator('#inputStartTime').fill('00:01.00');
        await page.locator('#inputStartTime').dispatchEvent('change');
        await page.locator('#inputEndTime').fill('00:02.00');
        await page.locator('#inputEndTime').dispatchEvent('change');
        const dlSlice1 = await captureDownloadBytes(page, () => page.locator('#btnExportWav').click(), tmpDir);
        assert.ok(!dlSlice0.bytes.subarray(44).equals(dlSlice1.bytes.subarray(44)), 'Expected shifted start offset WAV to differ from [0..1s] slice');

        await page.locator('button[onclick="resetAudioEditor()"]').first().click();
        await page.locator('#dropzone').waitFor({ state: 'visible', timeout: 4000 });

        await simulateDropzoneFile(page, '#dropzone', path.join(ASSETS, 'sample.wav'), 'audio/wav');
        await page.waitForFunction(() => {
          const v = document.getElementById('inputEndTime')?.value || '';
          return v !== '' && v !== '00:00.00';
        });
        await page.locator('#inputEndTime').fill('00:00.50');
        await page.locator('#inputEndTime').dispatchEvent('change');
        const dlReal = await captureDownloadBytes(page, () => page.locator('#btnExportWav').click(), tmpDir);
        assertAsciiMagic(dlReal.bytes, 0, 'RIFF', 'Real WAV RIFF');
        const realSr = dlReal.bytes.readUInt32LE(24);
        const realCh = dlReal.bytes.readUInt16LE(22);
        assert.equal(dlReal.size, 44 + Math.floor(0.5 * realSr) * realCh * 2, 'Expected exact sample.wav trimmed byte size');

        await page.locator('button[onclick="resetAudioEditor()"]').first().click();
        await page.locator('#dropzone').waitFor({ state: 'visible', timeout: 4000 });

        const badWav = buildSampleTextFile(tmpFixtureDir, 'corrupt_audio.wav', 'NOT_A_RIFF_WAV');
        const wavErr = await captureNextDialog(page, () => page.locator('#audioFileInput').setInputFiles(badWav), 5000);
        assert.match(wavErr, /Could not decode audio/i, `Expected corrupt audio alert, got: ${wavErr}`);
        return `drag handle + fade/trim WAV=${dlSample.size}B + drop real=${dlReal.size}B + corrupt OK`;
      }, { allowConsoleErrors: true });
    }

    if (shouldRun('16 photo-metadata')) {
      await runCase('16 photo-metadata :: EXIF wipe, dropzone PNG, sample GPS Map link & corrupt wipe error guard', page, async () => {
        await page.goto('/tools/photo-metadata.html', { waitUntil: 'networkidle' });
        await page.locator('#photoFileInput').setInputFiles(path.join(ASSETS, 'sample-exif.jpg'));
        await page.waitForFunction(() => document.querySelectorAll('#metaTableBody tr').length > 0);
        const rowsCount = await page.locator('#metaTableBody tr').count();
        const preWipeText = await page.locator('#metaTableBody').innerText();
        assert.ok(/Sony/i.test(preWipeText) && /ILCE-7RM4/i.test(preWipeText), `Expected Sony ILCE-7RM4 EXIF rows, got: ${preWipeText}`);
        assert.ok((await page.locator('#labelFileName').innerText()).includes('sample-exif'));
        assert.match(await page.locator('#labelPreviewDims').innerText(), /\d+\s*×\s*\d+/);
        assert.ok((await page.locator('#labelTagCount').innerText()).includes('tag'));

        page.once('dialog', async (d) => d.accept());
        const dl = await captureDownloadBytes(page, () => page.locator('#btnWipeExif').click(), tmpDir);
        assert.ok(dl.bytes[0] === 0xff && dl.bytes[1] === 0xd8 && dl.bytes[2] === 0xff, 'Expected clean JPEG header');
        assert.equal(dl.bytes.includes(Buffer.from([0xff, 0xe1])), false, 'Expected wiped JPEG binary to contain zero APP1 0xFFE1 segments');

        await page.locator('button[onclick="resetMetadataViewer()"]').click();
        assert.ok(await page.locator('#gpsAlertBox').evaluate((el) => el.classList.contains('d-none')));
        await page.locator('#photoFileInput').setInputFiles(dl.path);
        await page.waitForFunction(() => document.querySelectorAll('#metaTableBody tr').length > 0);
        const afterText = await page.locator('#metaTableBody').innerText();
        assert.ok(!/Sony|ILCE|Lightroom|Canon|Nikon|GPS/i.test(afterText), `Expected wiped EXIF, saw: ${afterText}`);

        await page.locator('button[onclick="resetMetadataViewer()"]').click();
        await page.locator('#photoFileInput').setInputFiles(path.join(ASSETS, 'sample.jpg'));
        await page.waitForFunction(() => /\d+\s*×\s*\d+/.test(document.getElementById('labelPreviewDims')?.textContent || ''));

        await page.locator('button[onclick="resetMetadataViewer()"]').click();
        await simulateDropzoneFile(page, '#dropzone', path.join(ASSETS, 'sample.png'), 'image/png');
        await page.waitForFunction(() => document.getElementById('labelFileName')?.textContent?.trim() === 'sample.png');

        const badExif = buildSampleTextFile(tmpFixtureDir, 'corrupt_meta.jpg', 'NOT_AN_EXIF_JPEG');
        await page.locator('button[onclick="resetMetadataViewer()"]').click();
        await page.locator('#photoFileInput').setInputFiles(badExif);
        await page.waitForFunction(() => /Unreadable image data/i.test(document.getElementById('labelPreviewDims')?.textContent || ''), null, { timeout: 5000 });
        const wipeErr = await captureNextDialog(page, () => page.locator('#btnWipeExif').click(), 5000);
        assert.match(wipeErr, /Unable to decode/i, `Expected corrupt EXIF wipe guard alert, got: ${wipeErr}`);

        await page.locator('button[onclick="resetMetadataViewer()"]').click();
        const metaDropErr = await captureNextDialog(
          page,
          () => simulateDropzoneFile(page, '#dropzone', path.join(ASSETS, 'secret.txt'), 'text/plain'),
          5000
        );
        assert.match(metaDropErr, /valid image file/i);

        // Synthetic big-endian JPEG with real APP1 EXIF GPSLatitude (-6.25) & GPSLongitude (106.75) spliced into sample.jpg
        const baseJpg = fs.readFileSync(path.join(ASSETS, 'sample.jpg'));
        const app1Buf = Buffer.alloc(192, 0);
        const dv = new DataView(app1Buf.buffer);
        dv.setUint16(0, 0xffe1);
        dv.setUint16(2, 190);
        Buffer.from('Exif\0\0').copy(app1Buf, 4);
        const tb = 10;
        dv.setUint16(tb, 0x4d4d); // Big-endian MM
        dv.setUint32(tb + 4, 8, false);
        const ifd = tb + 8;
        dv.setUint16(ifd, 1, false);
        dv.setUint16(ifd + 2, 0x8825, false); // GPS IFD pointer
        dv.setUint16(ifd + 4, 4, false);
        dv.setUint32(ifd + 6, 1, false);
        dv.setUint32(ifd + 10, 30, false);
        const gIfd = tb + 30;
        dv.setUint16(gIfd, 4, false);
        dv.setUint16(gIfd + 2, 0x0001, false); dv.setUint16(gIfd + 4, 2, false); dv.setUint32(gIfd + 6, 2, false); app1Buf[gIfd + 10] = 'S'.charCodeAt(0);
        dv.setUint16(gIfd + 14, 0x0002, false); dv.setUint16(gIfd + 16, 5, false); dv.setUint32(gIfd + 18, 3, false); dv.setUint32(gIfd + 22, 90, false);
        dv.setUint16(gIfd + 26, 0x0003, false); dv.setUint16(gIfd + 28, 2, false); dv.setUint32(gIfd + 30, 2, false); app1Buf[gIfd + 34] = 'E'.charCodeAt(0);
        dv.setUint16(gIfd + 38, 0x0004, false); dv.setUint16(gIfd + 40, 5, false); dv.setUint32(gIfd + 42, 3, false); dv.setUint32(gIfd + 46, 114, false);
        [6, 1, 15, 1, 0, 1].forEach((val, idx) => dv.setUint32(tb + 90 + idx * 4, val, false));
        [106, 1, 45, 1, 0, 1].forEach((val, idx) => dv.setUint32(tb + 114 + idx * 4, val, false));
        const gpsJpgPath = path.join(tmpFixtureDir, 'synthetic_gps_be.jpg');
        fs.writeFileSync(gpsJpgPath, Buffer.concat([baseJpg.subarray(0, 2), app1Buf, baseJpg.subarray(2)]));
        await page.locator('#photoFileInput').setInputFiles(gpsJpgPath);
        await page.locator('#gpsAlertBox:not(.d-none)').waitFor({ state: 'visible', timeout: 5000 });
        const binaryGpsHref = await page.locator('#btnMapLink').getAttribute('href');
        assert.ok(binaryGpsHref && binaryGpsHref.includes('-6.250000,106.750000'), `Expected binary EXIF GPS href, got: ${binaryGpsHref}`);

        await page.locator('button[onclick="resetMetadataViewer()"]').click();
        await page.locator('#btnSamplePhoto').click();
        await page.locator('#gpsAlertBox:not(.d-none)').waitFor({ state: 'visible', timeout: 5000 });
        const mapHref = await page.locator('#btnMapLink').getAttribute('href');
        assert.ok(mapHref && mapHref.includes('google.com/maps?q=-6.2088,106.8456'), `Unexpected GPS map href: ${mapHref}`);
        return `exif=${rowsCount}, dropPNG, corruptWipeErr, binaryGpsBE=${binaryGpsHref} & GPS map=${mapHref}`;
      });
    }

    if (shouldRun('17 screen-recorder')) {
      await runCase('17 screen-recorder :: mic+audio mix, timer running/paused, WebM audio/video codecs & reset', page, async () => {
        await page.goto('/tools/screen-recorder.html', { waitUntil: 'networkidle' });
        await page.locator('#chkMic').check();
        await page.locator('#chkAudio').check();

        let alertSeen = null;
        const onDialog = (d) => {
          alertSeen = d.message();
          d.accept().catch(() => {});
        };
        page.on('dialog', onDialog);
        try {
          await page.locator('#btnStartRec').click();
          await page.locator('#btnStopRec').waitFor({ state: 'visible', timeout: 8000 });
          await page.locator('#videoMonitor:not(.d-none)').waitFor({ state: 'visible', timeout: 5000 });
          await page.waitForFunction(() => (document.getElementById('timerDisplay')?.innerText || '') !== '00:00:00', null, { timeout: 5000 });
          await page.locator('#btnPauseRec').click();
          await page.waitForFunction(() => /Resume/i.test(document.getElementById('btnPauseRec')?.innerText || ''));
          const pausedAt = await page.locator('#timerDisplay').innerText();
          await page.waitForTimeout(1150);
          assert.equal(await page.locator('#timerDisplay').innerText(), pausedAt, 'Timer should freeze during pause');
          await page.locator('#btnPauseRec').click();
          await page.waitForFunction(() => /Pause/i.test(document.getElementById('btnPauseRec')?.innerText || ''));
          await page.waitForFunction(
            (p) => (document.getElementById('timerDisplay')?.innerText || '') !== p,
            pausedAt,
            { timeout: 4000 }
          );
          const timerVal = await page.locator('#timerDisplay').innerText();
          await page.locator('#btnStopRec').click();
          await page.locator('#resultBox').waitFor({ state: 'visible', timeout: 10000 });
          assert.ok((await page.locator('#resultDetails').innerText()).includes('Ready for playback'));
          await page.waitForFunction(() => {
            const v = document.getElementById('videoMonitor');
            return v && v.src && v.src.startsWith('blob:') && v.readyState >= 1 && v.videoWidth > 0 && v.videoHeight > 0;
          }, null, { timeout: 8000 });

          const dl = await captureDownloadBytes(page, () => page.locator('#btnDownloadVideo').click(), tmpDir);
          assert.ok(
            dl.bytes[0] === 0x1a && dl.bytes[1] === 0x45 && dl.bytes[2] === 0xdf && dl.bytes[3] === 0xa3,
            `Expected WebM EBML header, got ${dl.bytes.subarray(0, 4).toString('hex')}`
          );
          assert.equal(dl.bytes.includes(Buffer.from('A_OPUS')), true, 'Expected mixed mic A_OPUS audio track inside WebM');
          await page.locator('button[onclick="resetRecorder()"]').click();
          await page.locator('#btnStartRec').waitFor({ state: 'visible', timeout: 4000 });
          assert.equal(await page.locator('#resultBox').isVisible(), false, 'Expected #resultBox hidden after resetRecorder()');

          // Also record with chkMic OFF & chkAudio OFF after reset
          await page.locator('#chkMic').uncheck();
          await page.locator('#chkAudio').uncheck();
          await page.locator('#btnStartRec').click();
          await page.locator('#btnStopRec').waitFor({ state: 'visible', timeout: 8000 });
          await page.waitForTimeout(500);
          await page.locator('#btnStopRec').click();
          await page.locator('#resultBox').waitFor({ state: 'visible', timeout: 8000 });
          const dlSilent = await captureDownloadBytes(page, () => page.locator('#btnDownloadVideo').click(), tmpDir);
          assert.ok(dlSilent.bytes[0] === 0x1a && dlSilent.bytes[1] === 0x45 && dlSilent.bytes[2] === 0xdf && dlSilent.bytes[3] === 0xa3);
          assert.equal(dlSilent.bytes.includes(Buffer.from('A_OPUS')), false, 'Did not expect A_OPUS track when mic/audio disabled');
          return `mic+audio mix (A_OPUS), paused=${pausedAt}->${timerVal}, WebM ${dl.size}B + silent ${dlSilent.size}B + reset OK`;
        } catch (err) {
          if (alertSeen) throw new Error(`Screen recorder alert: ${alertSeen} (${err.message})`);
          throw err;
        } finally {
          page.off('dialog', onDialog);
        }
      });
    }

    if (shouldRun('18 file-encryptor')) {
      await runCase('18 file-encryptor :: dropzones, text & binary PNG AES-GCM roundtrips, mismatch & corrupt rejection', page, async () => {
        await page.goto('/tools/file-encryptor.html', { waitUntil: 'networkidle' });
        await page.locator('#btnLoadSampleDoc').click();
        assert.ok((await page.locator('#encFileName').innerText()).length > 0);
        await page.locator('#btnStartEncrypt').click();
        await page.locator('#btnDownloadEncrypted').waitFor({ state: 'visible', timeout: 10000 });
        const encSampleDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadEncrypted').click(), tmpDir);

        await page.locator('#btnChangeEncFile').click();
        await simulateDropzoneFile(page, '#dropzoneEncrypt', path.join(ASSETS, 'secret.txt'), 'text/plain');
        await page.locator('#encPassword').fill('UltraSecret2026!');
        await page.locator('#encPasswordConfirm').fill('Mismatch99');
        assert.ok(await page.locator('#btnStartEncrypt').isDisabled());

        await page.locator('#encPasswordConfirm').fill('UltraSecret2026!');
        await page.locator('#btnToggleEncPass').click();
        assert.equal(await page.locator('#encPassword').getAttribute('type'), 'text');

        await page.locator('#btnStartEncrypt').click();
        await page.locator('#btnDownloadEncrypted').waitFor({ state: 'visible', timeout: 10000 });
        const encDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadEncrypted').click(), tmpDir);
        assertAsciiMagic(encDl.bytes, 0, 'ENC1', 'ENC1 encrypted header');

        // Also encrypt binary PNG cleanly
        await page.locator('#btnChangeEncFile').click();
        await page.locator('#fileInputEncrypt').setInputFiles(path.join(ASSETS, 'sample.png'));
        await page.locator('#btnStartEncrypt').click();
        await page.locator('#btnDownloadEncrypted').waitFor({ state: 'visible', timeout: 10000 });
        const encPngDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadEncrypted').click(), tmpDir);

        await page.locator('#tabDecrypt').click();
        await simulateDropzoneFile(page, '#dropzoneDecrypt', encDl.path, 'application/octet-stream');
        await page.locator('#decPassword').fill('WrongPass!');
        await page.locator('#btnToggleDecPass').click();
        assert.equal(await page.locator('#decPassword').getAttribute('type'), 'text', 'Expected #btnToggleDecPass to show password');
        await page.locator('#btnStartDecrypt').click();
        await page.locator('#decErrorAlert').waitFor({ state: 'visible', timeout: 8000 });

        // Truncated ENC1 header & 1-bit flipped ciphertext must both fail cleanly
        const truncEncPath = path.join(tmpFixtureDir, 'trunc_enc.enc');
        fs.writeFileSync(truncEncPath, encDl.bytes.subarray(0, 20));
        await page.locator('#btnChangeDecFile').click();
        await page.locator('#fileInputDecrypt').setInputFiles(truncEncPath);
        await page.locator('#decPassword').fill('UltraSecret2026!');
        await page.locator('#btnStartDecrypt').click();
        await page.locator('#decErrorAlert').waitFor({ state: 'visible', timeout: 8000 });

        const flippedBytes = Buffer.from(encDl.bytes);
        flippedBytes[flippedBytes.length - 1] ^= 0x01;
        const flippedPath = path.join(tmpFixtureDir, 'flipped_enc.enc');
        fs.writeFileSync(flippedPath, flippedBytes);
        await page.locator('#btnChangeDecFile').click();
        await page.locator('#fileInputDecrypt').setInputFiles(flippedPath);
        await page.locator('#decPassword').fill('UltraSecret2026!');
        await page.locator('#btnStartDecrypt').click();
        await page.locator('#decErrorAlert').waitFor({ state: 'visible', timeout: 8000 });

        await page.locator('#btnChangeDecFile').click();
        await page.locator('#fileInputDecrypt').setInputFiles(encDl.path);
        await page.locator('#decPassword').fill('UltraSecret2026!');
        await page.locator('#btnStartDecrypt').click();
        await page.locator('#btnDownloadDecrypted').waitFor({ state: 'visible', timeout: 10000 });
        const decDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadDecrypted').click(), tmpDir);
        assert.ok(decDl.bytes.equals(fs.readFileSync(path.join(ASSETS, 'secret.txt'))));

        // Decrypt binary PNG roundtrip
        await page.locator('#btnChangeDecFile').click();
        await page.locator('#fileInputDecrypt').setInputFiles(encPngDl.path);
        await page.locator('#decPassword').fill('UltraSecret2026!');
        await page.locator('#btnStartDecrypt').click();
        await page.locator('#btnDownloadDecrypted').waitFor({ state: 'visible', timeout: 10000 });
        const decPngDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadDecrypted').click(), tmpDir);
        assert.ok(decPngDl.bytes.equals(fs.readFileSync(path.join(ASSETS, 'sample.png'))), 'Binary PNG decrypt mismatch');

        // Verify sample doc roundtrip restores exact filename attribute & content
        await page.locator('#btnChangeDecFile').click();
        await page.locator('#fileInputDecrypt').setInputFiles(encSampleDl.path);
        await page.locator('#decPassword').fill('WidiFirmaanSecure2026!');
        await page.locator('#btnStartDecrypt').click();
        await page.locator('#btnDownloadDecrypted').waitFor({ state: 'visible', timeout: 10000 });
        assert.equal(await page.locator('#btnDownloadDecrypted').getAttribute('download'), 'secret_plan.txt');
        const decSampleDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadDecrypted').click(), tmpDir);
        assert.ok(decSampleDl.bytes.toString('utf8').includes('CONFIDENTIAL DOCUMENT'));

        // Corrupt payload rejection
        const badEnc = buildSampleTextFile(tmpFixtureDir, 'corrupt_fake.enc', 'NOT_A_VALID_ENC1_PAYLOAD_AT_ALL');
        await page.locator('#btnChangeDecFile').click();
        await page.locator('#fileInputDecrypt').setInputFiles(badEnc);
        await page.locator('#decPassword').fill('Anything123!');
        await page.locator('#btnStartDecrypt').click();
        await page.locator('#decErrorAlert').waitFor({ state: 'visible', timeout: 8000 });
        await page.locator('#tabEncrypt').click();
        await page.locator('#btnStartEncrypt').waitFor({ state: 'visible', timeout: 4000 });
        return `dropzones + txt=${decDl.size}B + png=${decPngDl.size}B roundtrips OK`;
      }, { allowConsoleErrors: true });
    }

    if (shouldRun('19 steganography')) {
      await runCase('19 steganography :: dropzones, capacity overflow, empty-alpha guard, pass/no-pass roundtrips & clipboard', page, async () => {
        await page.goto('/tools/steganography.html', { waitUntil: 'networkidle' });
        await page.locator('#btnLoadSampleStego').click();
        assert.ok((await page.locator('#encCapacityLabel').innerText()).includes('Capacity'));

        // Payload exceeding max capacity disables Encode & flags danger indicator
        await page.locator('#secretTextInput').fill('A'.repeat(50000));
        assert.ok(await page.locator('#btnStartEncode').isDisabled(), 'Expected overflow secret to disable #btnStartEncode');
        assert.ok((await page.locator('#capacityUsedLabel').innerText()).includes('100.0%'));
        assert.equal(await page.locator('#capacityIndicator').evaluate((el) => el.classList.contains('text-danger')), true);

        // Encode sample image & sample secret text and verify full decode roundtrip
        await page.locator('#secretTextInput').fill('SampleStegoRoundtrip2026');
        await page.locator('#stegoPassword').fill('');
        await page.locator('#btnStartEncode').click();
        await page.locator('#btnDownloadStego').waitFor({ state: 'visible', timeout: 10000 });
        const sampleStegoDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadStego').click(), tmpDir);
        await page.locator('#tabDecode').click();
        await page.locator('#fileInputDecode').setInputFiles(sampleStegoDl.path);
        await page.locator('#stegoPasswordDecode').fill('');
        await page.locator('#btnStartDecode').click();
        await page.waitForFunction(() => (document.getElementById('revealedTextBox')?.textContent || '').trim() === 'SampleStegoRoundtrip2026', null, { timeout: 8000 });
        await page.locator('#tabEncode').click();

        // Transparent & semi-transparent (alpha=128) carrier PNGs show 0 Bytes capacity and disable Encode
        await page.locator('#btnChangeEncImg').click();
        const emptyPngPath = await buildTransparentPngFile(page, tmpFixtureDir, 'stego_empty_alpha.png');
        await simulateDropzoneFile(page, '#dropzoneEncode', emptyPngPath, 'image/png');
        await page.waitForFunction(() => /0 Bytes/i.test(document.getElementById('encCapacityLabel')?.textContent || ''));
        await page.locator('#secretTextInput').fill('fail');
        assert.equal(await page.locator('#capacityIndicator').evaluate((el) => el.classList.contains('text-danger') || el.classList.contains('bg-danger')), true);
        assert.ok(await page.locator('#btnStartEncode').isDisabled());

        const semiB64 = await page.evaluate(() => {
          const c = document.createElement('canvas'); c.width = 40; c.height = 40;
          const ctx = c.getContext('2d'); ctx.fillStyle = 'rgba(255,0,0,0.5)'; ctx.fillRect(0, 0, 40, 40);
          return c.toDataURL('image/png').split(',')[1];
        });
        const semiPath = path.join(tmpFixtureDir, 'semi_alpha.png');
        fs.writeFileSync(semiPath, Buffer.from(semiB64, 'base64'));
        await page.locator('#btnChangeEncImg').click();
        await page.locator('#fileInputEncode').setInputFiles(semiPath);
        await page.waitForFunction(() => /0 Bytes/i.test(document.getElementById('encCapacityLabel')?.textContent || ''));

        // Exact capacity boundary test + UTF-8 emoji secret roundtrip
        const smallOpaqueB64 = await page.evaluate(() => {
          const c = document.createElement('canvas'); c.width = 16; c.height = 16;
          const ctx = c.getContext('2d'); ctx.fillStyle = 'rgb(20, 40, 80)'; ctx.fillRect(0, 0, 16, 16);
          return c.toDataURL('image/png').split(',')[1];
        });
        const smallOpaquePath = path.join(tmpFixtureDir, 'small_opaque.png');
        fs.writeFileSync(smallOpaquePath, Buffer.from(smallOpaqueB64, 'base64'));
        await page.locator('#btnChangeEncImg').click();
        await page.locator('#fileInputEncode').setInputFiles(smallOpaquePath);
        await page.waitForFunction(() => !/0 Bytes/i.test(document.getElementById('encCapacityLabel')?.textContent || ''));
        // 256 opaque pixels * 3 / 8 = 96 bytes maxCapacity; overhead unencrypted = 9 => 87 bytes exact fit, 88 bytes overflow
        await page.locator('#stegoPassword').fill('');
        await page.locator('#secretTextInput').fill('B'.repeat(87));
        assert.equal(await page.locator('#btnStartEncode').isDisabled(), false, 'Expected exact capacity boundary 87B to fit cleanly');
        await page.locator('#secretTextInput').fill('B'.repeat(88));
        assert.equal(await page.locator('#btnStartEncode').isDisabled(), true, 'Expected 88B (+1 over boundary) to disable encode');

        // Drop real sample PNG carrier & encode UTF-8 emoji secret with password
        await page.locator('#btnChangeEncImg').click();
        await simulateDropzoneFile(page, '#dropzoneEncode', path.join(ASSETS, 'sample.png'), 'image/png');
        await page.locator('#imageBoxEncode').waitFor({ state: 'visible', timeout: 5000 });
        const secret = 'QA-Stego-2026-🇮🇩-Secret!';
        await page.locator('#secretTextInput').fill(secret);
        assert.ok((await page.locator('#capacityUsedLabel').innerText()).includes('%'));
        await page.locator('#stegoPassword').fill('StegoKey99!');
        await page.locator('#btnStartEncode').click();
        await page.locator('#btnDownloadStego').waitFor({ state: 'visible', timeout: 10000 });

        const origStegoDims = await inspectImageBuffer(page, fs.readFileSync(path.join(ASSETS, 'sample.png')), 'image/png');
        const stegoDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadStego').click(), tmpDir);
        assert.equal(stegoDl.bytes[0], 0x89);
        assertAsciiMagic(stegoDl.bytes, 1, 'PNG', 'Stego PNG');
        const outStegoDims = await inspectImageBuffer(page, stegoDl.bytes, 'image/png');
        assert.equal(outStegoDims.width, origStegoDims.width);
        assert.equal(outStegoDims.height, origStegoDims.height);

        // Unencrypted empty-passphrase stego using sample.jpg
        await page.locator('#btnChangeEncImg').click();
        await page.locator('#fileInputEncode').setInputFiles(path.join(ASSETS, 'sample.jpg'));
        const plainSecret = 'Open-Stego-NoPass-2026';
        await page.locator('#secretTextInput').fill(plainSecret);
        await page.locator('#stegoPassword').fill('');
        await page.locator('#btnStartEncode').click();
        await page.locator('#btnDownloadStego').waitFor({ state: 'visible', timeout: 10000 });
        const openStegoDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadStego').click(), tmpDir);

        // Empty password on encrypted stego shows clear password required error before BadKey check
        await page.locator('#tabDecode').click();
        await simulateDropzoneFile(page, '#dropzoneDecode', stegoDl.path, 'image/png');
        await page.locator('#imageBoxDecode').waitFor({ state: 'visible', timeout: 5000 });
        await page.locator('#stegoPasswordDecode').fill('');
        await page.locator('#btnStartDecode').click();
        await page.locator('#decodeErrorAlert').waitFor({ state: 'visible', timeout: 8000 });
        assert.match(await page.locator('#decodeErrorMsg').innerText(), /enter the password/i);

        await page.locator('#stegoPasswordDecode').fill('BadKey');
        await page.locator('#btnStartDecode').click();
        await page.locator('#decodeErrorAlert').waitFor({ state: 'visible', timeout: 8000 });

        await page.locator('#stegoPasswordDecode').fill('StegoKey99!');
        await page.locator('#btnStartDecode').click();
        await page.waitForFunction(
          (exp) => (document.getElementById('revealedTextBox')?.textContent || '').trim() === exp,
          secret,
          { timeout: 10000 }
        );
        await page.locator('#btnCopyRevealed').click();
        await page.waitForTimeout(120);
        assert.equal((await readClipboardText(page)).trim(), secret);

        // Decode empty-passphrase JPG-derived stego PNG
        await page.locator('#btnChangeDecImg').click();
        await page.locator('#fileInputDecode').setInputFiles(openStegoDl.path);
        await page.locator('#stegoPasswordDecode').fill('');
        await page.locator('#btnStartDecode').click();
        await page.waitForFunction(
          (exp) => (document.getElementById('revealedTextBox')?.textContent || '').trim() === exp,
          plainSecret,
          { timeout: 10000 }
        );

        // Plain non-stego PNG & corrupt image rejected cleanly
        await page.locator('#btnChangeDecImg').click();
        await page.locator('#fileInputDecode').setInputFiles(path.join(ASSETS, 'sample.png'));
        await page.locator('#btnStartDecode').click();
        await page.locator('#decodeErrorAlert').waitFor({ state: 'visible', timeout: 8000 });
        await page.locator('#btnChangeDecImg').click();
        const badStegoPng = buildSampleTextFile(tmpFixtureDir, 'corrupt_stego.png', 'NOT_A_PNG');
        const stegoCorruptErr = await captureNextDialog(page, () => page.locator('#fileInputDecode').setInputFiles(badStegoPng), 5000);
        assert.match(stegoCorruptErr, /Unable to decode/i);
        await page.locator('#tabEncode').click();
        await page.locator('#btnStartEncode').waitFor({ state: 'visible', timeout: 4000 });
        return `dropzones + overflow/0-alpha guards + pass/open roundtrips & clipboard OK`;
      }, { allowConsoleErrors: true });
    }

    if (shouldRun('20 ascii-art')) {
      await runCase('20 ascii-art :: sample + #dropzoneAscii PNG, mono/colorHtml/ansi escapes, width 20..150 & TXT/PNG dl', page, async () => {
        await page.goto('/tools/ascii-art.html', { waitUntil: 'networkidle' });
        await page.locator('#btnSampleAscii').click();
        await page.waitForFunction(() => (document.getElementById('asciiOutputBox')?.textContent || '').trim().length > 20);

        await page.locator('#selectColorMode').selectOption('colorHtml');
        await page.waitForFunction(() => document.getElementById('asciiOutputBox')?.innerHTML.includes('<span'));

        await page.locator('#selectColorMode').selectOption('ansi');
        await page.locator('#btnCopyText').click();
        await page.waitForTimeout(120);
        assert.ok((await readClipboardText(page)).includes('\x1b[38;2;'), 'Expected ANSI RGB escape sequence copied to clipboard');

        await page.locator('#selectColorMode').selectOption('mono');
        const rampValues = await page.locator('#selectRamp option').evaluateAll((opts) => opts.map((o) => o.value));
        const rampOutputs = new Set();
        for (const rv of rampValues) {
          await page.locator('#selectRamp').selectOption(rv);
          rampOutputs.add(await page.locator('#asciiOutputBox').innerText());
        }
        assert.equal(rampOutputs.size, rampValues.length, `Expected all ${rampValues.length} ASCII ramps to produce distinct art`);
        await page.locator('#selectRamp').selectOption(rampValues[1] || 'detailed');
        await page.locator('#sliderWidth').fill('20');
        await page.locator('#sliderWidth').dispatchEvent('input');
        const asciiW20 = (await page.locator('#asciiOutputBox').innerText()).split('\n')[0];
        assert.equal(asciiW20.length, 20, `Expected width=20 ASCII line length, got ${asciiW20.length}`);

        await page.locator('#sliderWidth').fill('60');
        await page.locator('#sliderWidth').dispatchEvent('input');
        const asciiW60Raw = await page.locator('#asciiOutputBox').innerText();
        assert.equal(asciiW60Raw.split('\n')[0].length, 60);

        await page.locator('#sliderWidth').fill('150');
        await page.locator('#sliderWidth').dispatchEvent('input');
        assert.equal((await page.locator('#asciiOutputBox').innerText()).split('\n')[0].length, 150);
        await page.locator('#sliderWidth').fill('60');
        await page.locator('#sliderWidth').dispatchEvent('input');

        await page.locator('#checkInvert').check();
        const asciiInverted = await page.locator('#asciiOutputBox').innerText();
        assert.notEqual(asciiInverted, asciiW60Raw, 'Expected #checkInvert to flip ASCII characters');
        await page.locator('#checkHighContrast').check();
        assert.notEqual(await page.locator('#asciiOutputBox').innerText(), asciiInverted, 'Expected #checkHighContrast to alter ASCII output');

        const badAscii = buildSampleTextFile(tmpFixtureDir, 'corrupt_ascii.png', 'NOT_AN_IMAGE');
        const asciiErr = await captureNextDialog(page, () => page.locator('#asciiFileInput').setInputFiles(badAscii), 5000);
        assert.match(asciiErr, /Unable to decode/i);

        await simulateDropzoneFile(page, '#dropzoneAscii', path.join(ASSETS, 'sample.png'), 'image/png');
        await page.waitForFunction(() => (document.getElementById('asciiOutputBox')?.textContent || '').trim().length > 20);
        await page.locator('#selectColorMode').selectOption('colorHtml');
        await page.waitForFunction(() => document.getElementById('asciiOutputBox')?.innerHTML.includes('<span'));
        const colorPngDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadPng').click(), tmpDir);
        const hasColoredPixels = await page.evaluate(async (byteArr) => {
          const bmp = await createImageBitmap(new Blob([new Uint8Array(byteArr)], { type: 'image/png' }));
          const c = document.createElement('canvas');
          c.width = bmp.width; c.height = bmp.height;
          const ctx = c.getContext('2d');
          ctx.drawImage(bmp, 0, 0);
          bmp.close();
          const d = ctx.getImageData(0, 0, c.width, c.height).data;
          for (let i = 0; i < d.length; i += 4) {
            if (Math.abs(d[i] - d[i + 1]) > 15 || Math.abs(d[i + 1] - d[i + 2]) > 15) return true;
          }
          return false;
        }, Array.from(colorPngDl.bytes));
        assert.equal(hasColoredPixels, true, 'Expected colored RGB glyphs inside Color ASCII PNG export');

        await page.locator('#selectColorMode').selectOption('mono');
        await page.locator('#btnCopyText').click();
        await page.waitForTimeout(120);
        await assertCompactIconButton(page, '#btnCopyText');
        assert.ok((await readClipboardText(page)).length > 20);

        const txtDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadTxt').click(), tmpDir);
        const txtLines = txtDl.bytes.toString('utf8').split('\n');
        assert.ok(txtLines.length > 5 && txtLines[0].length === 60, `Expected 60-col ASCII TXT download, got ${txtLines[0]?.length}`);

        const pngDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadPng').click(), tmpDir);
        assert.equal(pngDl.bytes[0], 0x89);
        assertAsciiMagic(pngDl.bytes, 1, 'PNG', 'ASCII PNG');
        const asciiPngDims = await inspectImageBuffer(page, pngDl.bytes, 'image/png');
        assert.ok(asciiPngDims.width > 100 && asciiPngDims.height > 100 && asciiPngDims.cornerRgb[0] === 13 && asciiPngDims.cornerRgb[2] === 18);
        return `drop + width 20..150 + color PNG + ansi/clipboard, txt=${txtDl.size}B, png=${pngDl.size}B`;
      });
    }

    if (shouldRun('21 regex-visualizer')) {
      await runCase('21 regex-visualizer :: per-preset matches/railroad, capture groups, flags g/i/m/s/u, error & SVG dl', page, async () => {
        await page.goto('/tools/regex-visualizer.html', { waitUntil: 'networkidle' });
        await page.locator('#railroadContainer svg').waitFor({ state: 'visible', timeout: 8000 });

        const presetExpect = [
          { id: 'email', expectedBadge: /^2\s+Matches$/i },
          { id: 'url', expectedBadge: /^2\s+Matches$/i },
          { id: 'ipv4', expectedBadge: /^3\s+Matches$/i },
          { id: 'date', expectedBadge: /^3\s+Matches$/i },
          { id: 'phone', expectedBadge: /^3\s+Matches$/i },
          { id: 'slug', expectedBadge: /^1\s+Match$/i },
        ];
        for (const pe of presetExpect) {
          await page.locator('button:has-text("Presets")').first().click();
          await page.locator(`button[onclick="loadPreset('${pe.id}')"]`).click();
          const badge = (await page.locator('#matchStatsBadge').innerText()).trim();
          assert.match(badge, pe.expectedBadge, `Preset ${pe.id} expected ${pe.expectedBadge}, got: ${badge}`);
          assert.ok((await page.locator('#railroadContainer svg').count()) === 1, `Preset ${pe.id} missing railroad SVG`);
          if (pe.id === 'date') {
            assert.ok((await page.locator('#groupTableBody').innerText()).includes('2026'));
          }
        }

        // Zero-length match loop guard (a*) must not hang UI
        await page.locator('#regexPattern').fill('a*');
        await page.locator('#regexPattern').dispatchEvent('input');
        await page.locator('#testStringInput').fill('aba');
        await page.locator('#testStringInput').dispatchEvent('input');
        assert.match(await page.locator('#matchStatsBadge').innerText(), /\d+\s+Match/i);

        await page.locator('#regexPattern').fill('');
        await page.locator('#regexPattern').dispatchEvent('input');
        assert.equal(await page.locator('#btnDownloadSvg').isDisabled(), true, 'Expected Download SVG disabled when regex empty');

        await page.locator('#regexPattern').fill('([unclosed');
        await page.locator('#regexPattern').dispatchEvent('input');
        await page.locator('#regexErrorAlert').waitFor({ state: 'visible', timeout: 5000 });

        await page.locator('#regexPattern').fill('([a-z]+)@([a-z]+\\.[a-z]+)');
        await page.locator('#regexPattern').dispatchEvent('input');
        assert.equal(await page.locator('#btnDownloadSvg').isDisabled(), false);
        await page.locator('#testStringInput').fill('no emails here');
        await page.locator('#testStringInput').dispatchEvent('input');
        assert.equal((await page.locator('#matchStatsBadge').innerText()).trim(), 'No Match');

        // Verify individual flag effects (i/m/s/u) & extra flag preservation (y)
        await page.locator('#regexFlags').fill('gy');
        await page.locator('#regexFlags').dispatchEvent('input');
        await page.locator('#flagM').check();
        assert.ok((await page.locator('#regexFlags').inputValue()).includes('y'), 'Expected extra flag y preserved across checkbox toggle');

        await page.locator('#regexFlags').fill('g');
        await page.locator('#regexFlags').dispatchEvent('input');
        await page.locator('#regexPattern').fill('^hello');
        await page.locator('#regexPattern').dispatchEvent('input');
        await page.locator('#testStringInput').fill('x\nHELLO');
        await page.locator('#testStringInput').dispatchEvent('input');
        assert.equal((await page.locator('#matchStatsBadge').innerText()).trim(), 'No Match');
        await page.locator('#flagI').check();
        await page.locator('#flagM').check();
        assert.equal((await page.locator('#matchStatsBadge').innerText()).trim(), '1 Match');

        await page.locator('#regexFlags').fill('g');
        await page.locator('#regexFlags').dispatchEvent('input');
        await page.locator('#regexPattern').fill('a.b');
        await page.locator('#regexPattern').dispatchEvent('input');
        await page.locator('#testStringInput').fill('a\nb');
        await page.locator('#testStringInput').dispatchEvent('input');
        assert.equal((await page.locator('#matchStatsBadge').innerText()).trim(), 'No Match');
        await page.locator('#flagS').check();
        assert.equal((await page.locator('#matchStatsBadge').innerText()).trim(), '1 Match');

        await page.locator('#regexFlags').fill('g');
        await page.locator('#regexFlags').dispatchEvent('input');
        await page.locator('#regexPattern').fill('([a-z]+)@([a-z]+\\.[a-z]+)');
        await page.locator('#regexPattern').dispatchEvent('input');
        await page.locator('#testStringInput').fill('Mail a@test.com or B@demo.org!');
        await page.locator('#testStringInput').dispatchEvent('input');
        await page.locator('#flagI').check();
        await page.locator('#flagM').check();
        await page.locator('#flagS').check();
        await page.locator('#flagU').check();
        await page.locator('#flagG').uncheck();
        assert.ok((await page.locator('#matchStatsBadge').innerText()).includes('1'));
        await page.locator('#flagG').check();
        assert.ok((await page.locator('#matchStatsBadge').innerText()).includes('2'));
        assert.ok((await page.locator('#highlightBox').innerHTML()).includes('mark'));

        // XSS escape inside highlighted matches + Unicode surrogate 'u' + wildcard SVG node
        await page.locator('#regexPattern').fill('<[^>]+>');
        await page.locator('#regexPattern').dispatchEvent('input');
        await page.locator('#testStringInput').fill('Safe <img src=x onerror=window.__rxXss=1> End');
        await page.locator('#testStringInput').dispatchEvent('input');
        assert.equal(await page.locator('#highlightBox img').count(), 0, 'Expected XSS tag inside match escaped cleanly');
        assert.equal(await page.locator('#highlightBox mark').count(), 1);

        await page.locator('#regexFlags').fill('gu');
        await page.locator('#regexFlags').dispatchEvent('input');
        await page.locator('#regexPattern').fill('a.');
        await page.locator('#regexPattern').dispatchEvent('input');
        await page.locator('#testStringInput').fill('a🚀 aX');
        await page.locator('#testStringInput').dispatchEvent('input');
        assert.equal((await page.locator('#matchStatsBadge').innerText()).trim(), '2 Matches');
        assert.ok((await page.locator('#railroadContainer').innerText()).includes('Any (.)'));

        await page.locator('#regexFlags').fill('gi');
        await page.locator('#regexFlags').dispatchEvent('input');
        assert.equal(await page.locator('#flagI').isChecked(), true);
        assert.equal(await page.locator('#flagM').isChecked(), false);

        const svgDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadSvg').click(), tmpDir);
        const svgDlTxt = svgDl.bytes.toString('utf8');
        assert.ok(svgDlTxt.includes('<svg') && svgDlTxt.includes('</svg>') && svgDlTxt.includes('Any (.)'), 'Expected complete railroad SVG export containing Any (.) node');
        return `all 6 presets verified + 0->1->2 matches, svg=${svgDl.size}B`;
      });
    }

    if (shouldRun('22 audio-tuner')) {
      await runCase('22a audio-tuner :: 5 presets, A4=432Hz after blur & fake mic FFT spectrum render', page, async (mon) => {
        await page.goto('/tools/audio-tuner.html', { waitUntil: 'networkidle' });
        const presetCounts = [
          { preset: 'bass', exact: 4 },
          { preset: 'ukulele', exact: 4 },
          { preset: 'violin', exact: 4 },
          { preset: 'chromatic', exact: 0 },
          { preset: 'guitar', exact: 6 },
        ];
        for (const p of presetCounts) {
          await page.locator(`.preset-btn[data-preset="${p.preset}"]`).click();
          const cnt = await page.locator('#stringButtonsContainer button').count();
          assert.equal(cnt, p.exact, `Preset ${p.preset} expected ${p.exact} strings, got ${cnt}`);
          if (cnt > 0) {
            await page.locator('#stringButtonsContainer button').first().click();
            assert.match(await page.locator('#tuneStatusText').innerText(), /In Tune/i);
          }
        }

        const freq440 = await page.locator('#targetFreqDisplay').innerText();
        await page.locator('#inputA4').fill('432');
        await page.locator('#inputA4').press('Tab');
        await page.waitForFunction(
          () => /80\.91/.test(document.getElementById('stringButtonsContainer')?.textContent || ''),
          null,
          { timeout: 3000 }
        );
        await page.locator('#stringButtonsContainer button').first().click();
        const freq432 = await page.locator('#targetFreqDisplay').innerText();
        assert.notEqual(freq440, freq432);
        assert.equal(await page.locator('#noteDisplay').innerText(), 'E');
        assert.equal(await page.locator('#octaveDisplay').innerText(), '2');

        await page.locator('#sliderSensitivity').fill('0.04');
        await page.locator('#sliderSensitivity').dispatchEvent('input');

        await page.locator('#btnToggleMic').click();
        let peakLabel = '';
        let detectedPitch = null;
        let spectrumCheck = null;
        try {
          await page.waitForFunction(() => /listening/i.test(document.getElementById('tuneStatusText')?.textContent || ''));
          await page.waitForFunction(
            () => /Peak:\s*\d+\s*Hz/i.test(document.getElementById('spectrumPeakLabel')?.textContent || ''),
            null,
            { timeout: 6000 }
          );
          peakLabel = await page.locator('#spectrumPeakLabel').innerText();
          detectedPitch = {
            note: (await page.locator('#noteDisplay').innerText()).trim(),
            octave: (await page.locator('#octaveDisplay').innerText()).trim(),
            freq: (await page.locator('#freqDisplay').innerText()).trim(),
          };
          spectrumCheck = await page.evaluate(() => {
            const c = document.getElementById('spectrumCanvas');
            const ctx = c.getContext('2d');
            const d = ctx.getImageData(0, 0, c.width, c.height).data;
            let nonBgPixels = 0;
            for (let i = 0; i < d.length; i += 4) {
              if (Math.abs(d[i] - 8) > 4 || Math.abs(d[i + 1] - 8) > 4 || Math.abs(d[i + 2] - 12) > 4) {
                nonBgPixels++;
              }
            }
            return { width: c.width, height: c.height, nonBgPixels };
          });
        } finally {
          const micLabel = await page.locator('#btnToggleMic').getAttribute('aria-label').catch(() => '');
          if (micLabel === 'Stop Listening') {
            await page.locator('#btnToggleMic').click().catch(() => {});
          }
        }
        assert.match(await page.locator('#tuneStatusText').innerText(), /Listening paused/i);
        assert.equal((await page.locator('#spectrumPeakLabel').innerText()).trim(), 'Peak: -- Hz', 'Expected spectrum peak label reset when mic stops');
        assert.equal(detectedPitch.note, 'A', `Expected 440Hz sample.wav -> note A, got ${JSON.stringify(detectedPitch)}`);
        assert.equal(detectedPitch.octave, '4', `Expected 440Hz sample.wav -> octave 4, got ${JSON.stringify(detectedPitch)}`);
        assert.ok(
          spectrumCheck.width > 0 && spectrumCheck.height > 0 && spectrumCheck.nonBgPixels > 0,
          `Expected non-empty FFT spectrum canvas pixels, got ${JSON.stringify(spectrumCheck)}`
        );

        // Out-of-range low & high A4 values clamp cleanly back to [415..466] / 440Hz
        await page.locator('#inputA4').fill('-440');
        await page.locator('#inputA4').dispatchEvent('input');
        await page.locator('#stringButtonsContainer button').first().click();
        assert.notEqual((await page.locator('#targetFreqDisplay').innerText()).trim().startsWith('-'), true);
        await page.locator('#inputA4').fill('0');
        await page.locator('#inputA4').dispatchEvent('input');
        await page.locator('#stringButtonsContainer button').first().click();
        assert.equal(await page.locator('#targetFreqDisplay').innerText(), '82.41 Hz');
        await page.locator('#inputA4').fill('999');
        await page.locator('#inputA4').dispatchEvent('change');
        assert.equal(await page.locator('#inputA4').inputValue(), '440');

        // Verify Too Flat (430 Hz), Too Sharp (450 Hz) & Bass E1 (41.2 Hz) using REAL Chrome fake-mic WAV streams (zero setTunerPitch bypass!)
        const wav430 = buildToneWavFile(tmpFixtureDir, 'tone_430.wav', 430, 3);
        const snap430 = await probeRealAudioTunerTone(baseURL, mon, wav430, () => {
          const st = document.getElementById('tuneStatusText')?.textContent || '';
          const note = (document.getElementById('noteDisplay')?.textContent || '').trim();
          const oct = (document.getElementById('octaveDisplay')?.textContent || '').trim();
          return note === 'A' && oct === '4' && /Too Flat/i.test(st);
        });
        assert.ok(snap430.needleLeft < 50, `Expected 430Hz real mic Too Flat needle < 50%, got ${JSON.stringify(snap430)}`);

        const wav450 = buildToneWavFile(tmpFixtureDir, 'tone_450.wav', 450, 3);
        const snap450 = await probeRealAudioTunerTone(baseURL, mon, wav450, () => {
          const st = document.getElementById('tuneStatusText')?.textContent || '';
          const note = (document.getElementById('noteDisplay')?.textContent || '').trim();
          const oct = (document.getElementById('octaveDisplay')?.textContent || '').trim();
          return note === 'A' && oct === '4' && /Too Sharp/i.test(st);
        });
        assert.ok(snap450.needleLeft > 50, `Expected 450Hz real mic Too Sharp needle > 50%, got ${JSON.stringify(snap450)}`);

        const wavE1 = buildToneWavFile(tmpFixtureDir, 'tone_41_2.wav', 41.2, 3);
        const snapE1 = await probeRealAudioTunerTone(baseURL, mon, wavE1, () => {
          const note = (document.getElementById('noteDisplay')?.textContent || '').trim();
          const oct = (document.getElementById('octaveDisplay')?.textContent || '').trim();
          return note === 'E' && oct === '1';
        });
        assert.ok(Math.abs(parseFloat(snapE1.freq) - 41.2) < 1.5, `Expected real mic ~41.2 Hz for E1 bass, got ${JSON.stringify(snapE1)}`);

        return `5 presets + A4 ${freq440}->${freq432} + FFT (${spectrumCheck.nonBgPixels} px, ${peakLabel}) + real-mic 430/450/41.2Hz OK`;
      });

      await runCase('22b audio-tuner :: immediate string click after typing A4 without prior blur', page, async () => {
        await page.locator('#inputA4').fill('442');
        await page.locator('#stringButtonsContainer button').first().click();
        const freqAfterImmediateClick = await page.locator('#targetFreqDisplay').innerText();
        assert.ok(freqAfterImmediateClick.includes('82.78'), `First click swallowed on blur rebuild: got ${freqAfterImmediateClick}`);
        return freqAfterImmediateClick;
      });
    }

    if (shouldRun('23 barcode-studio')) {
      await runCase('23 barcode-studio :: 5 formats SVG, invalid DOM error, XML clipboard & transparent PNG alpha', page, async () => {
        await page.goto('/tools/barcode-studio.html', { waitUntil: 'networkidle' });
        await page.locator('#barcodePreviewBox svg').waitFor({ state: 'visible', timeout: 8000 });

        const formatCases = [
          { format: 'CODE128', val: 'QA-2026-CODE128' },
          { format: 'EAN13', val: '899123456789' },
          { format: 'UPCA', val: '03600029145' },
          { format: 'CODE39', val: 'ASSET-01' },
          { format: 'ITF14', val: '1001234567890' },
        ];
        for (const fc of formatCases) {
          await page.locator('#selectFormat').selectOption(fc.format);
          await page.locator('#barcodeValueInput').fill(fc.val);
          await page.locator('#barcodeValueInput').dispatchEvent('input');
          await page.locator('#barcodePreviewBox svg').waitFor({ state: 'visible', timeout: 5000 });
          const dl = await captureDownloadBytes(page, () => page.locator('#btnDownloadSvg').click(), tmpDir);
          const svgTxt = dl.bytes.toString('utf8');
          assert.ok(svgTxt.includes('<svg') && svgTxt.includes('</svg>') && svgTxt.includes('<rect'), `Invalid SVG download for ${fc.format}`);
          if (fc.format === 'EAN13') {
            assert.ok(svgTxt.includes('8 991234 567891'), `Expected EAN13 check digit 1 in SVG text, got: ${svgTxt.slice(-120)}`);
          }
        }

        for (const preset of ['code128', 'ean13', 'upca', 'code39', 'itf']) {
          await page.locator('button:has-text("Presets")').first().click();
          await page.locator(`button[onclick="loadBarcodePreset('${preset}')"]`).click();
          await page.locator('#barcodePreviewBox svg').waitFor({ state: 'visible', timeout: 5000 });
        }

        // Error DOM verification across ALL 5 barcode formats
        const badBarcodes = [
          { format: 'EAN13', val: 'NOT_DIGITS' },
          { format: 'UPCA', val: '123' },
          { format: 'CODE128', val: 'Halo™' },
          { format: 'CODE39', val: 'bad@char' },
          { format: 'ITF14', val: '1234' },
        ];
        for (const bc of badBarcodes) {
          await page.locator('#selectFormat').selectOption(bc.format);
          await page.locator('#barcodeValueInput').fill(bc.val);
          await page.locator('#barcodeValueInput').dispatchEvent('input');
          await page.locator('#barcodePreviewBox .text-danger').waitFor({ state: 'visible', timeout: 4000 });
          assert.equal(await page.locator('#barcodePreviewBox svg').count(), 0, `Expected no SVG on invalid ${bc.format}`);
          assert.equal(await page.locator('#btnDownloadSvg').isDisabled(), true);
        }

        await page.locator('#selectFormat').selectOption('CODE128');
        await page.locator('#barcodeValueInput').fill('QA-2026-COLOR');
        await page.locator('#barcodeValueInput').dispatchEvent('input');
        assert.equal(await page.locator('#btnDownloadSvg').isDisabled(), false);
        const wBeforeSlider = Number(await page.locator('#barcodePreviewBox svg').getAttribute('width'));
        const hBeforeSlider = Number(await page.locator('#barcodePreviewBox svg').getAttribute('height'));
        await page.locator('#colorBar').fill('#dc2626');
        await page.locator('#colorBar').dispatchEvent('input');
        await page.locator('#colorBg').fill('#fef3c7');
        await page.locator('#colorBg').dispatchEvent('input');
        await page.locator('#sliderHeight').fill('110');
        await page.locator('#sliderHeight').dispatchEvent('input');
        await page.locator('#sliderBarWidth').fill('3.0');
        await page.locator('#sliderBarWidth').dispatchEvent('input');
        assert.ok(Number(await page.locator('#barcodePreviewBox svg').getAttribute('width')) > wBeforeSlider, 'Expected #sliderBarWidth to widen SVG');
        assert.ok(Number(await page.locator('#barcodePreviewBox svg').getAttribute('height')) > hBeforeSlider, 'Expected #sliderHeight to heighten SVG');

        await page.locator('#checkShowText').uncheck();
        assert.equal(await page.locator('#barcodePreviewBox svg text').count(), 0, 'Expected no <text> in SVG when #checkShowText unchecked');
        assert.ok((await page.locator('#barcodePreviewBox').innerHTML()).includes('#fef3c7'));
        const opaquePngDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadPng').click(), tmpDir);
        const opaqueStats = await inspectImageBuffer(page, opaquePngDl.bytes, 'image/png');
        assert.equal(opaqueStats.transparentCount, 0, `Expected opaque barcode PNG to have 0 transparent pixels, got ${opaqueStats.transparentCount}`);
        await page.locator('#checkTransparentBg').check();
        assert.equal(await page.locator('#barcodePreviewBox svg rect[width="100%"]').count(), 0, 'Expected transparent SVG without full background rect');
        assert.ok((await page.locator('#barcodePreviewBox').innerHTML()).includes('#dc2626'));
        await page.locator('#btnCopySvgXml').click();
        await page.waitForTimeout(120);
        await assertCompactIconButton(page, '#btnCopySvgXml');
        assert.ok((await readClipboardText(page)).includes('<svg'));

        const pngDl = await captureDownloadBytes(page, () => page.locator('#btnDownloadPng').click(), tmpDir);
        assert.equal(pngDl.bytes[0], 0x89);
        assertAsciiMagic(pngDl.bytes, 1, 'PNG', 'Barcode PNG');
        const pngAlpha = await assertPngHasAlphaTransparency(page, pngDl.bytes, 'Transparent Barcode PNG');
        return `5 formats + EAN13 error DOM + SVG clipboard + transparent PNG (${pngAlpha.transparentCount}t) OK`;
      });
    }

    if (shouldRun('24 media-permission-denied')) {
      await runCase('24 media-permission-denied :: qr-code camera deny, audio-tuner mic deny & screen-recorder denied-mic context readiness', page, async () => {
        const denyBrowser = await launchRealChrome({ denyPermissions: true });
        try {
          const denyCtx = await createCleanContext(denyBrowser, baseURL, null, { permissions: [] });
          const denyPage = await denyCtx.newPage();
          const denyMon = attachPageMonitors(denyPage);
          try {
            await denyPage.goto('/tools/qr-code.html', { waitUntil: 'networkidle' });
            await denyPage.locator('#scan-tab').click();
            await denyPage.locator('#btnStartCamera').click();
            await denyPage.waitForFunction(() => /Denied|NotAllowed/i.test(document.getElementById('scanEmptyNotice')?.innerText || ''), null, { timeout: 8000 });
            assert.equal(await denyPage.locator('#btnStartCamera').isVisible(), true, 'QR camera button must recover visible after denial');

            await denyPage.goto('/tools/audio-tuner.html', { waitUntil: 'networkidle' });
            await denyPage.locator('#btnToggleMic').click();
            await denyPage.waitForFunction(() => /denied|unavailable/i.test(document.getElementById('tuneStatusText')?.innerText || ''), null, { timeout: 8000 });
            assert.match(await denyPage.locator('#micBtnText').innerText(), /Start Listening/i);
            await denyPage.locator('.preset-btn[data-preset="guitar"]').click();
            await denyPage.locator('#stringButtonsContainer button').first().click();
            assert.match(await denyPage.locator('#tuneStatusText').innerText(), /In Tune/i);

            // Verify screen-recorder opens cleanly in a denied-mic context with responsive controls (note: getDisplayMedia uses interactive OS picker rather than permission prompt)
            await denyPage.goto('/tools/screen-recorder.html', { waitUntil: 'networkidle' });
            const micPermState = await denyPage.evaluate(() => navigator.permissions.query({ name: 'microphone' }).then((p) => p.state));
            assert.equal(micPermState, 'denied', `Expected microphone permission denied, got ${micPermState}`);
            await denyPage.locator('#chkMic').check();
            await denyPage.locator('#chkAudio').check();
            assert.equal(await denyPage.locator('#chkMic').isChecked(), true);
            assert.equal(await denyPage.locator('#btnStartRec').isVisible(), true, 'Start button must be visible');
            assert.equal(await denyPage.locator('#btnStopRec').isVisible(), false, 'Stop button must stay hidden in ready state');
            assert.match(await denyPage.locator('#idleStateNotice').innerText(), /Ready to Record/i);
            assert.deepEqual(denyMon.pageErrors, [], `Unexpected pageerror on denied permissions: ${denyMon.pageErrors.join(' | ')}`);
            assert.deepEqual(denyMon.httpErrors, [], `Unexpected HTTP errors on denied permissions: ${denyMon.httpErrors.join(' | ')}`);
            assert.deepEqual(denyMon.staticHttpErrors, [], `Unexpected static HTTP errors on denied permissions: ${denyMon.staticHttpErrors.join(' | ')}`);
            assert.deepEqual(denyMon.requestFailures, [], `Unexpected request failures on denied permissions: ${denyMon.requestFailures.join(' | ')}`);
            return 'Chrome --deny-permission-prompts cleanly handled across QR camera deny, Tuner mic deny & Screen Recorder denied-mic readiness';
          } finally {
            denyMon.detach();
            await denyCtx.close();
          }
        } finally {
          await denyBrowser.close();
        }
      }, { allowConsoleErrors: true });
    }
  } finally {
    await context.close();
  }

  return { results };
}
