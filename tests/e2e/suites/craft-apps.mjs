/**
 * Real-Chrome GUI E2E test suite for all 12 Craft WASM Workbench apps (`tools/<slug>.html`)
 * AND all 12 standalone routes (`/apps/<slug>/`), plus Guest vs Authenticated isolation.
 *
 * Strictly zero bypasses:
 * - Never calls `window.<app>.execute(...)` or internal mutators (`docInspect` / `uiInspect` are read-only telemetry).
 * - Never deletes `window.showOpenFilePicker` or stubs native pickers.
 * - Uses real UI authentication, Cloud Drive seeding via `#craftDriveUploadInput`,
 *   real mouse/keyboard interaction inside `#craftFrame`, Cloud Chooser/Save modals,
 *   and workbench toolbar controls (`#craftReloadBtn`, `#craftFullscreenBtn`).
 */

import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  ROOT,
  createCleanContext,
  createSuiteRunner,
  captureDownloadBytes,
  buildSampleDxf,
  ensureDir,
  monitorSecondaryPage,
} from '../helpers/chrome-runner.mjs';

function buildMinimalPdf(destDir, filename, titleText) {
  ensureDir(destDir);
  const stream = `BT /F1 24 Tf 72 700 Td (${titleText}) Tj ET`;
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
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

function buildMinimalSvg(destDir, filename, fillColor, label) {
  ensureDir(destDir);
  const full = path.join(destDir, filename);
  fs.writeFileSync(
    full,
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="${fillColor}"/><circle cx="200" cy="150" r="85" fill="#ffffff"/><text x="115" y="160" font-size="32" fill="#111111">${label}</text></svg>`,
    'utf8'
  );
  return full;
}

const ASSETS = path.join(ROOT, 'test-assets');
const CRAFT_SLUGS = [
  'wordcraft',
  'gridcraft',
  'deckcraft',
  'cadcraft',
  'pdfcraft',
  'photocraft',
  'lightcraft',
  'vectorcraft',
  'figcraft',
  'filmcraft',
  'effectcraft',
  'soundcraft',
];

function parseFilter(filterRegex) {
  if (!filterRegex) return null;
  return new RegExp(filterRegex, 'i');
}

async function signInViaHome(page, credentials) {
  await page.goto('/', { waitUntil: 'networkidle' });
  const bar = page.locator('#craftCloudBar');
  await bar.locator('button[data-cloud-action]').first().waitFor({ state: 'visible', timeout: 15000 });

  if (await bar.locator('button[data-cloud-action="open-drive"]').isVisible()) {
    return credentials;
  }

  if (credentials && credentials.email && credentials.password) {
    await bar.locator('button[data-cloud-action="open-login"]').click();
    const backdrop = page.locator('#craftCloudModalBackdrop');
    await backdrop.waitFor({ state: 'visible', timeout: 10000 });
    await backdrop.locator('#craftAuthEmail').fill(credentials.email);
    await backdrop.locator('#craftAuthPassword').fill(credentials.password);
    await backdrop.locator('#craftAuthSubmitBtn').click();
    await backdrop.waitFor({ state: 'hidden', timeout: 15000 });
    await bar.locator('button[data-cloud-action="open-drive"]').waitFor({ state: 'visible', timeout: 10000 });
    return credentials;
  }

  const uniq = `${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const email = `e2e_craft_${uniq}@example.com`;
  const password = 'ValidCraftPass2026!';
  await bar.locator('button[data-cloud-action="open-register"]').click();
  const backdrop = page.locator('#craftCloudModalBackdrop');
  await backdrop.waitFor({ state: 'visible', timeout: 10000 });
  const nameInput = backdrop.locator('#craftAuthName');
  await nameInput.waitFor({ state: 'visible', timeout: 5000 });
  await nameInput.fill('Craft E2E');
  await backdrop.locator('#craftAuthEmail').fill(email);
  await backdrop.locator('#craftAuthPassword').fill(password);
  await backdrop.locator('#craftAuthSubmitBtn').click();
  await backdrop.waitFor({ state: 'hidden', timeout: 15000 });
  await bar.locator('button[data-cloud-action="open-drive"]').waitFor({ state: 'visible', timeout: 10000 });
  return { email, password };
}

async function seedCloudDriveAssets(page, filePaths) {
  await page.locator('#craftCloudBar button[data-cloud-action="open-drive"]').click();
  const backdrop = page.locator('#craftCloudModalBackdrop');
  await backdrop.waitFor({ state: 'visible', timeout: 10000 });
  await backdrop.locator('#craftDriveList').waitFor({ state: 'visible', timeout: 10000 });

  for (const fp of filePaths) {
    const base = path.basename(fp);
    await backdrop.locator('#craftDriveUploadInput').setInputFiles(fp);
    await backdrop.locator(`.craft-cloud-file-row:has-text("${base}")`).first().waitFor({ state: 'visible', timeout: 25000 });
  }

  await backdrop.locator('[data-modal-close]').first().click();
  await backdrop.waitFor({ state: 'hidden', timeout: 8000 });
}

async function cleanupAllCloudDriveAssets(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.locator('#craftCloudBar button[data-cloud-action]').first().waitFor({ state: 'visible', timeout: 15000 });
  const driveBtn = page.locator('#craftCloudBar button[data-cloud-action="open-drive"]');
  if (!(await driveBtn.isVisible())) return;
  await driveBtn.click();
  const backdrop = page.locator('#craftCloudModalBackdrop');
  await backdrop.waitFor({ state: 'visible', timeout: 10000 });
  await backdrop.locator('#craftDriveList').waitFor({ state: 'visible', timeout: 10000 });
  const allTab = backdrop.locator('[data-drive-tab="all"]');
  if (await allTab.isVisible()) await allTab.click();
  await page.waitForTimeout(400);

  while ((await backdrop.locator('.craft-cloud-file-row').count()) > 0) {
    const prev = await backdrop.locator('.craft-cloud-file-row').count();
    const firstRow = backdrop.locator('.craft-cloud-file-row').first();
    await firstRow.locator('[data-delete-id]').click();
    await firstRow.locator('[data-confirm-delete-id]').waitFor({ state: 'visible', timeout: 5000 });
    await firstRow.locator('[data-confirm-delete-id]').click();
    await page.waitForFunction(
      (n) => document.querySelectorAll('#craftDriveList .craft-cloud-file-row').length < n,
      prev,
      { timeout: 12000 }
    );
  }
  await backdrop.locator('[data-modal-close]').first().click();
  await backdrop.waitFor({ state: 'hidden', timeout: 8000 });
}

async function fetchCloudSavedFileBytes(page, filename) {
  const data = await page.evaluate(async (targetName) => {
    const listRes = await fetch(`/api/cloud/files?search=${encodeURIComponent(targetName)}&offset=0`, { credentials: 'same-origin' });
    if (!listRes.ok) return { error: `List HTTP ${listRes.status}` };
    const list = await listRes.json();
    const match = (list.files || []).find((f) => f.filename === targetName);
    if (!match) return { error: `Missing cloud file ${targetName}` };
    const dlRes = await fetch(`/api/cloud/files/${encodeURIComponent(match.id)}/content`, { credentials: 'same-origin' });
    if (!dlRes.ok) return { error: `Content HTTP ${dlRes.status}` };
    const bytes = Array.from(new Uint8Array(await dlRes.arrayBuffer()));
    return { id: match.id, size: match.sizeBytes, bytes };
  }, filename);
  if (data.error) throw new Error(data.error);
  return Buffer.from(data.bytes);
}

async function fetchCloudSavedFileSummary(page, filename, headBytes = 64) {
  const data = await page.evaluate(async ({ targetName, headLen }) => {
    const listRes = await fetch(`/api/cloud/files?search=${encodeURIComponent(targetName)}&offset=0`, { credentials: 'same-origin' });
    if (!listRes.ok) return { error: `List HTTP ${listRes.status}` };
    const list = await listRes.json();
    const match = (list.files || []).find((f) => f.filename === targetName);
    if (!match) return { error: `Missing cloud file ${targetName}` };
    const dlRes = await fetch(`/api/cloud/files/${encodeURIComponent(match.id)}/content`, { credentials: 'same-origin' });
    if (!dlRes.ok) return { error: `Content HTTP ${dlRes.status}` };
    const buf = new Uint8Array(await dlRes.arrayBuffer());
    return {
      id: match.id,
      reportedSize: match.sizeBytes,
      actualBytes: buf.byteLength,
      head: Array.from(buf.subarray(0, headLen)),
    };
  }, { targetName: filename, headLen: headBytes });
  if (data.error) throw new Error(data.error);
  return { ...data, head: Buffer.from(data.head) };
}

async function mountCraftAppAndWaitCanvas(page, slug, canvasSelector = null) {
  await page.goto(`/tools/${slug}.html`, { waitUntil: 'domcontentloaded' });
  const frameEl = page.locator('#craftFrame');
  await frameEl.waitFor({ state: 'visible', timeout: 15000 });

  await page.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 90000 });
  const errorVisible = await page.locator('#craftErrorState').isVisible();
  assert.ok(!errorVisible, `Workbench error banner shown on ${slug}`);

  const frame = page.frameLocator('#craftFrame');
  const sel = canvasSelector || `canvas#${slug}_canvas, canvas`;
  const canvas = frame.locator(sel).first();
  await canvas.waitFor({ state: 'visible', timeout: 35000 });

  await page.waitForTimeout(700);
  const box = await canvas.boundingBox();
  assert.ok(box && box.width >= 200 && box.height >= 150, `${slug} canvas too small: ${JSON.stringify(box)}`);
  const pngBefore = await canvas.screenshot();
  assert.ok(pngBefore.length > 500, `${slug} initial canvas screenshot suspiciously small`);
  return { frame, canvas, box, pngBefore };
}

async function inspectCraftDocReadOnly(page, slug) {
  const childFrame = page.frames().find((f) => f.url().includes(`/apps/${slug}/`));
  if (!childFrame) return null;
  try {
    return await Promise.race([
      childFrame.evaluate(async (s) => {
        const api = window[s];
        if (!api || typeof api.docInspect !== 'function') return null;
        return await api.docInspect();
      }, slug),
      new Promise((r) => setTimeout(() => r(null), 5000)),
    ]);
  } catch {
    return null;
  }
}

async function clickAndDragCanvas(page, box, dx = 120, dy = 80) {
  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.5;
  await page.mouse.move(cx - dx / 2, cy - dy / 2);
  await page.mouse.down();
  await page.mouse.move(cx + dx / 2, cy + dy / 2, { steps: 10 });
  await page.mouse.up();
}

async function saveViaCloudBridgeModal(page, filename, modalWaitTimeoutMs = 15000, uploadTimeoutMs = 30000) {
  const backdrop = page.locator('#craftCloudModalBackdrop');
  await backdrop.waitFor({ state: 'visible', timeout: modalWaitTimeoutMs });
  await backdrop.locator('#craftSaveFilename').fill(filename);
  await backdrop.locator('#craftSaveCloudBtn').click();
  await backdrop.waitFor({ state: 'hidden', timeout: uploadTimeoutMs });
}

async function saveViaCloudBridgeShortcut(page, filename) {
  await page.keyboard.press('Control+s');
  await saveViaCloudBridgeModal(page, filename);
}

async function openFromCloudBridgeShortcut(page, searchFilename, timeoutMs = 8000, shortcut = 'Control+o', hiddenTimeoutMs = 30000) {
  await page.keyboard.press(shortcut);
  const backdrop = page.locator('#craftCloudModalBackdrop');
  await backdrop.waitFor({ state: 'visible', timeout: timeoutMs });
  const allTab = backdrop.locator('[data-filter-tab="all"]');
  if (await allTab.isVisible()) await allTab.click();
  await backdrop.locator('#craftChooserSearch').fill(searchFilename);
  await page.waitForTimeout(300);
  const openBtn = backdrop.locator(`.craft-cloud-file-row:has-text("${searchFilename}") button[data-open-cloud-id]`).first();
  await openBtn.waitFor({ state: 'visible', timeout: 10000 });
  await openBtn.click();
  await backdrop.waitFor({ state: 'hidden', timeout: hiddenTimeoutMs });
}

async function waitStandaloneWasmRendered(page, sel) {
  await page.waitForFunction(
    (canvasSel) => {
      const c = document.querySelector(canvasSel);
      if (!c || c.width <= 320 || c.height <= 200) return false;
      const loaders = document.querySelectorAll("[id$='_loading'], #loading");
      for (const el of loaders) {
        const st = getComputedStyle(el);
        if (st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0' && el.getClientRects().length > 0 && (el.innerText || '').trim().length > 0) {
          return false;
        }
      }
      return !/^loading\b/i.test((document.body?.innerText || '').trim());
    },
    sel,
    { timeout: 60000 }
  );
  await page.waitForTimeout(300);
}

export async function runCraftAppsSuite(browser, baseURL, artifactDir, options = {}) {
  const { runCase, results } = createSuiteRunner('Craft12', artifactDir);
  const filterRe = parseFilter(options.filter);
  const shouldRun = (label) => !filterRe || filterRe.test(label);

  const fixtureDir = path.join(artifactDir, 'fixtures_craft');
  const dxfPath = buildSampleDxf(fixtureDir, 'e2e_square.dxf');
  const dxfBPath = (() => {
    ensureDir(fixtureDir);
    const full = path.join(fixtureDir, 'e2e_triangle.dxf');
    fs.writeFileSync(
      full,
      ['0', 'SECTION', '2', 'HEADER', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', '0', '10', '-80.0', '20', '20.0', '30', '0.0', '11', '260.0', '21', '-140.0', '31', '0.0', '0', 'ENDSEC', '0', 'EOF', ''].join('\n'),
      'utf8'
    );
    return full;
  })();
  const pdfBPath = buildMinimalPdf(fixtureDir, 'sample_b.pdf', 'E2E SECOND PDF REPLACE CHECK');
  const svgBPath = buildMinimalSvg(fixtureDir, 'sample_b.svg', '#003049', 'BRAVO');

  const seedFiles = [
    path.join(ASSETS, 'sample.pdf'),
    pdfBPath,
    path.join(ASSETS, 'sample.png'),
    path.join(ASSETS, 'sample.jpg'),
    path.join(ASSETS, 'sample.svg'),
    svgBPath,
    path.join(ASSETS, 'sample.wav'),
    dxfPath,
    dxfBPath,
  ];

  const context = await createCleanContext(browser, baseURL);
  const page = await context.newPage();

  try {
    const activeCreds = await signInViaHome(page, options.credentials);
    await seedCloudDriveAssets(page, [...seedFiles, path.join(ASSETS, 'scanned-sample.pdf')]);

    if (shouldRun('01 wordcraft')) {
      await runCase('01a wordcraft :: Blank doc, typing/Bold/Undo/Redo, docInspect telemetry & Cloud Save/Open', page, async () => {
        const { canvas, box, pngBefore } = await mountCraftAppAndWaitCanvas(page, 'wordcraft');
        await page.mouse.click(box.x + box.width * 0.225, box.y + box.height * 0.28);
        await page.waitForTimeout(600);
        const pngBlank = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngBefore, pngBlank), 0);

        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
        await page.keyboard.type('WordCraft Live QA 2026', { delay: 15 });
        await page.keyboard.press('Enter');
        await page.keyboard.press('Control+b');
        await page.keyboard.type('Bold Line', { delay: 15 });
        await page.keyboard.press('Control+z');
        await page.keyboard.press('Control+y');
        await page.waitForTimeout(300);

        const docMeta = await inspectCraftDocReadOnly(page, 'wordcraft');
        assert.ok(docMeta && typeof docMeta === 'object', 'Expected WordCraft docInspect() telemetry object');
        const pngTyped = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngBlank, pngTyped), 0);

        const docTag = `qa_word_${Date.now()}`;
        await saveViaCloudBridgeShortcut(page, `${docTag}.docx`);
        const savedDocxBytes = await fetchCloudSavedFileBytes(page, `${docTag}.docx`);
        assert.ok(savedDocxBytes.length > 500, `Saved DOCX too small: ${savedDocxBytes.length}B`);
        assert.ok(savedDocxBytes[0] === 0x50 && savedDocxBytes[1] === 0x4b && savedDocxBytes.includes('word/document.xml'), 'Expected valid DOCX ZIP in Cloud Drive');
        await page.keyboard.press('Control+a');
        await page.keyboard.type('DIRTY OVERWRITE DOC B 99999', { delay: 10 });
        await page.waitForTimeout(300);
        const pngDirty = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngTyped, pngDirty), 0);
        const docDirty = await inspectCraftDocReadOnly(page, 'wordcraft');

        await openFromCloudBridgeShortcut(page, `${docTag}.docx`);
        await page.waitForTimeout(500);
        const pngReopened = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngDirty, pngReopened), 0, 'Open-Replace did not replace open WordCraft doc');
        const docReopened = await inspectCraftDocReadOnly(page, 'wordcraft');
        assert.ok(docReopened && typeof docReopened === 'object');
        assert.notEqual(JSON.stringify(docDirty), JSON.stringify(docReopened), 'Expected WordCraft docInspect() to change after Open-Replace');
        return `saved, edited & replaced opened doc with ${docTag}.docx (${savedDocxBytes.length}B) + docInspect OK`;
      });

      await runCase('01b wordcraft :: Missing Fonts Escape, Fullscreen + Cloud Modal visibility, Local cancel & Studio handbook', page, async () => {
        if (!page.url().includes('/tools/wordcraft')) {
          await mountCraftAppAndWaitCanvas(page, 'wordcraft');
        }
        await page.keyboard.press('Escape');
        await page.waitForTimeout(250);
        const docBeforeLocalCancel = await inspectCraftDocReadOnly(page, 'wordcraft');
        await page.keyboard.press('Control+o');
        const backdrop = page.locator('#craftCloudModalBackdrop');
        await backdrop.waitFor({ state: 'visible', timeout: 8000 });

        const [chooser] = await Promise.all([
          page.waitForEvent('filechooser', { timeout: 5000 }),
          backdrop.locator('#craftChooserLocalBtn').click(),
        ]);
        // Cancel local file chooser via empty files array and confirm modal & document remain intact
        await chooser.setFiles([]);
        await backdrop.waitFor({ state: 'hidden', timeout: 5000 });
        const docAfterLocalCancel = await inspectCraftDocReadOnly(page, 'wordcraft');
        assert.deepEqual(docAfterLocalCancel, docBeforeLocalCancel, 'Local cancel should preserve WordCraft document state');

        await page.locator('#craftReloadBtn').click();
        await page.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 90000 });
        const canvas = page.frameLocator('#craftFrame').locator('canvas#wordcraft_canvas, canvas').first();
        await canvas.waitFor({ state: 'visible', timeout: 25000 });

        await page.bringToFront();
        await page.locator('#craftFullscreenBtn').click();
        await page.waitForFunction(() => Boolean(document.fullscreenElement), null, { timeout: 5000 });
        // Open Blank document from Backstage inside fullscreen, type, then verify Cloud Save modal sits on top of fullscreen
        const fsBox = await canvas.boundingBox();
        await page.mouse.click(fsBox.x + fsBox.width * 0.225, fsBox.y + fsBox.height * 0.28);
        await page.waitForTimeout(450);
        await page.mouse.click(fsBox.x + fsBox.width * 0.5, fsBox.y + fsBox.height * 0.45);
        await page.keyboard.type('Fullscreen Check', { delay: 10 });
        await page.keyboard.press('Control+s');
        await backdrop.waitFor({ state: 'visible', timeout: 8000 });
        const modalBox = await backdrop.locator('.craft-cloud-dialog').boundingBox();
        assert.ok(modalBox && modalBox.width > 200 && modalBox.height > 150, 'Cloud Save dialog invisible inside fullscreen!');
        await page.keyboard.press('Escape');
        await backdrop.waitFor({ state: 'hidden', timeout: 5000 });
        await page.locator('#craftExitFullscreenBtn').click();
        await page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 });

        await page.locator('#craftReloadBtn').click();
        await page.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 90000 });
        await canvas.waitFor({ state: 'visible', timeout: 25000 });
        const box = await canvas.boundingBox();

        // Open built-in "Studio handbook (sample)" from Backstage (second thumbnail ~34% width)
        const preSample = await canvas.screenshot();
        await page.mouse.click(box.x + box.width * 0.34, box.y + box.height * 0.28);
        await page.waitForTimeout(700);
        const postSample = await canvas.screenshot();
        assert.notEqual(Buffer.compare(preSample, postSample), 0, 'Expected Studio handbook template to open');
        return 'local picker + fullscreen Cloud modal + Studio handbook template OK';
      });
    }

    if (shouldRun('02 gridcraft')) {
      await runCase('02 gridcraft :: cells, =SUM(A1:A2) formula, Bold header, docInspect, Cloud Save & Open-Replace', page, async () => {
        const { canvas, box, pngBefore } = await mountCraftAppAndWaitCanvas(page, 'gridcraft');
        await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.4);
        await page.waitForTimeout(150);
        await page.keyboard.press('Control+b');
        await page.keyboard.type('100', { delay: 25 });
        await page.keyboard.press('Enter');
        await page.keyboard.type('50', { delay: 25 });
        await page.keyboard.press('Enter');
        await page.keyboard.type('=SUM(A1:A2)', { delay: 25 });
        await page.keyboard.press('Enter');
        await page.waitForTimeout(350);
        const docMeta = await inspectCraftDocReadOnly(page, 'gridcraft');
        assert.ok(docMeta && typeof docMeta === 'object', 'Expected GridCraft docInspect() telemetry object');
        const pngAfter = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngBefore, pngAfter), 0);

        const tag = `qa_grid_${Date.now()}`;
        await saveViaCloudBridgeShortcut(page, `${tag}.xlsx`);
        const savedXlsxBytes = await fetchCloudSavedFileBytes(page, `${tag}.xlsx`);
        assert.ok(savedXlsxBytes.length > 500 && savedXlsxBytes[0] === 0x50 && savedXlsxBytes[1] === 0x4b && savedXlsxBytes.includes('xl/'), 'Expected valid XLSX ZIP in Cloud Drive');
        await page.mouse.click(box.x + box.width * 0.52, box.y + box.height * 0.52);
        await page.keyboard.type('DIRTY_CELL_8888');
        await page.keyboard.press('Enter');
        await page.waitForTimeout(250);
        const pngDirty = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngAfter, pngDirty), 0);
        const docDirty = await inspectCraftDocReadOnly(page, 'gridcraft');

        await openFromCloudBridgeShortcut(page, `${tag}.xlsx`);
        await page.waitForTimeout(500);
        const pngReopened = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngDirty, pngReopened), 0, 'Open-Replace did not restore gridcraft sheet');
        const docReopened = await inspectCraftDocReadOnly(page, 'gridcraft');
        assert.ok(docReopened && typeof docReopened === 'object');
        assert.notEqual(JSON.stringify(docDirty), JSON.stringify(docReopened), 'Expected GridCraft docInspect() to change after Open-Replace');
        return `=SUM + saved, dirtied & open-replaced ${tag}.xlsx (${savedXlsxBytes.length}B) + docInspect OK`;
      });
    }

    if (shouldRun('03 deckcraft')) {
      await runCase('03 deckcraft :: edit slide text/shape, PageDown, docInspect, Cloud Save & Open-Replace', page, async () => {
        const { canvas, box } = await mountCraftAppAndWaitCanvas(page, 'deckcraft');
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await page.keyboard.type('QA Slide Heading', { delay: 15 });
        await page.waitForTimeout(300);
        await clickAndDragCanvas(page, box, 80, 40);
        await page.keyboard.press('PageDown');
        await page.waitForTimeout(200);
        const docMeta = await inspectCraftDocReadOnly(page, 'deckcraft');
        assert.ok(docMeta && typeof docMeta === 'object', 'Expected DeckCraft docInspect() telemetry object');

        const tag = `qa_deck_${Date.now()}`;
        await saveViaCloudBridgeShortcut(page, `${tag}.deckcraft`);
        const savedDeckBytes = await fetchCloudSavedFileBytes(page, `${tag}.deckcraft`);
        assert.ok(
          savedDeckBytes.length > 500 &&
            savedDeckBytes[0] === 0x50 &&
            savedDeckBytes[1] === 0x4b &&
            (savedDeckBytes.includes('.json') || savedDeckBytes.includes('ppt/')),
          'Expected valid .deckcraft/.pptx ZIP archive in Cloud Drive'
        );
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.62);
        await page.keyboard.type('EXTRA UNSAVED TEXT', { delay: 10 });
        await page.waitForTimeout(250);
        const shotDirty = await canvas.screenshot();
        const docDirty = await inspectCraftDocReadOnly(page, 'deckcraft');

        await openFromCloudBridgeShortcut(page, `${tag}.deckcraft`);
        await page.waitForTimeout(500);
        const shotReopened = await canvas.screenshot();
        assert.ok(shotReopened.length > 500);
        assert.notEqual(Buffer.compare(shotDirty, shotReopened), 0, 'Open-Replace did not replace modified DeckCraft deck');
        const docReopened = await inspectCraftDocReadOnly(page, 'deckcraft');
        assert.ok(docReopened && typeof docReopened === 'object');
        assert.notEqual(JSON.stringify(docDirty), JSON.stringify(docReopened), 'Expected DeckCraft docInspect() to restore after Open-Replace');
        return `saved, modified & open-replaced ${tag}.deckcraft (${savedDeckBytes.length}B) + docInspect OK`;
      });
    }

    if (shouldRun('04 cadcraft')) {
      await runCase('04 cadcraft :: draw, local file load via #craftChooserLocalBtn, Open/Replace DXF, zoom & Cloud Save', page, async () => {
        const { canvas, box, pngBefore } = await mountCraftAppAndWaitCanvas(page, 'cadcraft');
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await clickAndDragCanvas(page, box, 140, 90);
        await page.waitForTimeout(250);

        // Open real local DXF file via Browse This Device (#craftChooserLocalBtn)
        await page.keyboard.press('Control+o');
        const backdrop = page.locator('#craftCloudModalBackdrop');
        await backdrop.waitFor({ state: 'visible', timeout: 8000 });
        const [localChooser] = await Promise.all([
          page.waitForEvent('filechooser', { timeout: 6000 }),
          backdrop.locator('#craftChooserLocalBtn').click(),
        ]);
        await localChooser.setFiles(dxfPath);
        await backdrop.waitFor({ state: 'hidden', timeout: 8000 });
        await page.waitForTimeout(600);
        const pngAfterLocal = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngBefore, pngAfterLocal), 0, 'Expected real local DXF import to render');
        const docMeta = await inspectCraftDocReadOnly(page, 'cadcraft');
        assert.ok(docMeta && typeof docMeta === 'object', 'Expected CADCraft docInspect() telemetry object');

        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await page.waitForTimeout(150);
        await openFromCloudBridgeShortcut(page, 'e2e_triangle.dxf');
        await page.waitForTimeout(600);
        const pngAfterOpenB = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngAfterLocal, pngAfterOpenB), 0, 'e2e_triangle.dxf did not replace local e2e_square.dxf');
        const docMetaB = await inspectCraftDocReadOnly(page, 'cadcraft');
        assert.ok(docMetaB && typeof docMetaB === 'object');
        assert.notEqual(JSON.stringify(docMeta), JSON.stringify(docMetaB), 'Expected CADCraft docInspect() to change from e2e_square to e2e_triangle');

        await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await page.mouse.wheel(0, -120);
        await page.waitForTimeout(200);

        const tag = `qa_cad_${Date.now()}`;
        await saveViaCloudBridgeShortcut(page, `${tag}.dxf`);
        const savedDxf = await fetchCloudSavedFileBytes(page, `${tag}.dxf`);
        assert.ok(savedDxf.length > 50 && savedDxf.includes('SECTION') && savedDxf.includes('ENTITIES'), 'Expected valid DXF in Cloud Drive');
        return `local DXF + e2e_triangle cloud replace, zoomed & saved ${tag}.dxf (${savedDxf.length}B) + docInspect OK`;
      });
    }

    if (shouldRun('05 pdfcraft')) {
      await runCase('05 pdfcraft :: mount #pdfcraft, Open sample+scanned PDF, Cloud Save Ctrl+S, zoom & Reload', page, async () => {
        const { canvas, box, pngBefore } = await mountCraftAppAndWaitCanvas(page, 'pdfcraft', 'canvas#pdfcraft');
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await page.keyboard.press('Control+o');
        const backdropPdf = page.locator('#craftCloudModalBackdrop');
        await backdropPdf.waitFor({ state: 'visible', timeout: 8000 });
        await backdropPdf.locator('[data-filter-tab="all"]').click();
        const matchAcceptCb = backdropPdf.locator('#craftChooserMatchAccept');
        await matchAcceptCb.waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await matchAcceptCb.isChecked(), true);
        await backdropPdf.locator('.craft-cloud-file-row:has-text("scanned-sample.pdf")').first().waitFor({ state: 'visible', timeout: 10000 });
        assert.equal(await backdropPdf.locator('.craft-cloud-file-row:has-text("sample.wav")').count(), 0, 'Accept filter should hide non-PDF sample.wav');
        await matchAcceptCb.uncheck();
        await backdropPdf.locator('.craft-cloud-file-row:has-text("sample.wav")').first().waitFor({ state: 'visible', timeout: 5000 });
        await matchAcceptCb.check();
        assert.equal(await backdropPdf.locator('.craft-cloud-file-row:has-text("sample.wav")').count(), 0);
        await page.keyboard.press('Escape');
        await backdropPdf.waitFor({ state: 'hidden', timeout: 5000 });

        await openFromCloudBridgeShortcut(page, 'scanned-sample.pdf');
        await page.waitForTimeout(900);
        const pngScanned = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngBefore, pngScanned), 0);

        await openFromCloudBridgeShortcut(page, 'sample_b.pdf');
        await page.waitForTimeout(900);
        const pngLoadedB = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngScanned, pngLoadedB), 0, 'sample_b.pdf did not replace scanned-sample.pdf');

        const tag = `qa_pdf_${Date.now()}.pdf`;
        await saveViaCloudBridgeShortcut(page, tag);
        const savedPdf = await fetchCloudSavedFileBytes(page, tag);
        assert.ok(savedPdf.length > 100 && savedPdf.subarray(0, 5).toString('latin1') === '%PDF-', 'Expected valid %PDF- bytes in Cloud Drive');
        assert.ok(savedPdf.subarray(-32).toString('latin1').includes('%%EOF'), 'Expected valid PDF %%EOF trailer in Cloud Drive');

        await page.keyboard.press('PageDown');
        await page.keyboard.press('Control+=');
        await page.keyboard.press('Control+-');
        await page.waitForTimeout(300);

        await page.locator('#craftReloadBtn').click();
        await page.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 90000 });
        await page.frameLocator('#craftFrame').locator('canvas#pdfcraft').waitFor({ state: 'visible', timeout: 25000 });
        return `scanned-sample -> sample_b replaced, saved ${tag} (${savedPdf.length}B), zoomed & reloaded`;
      });
    }

    if (shouldRun('06 photocraft')) {
      await runCase('06 photocraft :: Open sample.png, brush/undo, Cloud Save & Open-Replace sample.jpg', page, async () => {
        const { canvas, box, pngBefore } = await mountCraftAppAndWaitCanvas(page, 'photocraft');
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await openFromCloudBridgeShortcut(page, 'sample.png');
        await page.waitForTimeout(700);
        const pngLoadedA = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngBefore, pngLoadedA), 0);

        await page.keyboard.press('b');
        await clickAndDragCanvas(page, box, 100, 60);
        await page.waitForTimeout(200);
        const pngBrushed = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngLoadedA, pngBrushed), 0, 'Expected PhotoCraft brush stroke to modify canvas');
        await page.keyboard.press('Control+z');
        await page.waitForTimeout(200);
        const pngUndone = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngBrushed, pngUndone), 0, 'Expected Ctrl+Z to undo brush stroke');
        await clickAndDragCanvas(page, box, 80, -40);
        await page.waitForTimeout(250);

        const tag = `qa_photo_${Date.now()}`;
        await saveViaCloudBridgeShortcut(page, `${tag}.psd`);
        const savedPsd = await fetchCloudSavedFileBytes(page, `${tag}.psd`);
        assert.ok(
          savedPsd.length > 500 && savedPsd.subarray(0, 4).toString('latin1') === '8BPS',
          `Expected valid PhotoCraft PSD (8BPS) bytes in Cloud Drive, got ${savedPsd.length}B`
        );

        await openFromCloudBridgeShortcut(page, 'sample.jpg');
        await page.waitForTimeout(800);
        const pngLoadedB = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngLoadedA, pngLoadedB), 0, 'sample.jpg did not replace opened sample.png');
        return `sample.png brush/undo + saved ${tag}.psd (${savedPsd.length}B, 8BPS) & replaced cleanly with sample.jpg`;
      });
    }

    if (shouldRun('07 lightcraft')) {
      await runCase('07a lightcraft :: dismiss tour, filmstrip, Ctrl+Shift+I sequential photo import & Reload', page, async () => {
        const { canvas, box } = await mountCraftAppAndWaitCanvas(page, 'lightcraft');
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(250);
        const shot1 = await canvas.screenshot();
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(400);
        const shot2 = await canvas.screenshot();
        assert.notEqual(Buffer.compare(shot1, shot2), 0, 'Expected LightCraft ArrowRight filmstrip navigation to update canvas');

        await openFromCloudBridgeShortcut(page, 'sample.jpg', 8000, 'Control+Shift+I');
        await page.waitForTimeout(900);
        const shotImport1 = await canvas.screenshot();
        assert.notEqual(Buffer.compare(shot2, shotImport1), 0, 'Expected first LightCraft Ctrl+Shift+I import to update catalog');
        await openFromCloudBridgeShortcut(page, 'sample.png', 8000, 'Control+Shift+I');
        await page.waitForTimeout(900);
        const shotImport2 = await canvas.screenshot();
        assert.notEqual(Buffer.compare(shotImport1, shotImport2), 0, 'Expected second LightCraft Ctrl+Shift+I import to update active view');

        await page.locator('#craftReloadBtn').click();
        await page.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 90000 });
        await page.frameLocator('#craftFrame').locator('canvas#lightcraft_canvas, canvas').first().waitFor({ state: 'visible', timeout: 25000 });
        return 'catalog, filmstrip ArrowRight, dual Ctrl+Shift+I import & reload responsive';
      });

      await runCase('07b lightcraft :: Quick Export JPEG & Save Both local JPEG header verify + Cloud save', page, async () => {
        if (!page.url().includes('/tools/lightcraft')) {
          const { box } = await mountCraftAppAndWaitCanvas(page, 'lightcraft');
          await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
          await page.keyboard.press('Escape');
          await openFromCloudBridgeShortcut(page, 'sample.jpg', 8000, 'Control+Shift+I');
          await page.waitForTimeout(900);
        }
        const quickExport = page.locator('#craftQuickExportBtn');
        await quickExport.waitFor({ state: 'visible', timeout: 8000 });
        await quickExport.click({ timeout: 10000 });
        const backdrop = page.locator('#craftCloudModalBackdrop');
        await backdrop.waitFor({ state: 'visible', timeout: 60000 });
        const exportTag = `qa_light_${Date.now()}.jpg`;
        await backdrop.locator('#craftSaveFilename').fill(exportTag);
        const dlJpg = await captureDownloadBytes(page, () => backdrop.locator('#craftSaveBothBtn').click(), path.join(artifactDir, 'downloads_craft_light'), 30000);
        await backdrop.waitFor({ state: 'hidden', timeout: 30000 });
        assert.ok(dlJpg.bytes[0] === 0xff && dlJpg.bytes[1] === 0xd8 && dlJpg.bytes[2] === 0xff, 'Expected valid exported JPEG magic');
        assert.ok(dlJpg.size > 2000, `Expected real exported JPEG bytes, got ${dlJpg.size}B`);
        const cloudJpg = await fetchCloudSavedFileBytes(page, exportTag);
        assert.ok(cloudJpg[0] === 0xff && cloudJpg[1] === 0xd8 && cloudJpg[2] === 0xff && cloudJpg.length === dlJpg.size, 'Cloud-saved LightCraft JPEG bytes mismatch local copy');
        return `Quick Export JPEG=${dlJpg.size}B + Cloud copy verified`;
      });
    }

    if (shouldRun('08 vectorcraft')) {
      await runCase('08 vectorcraft :: Open sample.svg, Save .vectorcraft, Open-Replace sample_b.svg -> reopen archive', page, async () => {
        const { canvas, box, pngBefore } = await mountCraftAppAndWaitCanvas(page, 'vectorcraft');
        await clickAndDragCanvas(page, box, 140, 90);
        await page.waitForTimeout(300);

        await openFromCloudBridgeShortcut(page, 'sample.svg');
        await page.waitForTimeout(800);
        const pngLoadedA = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngBefore, pngLoadedA), 0);

        const tag = `qa_vector_${Date.now()}.vectorcraft`;
        await page.keyboard.press('Control+s');
        await page.waitForTimeout(400);
        await page.keyboard.press('Enter');
        await saveViaCloudBridgeModal(page, tag);
        const savedVecBytes = await fetchCloudSavedFileBytes(page, tag);
        assert.ok(savedVecBytes.length > 100, `Expected non-empty saved .vectorcraft in Cloud Drive, got ${savedVecBytes.length}B`);

        await openFromCloudBridgeShortcut(page, 'sample_b.svg');
        await page.waitForTimeout(800);
        const pngLoadedB = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngLoadedA, pngLoadedB), 0, 'sample_b.svg did not replace sample.svg');

        await openFromCloudBridgeShortcut(page, tag);
        await page.waitForTimeout(600);
        const shotReopened = await canvas.screenshot();
        assert.ok(shotReopened.length > 500);
        assert.notEqual(Buffer.compare(pngLoadedB, shotReopened), 0, 'Saved .vectorcraft did not replace open sample_b.svg');
        return `sample.svg -> ${tag} -> sample_b.svg -> ${tag} open-replace clean`;
      });
    }

    if (shouldRun('09 figcraft')) {
      await runCase('09 figcraft :: Rect/Ellipse/Save, Ctrl+N new doc + draw, Ctrl+O Open-Replace & Reload', page, async () => {
        const { canvas, box, pngBefore } = await mountCraftAppAndWaitCanvas(page, 'figcraft');
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await page.keyboard.press('f');
        await clickAndDragCanvas(page, box, 180, 120);
        await page.keyboard.press('r');
        await clickAndDragCanvas(page, box, 100, 70);
        await page.keyboard.press('o');
        await clickAndDragCanvas(page, box, -80, 70);
        await page.keyboard.press('Control+z');
        await page.waitForTimeout(350);
        const pngA = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngBefore, pngA), 0);

        const tag = `qa_fig_${Date.now()}.figcraft`;
        await saveViaCloudBridgeShortcut(page, tag);
        const savedFigBytes = await fetchCloudSavedFileBytes(page, tag);
        assert.ok(savedFigBytes.length > 100, `Expected non-empty saved .figcraft in Cloud Drive, got ${savedFigBytes.length}B`);
        await page.keyboard.press('Control+n');
        await page.waitForTimeout(500);
        await page.keyboard.press('o');
        await clickAndDragCanvas(page, box, -160, 110);
        await page.waitForTimeout(350);
        const pngB = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngA, pngB), 0);

        await openFromCloudBridgeShortcut(page, tag);
        await page.waitForTimeout(600);
        const pngRestored = await canvas.screenshot();
        assert.notEqual(Buffer.compare(pngB, pngRestored), 0, 'Open-Replace did not restore saved .figcraft over doc B');

        await page.locator('#craftReloadBtn').click();
        await page.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 90000 });
        await page.frameLocator('#craftFrame').locator('canvas#figcraft_canvas, canvas').first().waitFor({ state: 'visible', timeout: 25000 });
        return `draw + save ${tag} + Ctrl+N B -> Ctrl+O Open-Replace + reload clean`;
      });
    }

    if (shouldRun('10 filmcraft')) {
      await runCase('10 filmcraft :: Space playback, ArrowRight scrub, Ctrl+S Save & Ctrl+O Open-Replace snapshot delta', page, async () => {
        const { canvas, box } = await mountCraftAppAndWaitCanvas(page, 'filmcraft');
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await page.keyboard.press('Space');
        await page.waitForTimeout(450);
        await page.keyboard.press('Space');
        await page.keyboard.press('ArrowRight');
        await clickAndDragCanvas(page, box, 100, 0);

        const tag = `qa_film_${Date.now()}.fcproj`;
        await saveViaCloudBridgeShortcut(page, tag);
        const savedFilmBytes = await fetchCloudSavedFileBytes(page, tag);
        assert.ok(savedFilmBytes.length > 100, `Expected non-empty saved .fcproj in Cloud Drive, got ${savedFilmBytes.length}B`);
        const shotSaved = await canvas.screenshot();
        await page.keyboard.press('Space');
        await page.waitForTimeout(1100);
        await page.keyboard.press('Space');
        await page.waitForTimeout(200);
        const shotDirty = await canvas.screenshot();
        assert.notEqual(Buffer.compare(shotSaved, shotDirty), 0, 'Expected Space playback to advance playhead before Open-Replace');

        await openFromCloudBridgeShortcut(page, tag);
        await page.waitForTimeout(600);
        const shotRestored = await canvas.screenshot();
        assert.ok(shotRestored.length > 500);
        assert.notEqual(Buffer.compare(shotDirty, shotRestored), 0, 'Open-Replace did not restore saved FilmCraft playhead/state');
        return `playback/scrub + saved & open-replaced ${tag} (canvas restored)`;
      });
    }

    if (shouldRun('11 effectcraft')) {
      await runCase('11 effectcraft :: File Save As -> Cloud, Ctrl+Alt+N New Project & Ctrl+O Open-Replace + Reload', page, async () => {
        const { canvas, box } = await mountCraftAppAndWaitCanvas(page, 'effectcraft', 'canvas');
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await page.keyboard.press('Space');
        await page.waitForTimeout(350);
        await page.keyboard.press('Space');
        await clickAndDragCanvas(page, box, 120, 70);
        await page.waitForTimeout(300);

        const tag = `qa_effect_${Date.now()}.ecproj`;
        const dialogHandler = async (d) => {
          await d.accept(tag).catch(() => {});
        };
        page.on('dialog', dialogHandler);
        try {
          await page.mouse.click(box.x + 20, box.y + 12);
          await page.waitForTimeout(300);
          await page.mouse.move(box.x + 80, box.y + 208);
          await page.waitForTimeout(300);
          await page.mouse.click(box.x + 360, box.y + 212);
          await saveViaCloudBridgeModal(page, tag, 15000, 30000);
          const savedEffectBytes = await fetchCloudSavedFileBytes(page, tag);
          assert.ok(savedEffectBytes.length > 100, `Expected non-empty saved .ecproj in Cloud Drive, got ${savedEffectBytes.length}B`);

          await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
          await page.keyboard.press('Control+Alt+n');
          await page.waitForTimeout(700);
          const shotBlank = await canvas.screenshot();

          await openFromCloudBridgeShortcut(page, tag);
          await page.waitForTimeout(800);
          const shotRestored = await canvas.screenshot();
          assert.notEqual(Buffer.compare(shotBlank, shotRestored), 0, 'Open-Replace did not restore EffectCraft project over new blank project');
        } finally {
          page.off('dialog', dialogHandler);
        }

        await page.locator('#craftReloadBtn').click();
        await page.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 90000 });
        await page.frameLocator('#craftFrame').locator('canvas').first().waitFor({ state: 'visible', timeout: 25000 });
        return `File->Save As ${tag} + New Project -> Ctrl+O Open-Replace + reload verified`;
      });
    }

    if (shouldRun('12 soundcraft')) {
      await runCase('12 soundcraft :: playback, Save Session As -> Cloud, Close/New Session -> Ctrl+O Open-Replace + Reload', page, async () => {
        const { canvas, box } = await mountCraftAppAndWaitCanvas(page, 'soundcraft');
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
        await page.keyboard.press('Space');
        await page.waitForTimeout(450);
        await page.keyboard.press('Space');
        await page.keyboard.press('Tab');
        await page.waitForTimeout(250);
        const shotSession = await canvas.screenshot();
        assert.ok(shotSession.length > 500);

        const tag = `qa_sound_${Date.now()}.scraftz`;
        await page.keyboard.press('Control+Shift+S');
        await page.waitForTimeout(400);
        await page.mouse.click(box.x + box.width * 0.433, box.y + box.height * 0.445);
        await saveViaCloudBridgeModal(page, tag, 45000, 180000);
        const savedSound = await fetchCloudSavedFileSummary(page, tag, 64);
        assert.ok(
          savedSound.reportedSize > 100 &&
            savedSound.actualBytes === savedSound.reportedSize &&
            savedSound.head[0] === 0x50 &&
            savedSound.head[1] === 0x4b,
          `Expected valid non-empty .scraftz ZIP in Cloud Drive, got ${JSON.stringify({ reportedSize: savedSound.reportedSize, actualBytes: savedSound.actualBytes })}`
        );

        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
        await page.keyboard.press('Control+Shift+W');
        await page.waitForTimeout(700);
        const shotClosed = await canvas.screenshot();
        assert.notEqual(Buffer.compare(shotSession, shotClosed), 0, 'Expected Close Session to clear Midnight Groove before Open-Replace');

        await openFromCloudBridgeShortcut(page, tag, 8000, 'Control+o', 180000);
        await page.waitForTimeout(1500);
        const shotRestored = await canvas.screenshot();
        assert.notEqual(Buffer.compare(shotClosed, shotRestored), 0, 'Open-Replace did not restore SoundCraft .scraftz over closed session');

        await page.locator('#craftReloadBtn').click();
        await page.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 90000 });
        await page.frameLocator('#craftFrame').locator('canvas#soundcraft_canvas, canvas').first().waitFor({ state: 'visible', timeout: 25000 });
        return `Save Session As ${tag} + Close -> Ctrl+O Open-Replace + reload verified`;
      });
    }

    if (shouldRun('13 guest-isolation') || shouldRun('13 craft-isolation')) {
      const guestContext = await createCleanContext(browser, baseURL);
      const guestPage = await guestContext.newPage();
      try {
        await runCase('13 craft-isolation :: Guest local download & real OPFS/IndexedDB/localStorage + Save cancel AbortError isolation', guestPage, async () => {
          const { box } = await mountCraftAppAndWaitCanvas(guestPage, 'cadcraft');
          await guestPage.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
          await clickAndDragCanvas(guestPage, box, 120, 80);
          await guestPage.waitForTimeout(250);

          const tmpDl = path.join(artifactDir, 'downloads_craft_guest');
          const dl = await captureDownloadBytes(
            guestPage,
            () => guestPage.keyboard.press('Control+s'),
            tmpDl,
            15000
          );
          assert.ok(dl.size > 100 && dl.bytes.includes('SECTION') && dl.bytes.includes('ENTITIES'), `Expected valid Guest CAD DXF download, got ${dl.size}B`);
          assert.equal(await guestPage.locator('#craftCloudModalBackdrop').isVisible(), false);

          // Write real OPFS file, IndexedDB DB, and app localStorage under Guest /apps/wordcraft/
          await guestPage.goto('/apps/wordcraft/', { waitUntil: 'domcontentloaded' });
          await guestPage.waitForTimeout(250);
          await guestPage.evaluate(async () => {
            const root = await navigator.storage.getDirectory();
            const fh = await root.getFileHandle('qa_guest_marker.txt', { create: true });
            const w = await fh.createWritable();
            await w.write('guest-opfs-secret');
            await w.close();
            await new Promise((res, rej) => {
              const req = indexedDB.open('qa_idb_guest', 1);
              req.onsuccess = () => { req.result.close(); res(); };
              req.onerror = () => rej(req.error);
            });
            localStorage.setItem('qa_app_pref', 'guest_theme');
          });

          // Sign into Account A on cadcraft -> verify Auth u_<id> namespace + cancelled Save throws AbortError
          await guestPage.goto('/tools/cadcraft.html', { waitUntil: 'domcontentloaded' });
          await guestPage.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 60000 });
          await guestPage.locator('#craftCloudActions button[data-cloud-action="open-login"]').click();
          const backdrop = guestPage.locator('#craftCloudModalBackdrop');
          await backdrop.waitFor({ state: 'visible', timeout: 8000 });
          await backdrop.locator('#craftAuthEmail').fill(activeCreds.email);
          await backdrop.locator('#craftAuthPassword').fill(activeCreds.password);
          await backdrop.locator('#craftAuthSubmitBtn').click();
          await backdrop.waitFor({ state: 'hidden', timeout: 15000 });
          await guestPage.locator('#craftCloudActions button[data-cloud-action="open-drive"]').waitFor({ state: 'visible', timeout: 10000 });
          await guestPage.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 90000 });
          await guestPage.frameLocator('#craftFrame').locator('canvas#cadcraft_canvas, canvas').first().waitFor({ state: 'visible', timeout: 25000 });

          // Trigger Ctrl+S under Account A -> cancel via Escape -> confirm modal closes without saving/downloading
          const cadFrame = guestPage.frameLocator('#craftFrame').locator('canvas#cadcraft_canvas, canvas').first();
          await cadFrame.click();
          await guestPage.keyboard.press('Control+s');
          await backdrop.waitFor({ state: 'visible', timeout: 10000 });
          await guestPage.keyboard.press('Escape');
          await backdrop.waitFor({ state: 'hidden', timeout: 8000 });

          // Also verify WordCraft under Account A handles cancelled Ctrl+S (AbortError) without breaking subsequent typing
          await mountCraftAppAndWaitCanvas(guestPage, 'wordcraft');
          const wcCanvas = guestPage.frameLocator('#craftFrame').locator('canvas#wordcraft_canvas, canvas').first();
          const wcBox = await wcCanvas.boundingBox();
          await guestPage.mouse.click(wcBox.x + wcBox.width * 0.225, wcBox.y + wcBox.height * 0.28);
          await guestPage.waitForTimeout(450);
          await guestPage.mouse.click(wcBox.x + wcBox.width * 0.5, wcBox.y + wcBox.height * 0.45);
          const wcDocBeforeAbort = await inspectCraftDocReadOnly(guestPage, 'wordcraft');
          const wcShotBeforeAbort = await wcCanvas.screenshot();
          await guestPage.keyboard.press('Control+s');
          await backdrop.waitFor({ state: 'visible', timeout: 10000 });
          await guestPage.keyboard.press('Escape');
          await backdrop.waitFor({ state: 'hidden', timeout: 8000 });
          await wcCanvas.click();
          await guestPage.keyboard.type('Still Alive After Abort');
          await guestPage.waitForTimeout(250);
          const wcShotAfterAbort = await wcCanvas.screenshot();
          const wcDocAfterAbort = await inspectCraftDocReadOnly(guestPage, 'wordcraft');
          assert.notEqual(Buffer.compare(wcShotBeforeAbort, wcShotAfterAbort), 0, 'Expected WordCraft canvas update after typing post-AbortError');
          assert.notEqual(JSON.stringify(wcDocBeforeAbort), JSON.stringify(wcDocAfterAbort), 'Expected WordCraft docInspect() delta after typing post-AbortError');

          // Check Account A /apps/wordcraft/ does NOT see Guest OPFS/IDB/localStorage markers, then write Account A markers
          await guestPage.goto('/apps/wordcraft/', { waitUntil: 'domcontentloaded' });
          await guestPage.waitForTimeout(250);
          const checkA = await guestPage.evaluate(async () => {
            const root = await navigator.storage.getDirectory();
            let hasGuestOpfs = false;
            try {
              await root.getFileHandle('qa_guest_marker.txt');
              hasGuestOpfs = true;
            } catch {}
            const dbs = await indexedDB.databases();
            const hasGuestIdb = dbs.some((d) => d.name === 'qa_idb_guest');
            const guestPref = localStorage.getItem('qa_app_pref');
            localStorage.setItem('qa_app_pref', 'userA_theme');
            const fh = await root.getFileHandle('qa_userA_marker.txt', { create: true });
            const w = await fh.createWritable();
            await w.write('userA-opfs-secret');
            await w.close();
            await new Promise((res, rej) => {
              const req = indexedDB.open('qa_idb_userA', 1);
              req.onsuccess = () => { req.result.close(); res(); };
              req.onerror = () => rej(req.error);
            });
            return { ns: window.__CRAFT_BRIDGE__?.namespace || '', hasGuestOpfs, hasGuestIdb, guestPref };
          });
          assert.ok(checkA.ns.startsWith('u_'), `Expected Auth A namespace u_*, got ${checkA.ns}`);
          assert.equal(checkA.hasGuestOpfs, false, 'Guest OPFS leaked into Auth Account A!');
          assert.equal(checkA.hasGuestIdb, false, 'Guest IndexedDB leaked into Auth Account A!');
          assert.equal(checkA.guestPref, null, 'Guest localStorage leaked into Auth Account A!');

          // Sign Out on guestPage -> Register fresh Account B inside the SAME BrowserContext -> confirm zero leak from Guest or Account A
          await guestPage.goto('/', { waitUntil: 'networkidle' });
          await guestPage.locator('#craftCloudBar button[data-cloud-action="logout"]').click();
          await guestPage.locator('#craftCloudBar button[data-cloud-action="open-register"]').click();
          await backdrop.waitFor({ state: 'visible', timeout: 8000 });
          await backdrop.locator('#craftAuthEmail').fill(`e2e_iso_b_${Date.now()}@example.com`);
          await backdrop.locator('#craftAuthPassword').fill('IsoPass2026!');
          await backdrop.locator('#craftAuthSubmitBtn').click();
          await backdrop.waitFor({ state: 'hidden', timeout: 15000 });

          await guestPage.goto('/apps/wordcraft/', { waitUntil: 'domcontentloaded' });
          await guestPage.waitForTimeout(250);
          const checkB = await guestPage.evaluate(async () => {
            const root = await navigator.storage.getDirectory();
            let seesGuest = false;
            let seesUserA = false;
            try { await root.getFileHandle('qa_guest_marker.txt'); seesGuest = true; } catch {}
            try { await root.getFileHandle('qa_userA_marker.txt'); seesUserA = true; } catch {}
            const dbNames = (await indexedDB.databases()).map((d) => d.name);
            const appPref = localStorage.getItem('qa_app_pref');
            return {
              ns: window.__CRAFT_BRIDGE__?.namespace || '',
              seesGuest,
              seesUserA,
              seesGuestIdb: dbNames.includes('qa_idb_guest'),
              seesUserAIdb: dbNames.includes('qa_idb_userA'),
              appPref,
            };
          });
          assert.ok(checkB.ns.startsWith('u_') && checkB.ns !== checkA.ns, 'Expected distinct Account B namespace');
          assert.equal(checkB.seesGuest, false, 'Guest OPFS leaked into Account B!');
          assert.equal(checkB.seesUserA, false, 'Account A OPFS leaked into Account B!');
          assert.equal(checkB.seesGuestIdb, false, 'Guest IDB leaked into Account B!');
          assert.equal(checkB.seesUserAIdb, false, 'Account A IDB leaked into Account B!');
          assert.equal(checkB.appPref, null, 'Account A/Guest localStorage leaked into Account B!');
          return `guest download=${dl.size}B + OPFS/IDB/localStorage isolation (A + B) verified`;
        });
      } finally {
        await guestContext.close();
      }
    }

    if (shouldRun('14 craft-standalone')) {
      const sPage = await context.newPage();
      try {
        await runCase('14 craft-standalone :: all 12 /apps/<slug>/ non-blank canvases, Auth/Guest OPFS & local save', sPage, async (mon) => {
          for (const slug of CRAFT_SLUGS) {
            const tab = await context.newPage();
            const tabMon = monitorSecondaryPage(tab, mon);
            try {
              await tab.goto(`/apps/${slug}/`, { waitUntil: 'domcontentloaded' });
              const sel = slug === 'pdfcraft' ? 'canvas#pdfcraft' : slug === 'effectcraft' ? 'canvas' : `canvas#${slug}_canvas, canvas`;
              await waitStandaloneWasmRendered(tab, sel);
              const canvas = tab.locator(sel).first();
              const box = await canvas.boundingBox();
              assert.ok(box && box.width >= 200 && box.height >= 150, `Standalone /apps/${slug}/ canvas too small`);
              const shot = await canvas.screenshot();
              assert.ok(shot.length > 1500, `Standalone /apps/${slug}/ canvas rendered suspiciously empty screenshot (${shot.length}B)`);
            } catch (err) {
              throw new Error(`Standalone /apps/${slug}/ failed: ${err.message}`);
            } finally {
              tabMon.flushAndDetach();
              await tab.close();
            }
          }

          // Verify direct standalone /apps/cadcraft/ runs under Auth u_<id> namespace and falls back cleanly to local download when outside parent shell
          await sPage.goto('/apps/cadcraft/', { waitUntil: 'domcontentloaded' });
          await waitStandaloneWasmRendered(sPage, 'canvas#cadcraft_canvas, canvas');
          const cadCanvas = sPage.locator('canvas#cadcraft_canvas, canvas').first();
          const authNs = await sPage.evaluate(() => window.__CRAFT_BRIDGE__?.namespace || '');
          assert.ok(authNs.startsWith('u_'), `Expected Auth standalone namespace u_*, got "${authNs}"`);
          const cadBox = await cadCanvas.boundingBox();
          await sPage.mouse.click(cadBox.x + cadBox.width * 0.5, cadBox.y + cadBox.height * 0.5);
          await clickAndDragCanvas(sPage, cadBox, 90, 60);
          await sPage.waitForTimeout(250);
          const authStandaloneDl = await captureDownloadBytes(sPage, () => sPage.keyboard.press('Control+s'), path.join(artifactDir, 'dl_standalone_auth'), 15000);
          assert.ok(authStandaloneDl.size > 100 && authStandaloneDl.bytes.includes('SECTION') && authStandaloneDl.bytes.includes('ENTITIES'), 'Expected valid Auth standalone DXF');

          // Verify clean Guest standalone /apps/cadcraft/ gets guest namespace & local export
          const gCtx = await createCleanContext(browser, baseURL);
          const gPage = await gCtx.newPage();
          const gMon = monitorSecondaryPage(gPage, mon);
          try {
            await gPage.goto('/apps/cadcraft/', { waitUntil: 'domcontentloaded' });
            await waitStandaloneWasmRendered(gPage, 'canvas#cadcraft_canvas, canvas');
            const gCanvas = gPage.locator('canvas#cadcraft_canvas, canvas').first();
            const guestNs = await gPage.evaluate(() => window.__CRAFT_BRIDGE__?.namespace || '');
            assert.equal(guestNs, 'guest');
            const gBox = await gCanvas.boundingBox();
            await gPage.mouse.click(gBox.x + gBox.width * 0.5, gBox.y + gBox.height * 0.5);
            await clickAndDragCanvas(gPage, gBox, 80, 40);
            await gPage.waitForTimeout(250);
            const guestStandaloneDl = await captureDownloadBytes(gPage, () => gPage.keyboard.press('Control+s'), path.join(artifactDir, 'dl_standalone_guest'), 15000);
            assert.ok(guestStandaloneDl.size > 100 && guestStandaloneDl.bytes.includes('SECTION') && guestStandaloneDl.bytes.includes('ENTITIES'), 'Expected valid Guest standalone DXF');
          } finally {
            gMon.flushAndDetach();
            await gCtx.close();
          }
          return `all 12 /apps/<slug>/ WASM mounted + standalone Auth (${authNs}) & Guest download verified`;
        });
      } finally {
        await sPage.close().catch(() => {});
      }
    }

    if (shouldRun('15 craft-wrapper-states')) {
      const wPage = await context.newPage();
      try {
        await runCase(
          '15 craft-wrapper-states :: prod-friendly #craftErrorState on 404/abort, Retry Open, chunked Recovery & CSS Fullscreen exit',
          wPage,
          async (mon) => {
          const block404 = (route) => route.fulfill({ status: 404, body: 'Not Found' });
          await wPage.route('**/apps/cadcraft/index.html', block404);
          try {
            await wPage.goto('/tools/cadcraft.html', { waitUntil: 'domcontentloaded' });
            await wPage.locator('#craftErrorState').waitFor({ state: 'visible', timeout: 15000 });
            const errTxt404 = await wPage.locator('#craftErrorMessage').innerText();
            assert.match(errTxt404, /HTTP 404/);
            assert.equal(/npm run craft:preview/.test(errTxt404), false, 'Dev CLI leaked in live prod error message!');
          } finally {
            await wPage.unroute('**/apps/cadcraft/index.html', block404);
          }

          const blockAbort = (route) => route.abort('failed');
          await wPage.route('**/apps/cadcraft/index.html', blockAbort);
          try {
            await wPage.locator('#craftRetryBtn').click();
            await wPage.locator('#craftErrorState').waitFor({ state: 'visible', timeout: 15000 });
            assert.match(await wPage.locator('#craftErrorMessage').innerText(), /Unable to reach/i);
          } finally {
            await wPage.unroute('**/apps/cadcraft/index.html', blockAbort);
          }

          await wPage.locator('#craftRetryBtn').click();
          await wPage.locator('#craftErrorState').waitFor({ state: 'hidden', timeout: 15000 });
          await wPage.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 90000 });
          await wPage.frameLocator('#craftFrame').locator('canvas#cadcraft_canvas, canvas').first().waitFor({ state: 'visible', timeout: 25000 });

          // Verify Cloud Chooser Retry Open recovery when /api/cloud/files/:id/content aborts transiently
          await wPage.frameLocator('#craftFrame').locator('canvas').first().click();
          await wPage.keyboard.press('Control+o');
          const retryBackdrop = wPage.locator('#craftCloudModalBackdrop');
          await retryBackdrop.waitFor({ state: 'visible', timeout: 8000 });
          await retryBackdrop.locator('[data-filter-tab="all"]').click();
          await retryBackdrop.locator('#craftChooserSearch').fill('e2e_square.dxf');
          const dxfRow = retryBackdrop.locator('.craft-cloud-file-row:has-text("e2e_square.dxf")').first();
          await dxfRow.waitFor({ state: 'visible', timeout: 10000 });
          const failContentOnce = (route) => route.abort('failed');
          await wPage.route('**/api/cloud/files/*/content', failContentOnce);
          try {
            await dxfRow.locator('button[data-open-cloud-id]').click();
            await retryBackdrop.locator('#craftChooserAlert:not([hidden])').waitFor({ state: 'visible', timeout: 8000 });
            await dxfRow.locator('button[data-open-cloud-id]:has-text("Retry Open")').waitFor({ state: 'visible', timeout: 5000 });
          } finally {
            await wPage.unroute('**/api/cloud/files/*/content', failContentOnce);
          }
          await dxfRow.locator('button[data-open-cloud-id]:has-text("Retry Open")').click();
          await retryBackdrop.waitFor({ state: 'hidden', timeout: 15000 });

          // Also verify CSS-fallback fullscreen mode renders #craftExitFullscreenBtn and Escape inside iframe exits it cleanly
          await wPage.evaluate(() => {
            const shell = document.getElementById('craftShell');
            if (shell) shell.requestFullscreen = () => Promise.reject(new Error('Blocked fullscreen policy'));
          });
          await wPage.locator('#craftFullscreenBtn').click();
          await wPage.locator('#craftExitFullscreenBtn').waitFor({ state: 'visible', timeout: 5000 });
          assert.equal(await wPage.locator('#craftFullscreenBtn').getAttribute('aria-pressed'), 'true');
          // Test Escape key sent from inside the focused iframe exits CSS fallback fullscreen
          await wPage.frameLocator('#craftFrame').locator('canvas').first().click();
          await wPage.keyboard.press('Escape');
          await wPage.locator('#craftExitFullscreenBtn').waitFor({ state: 'hidden', timeout: 5000 });
          assert.equal(await wPage.locator('#craftFullscreenBtn').getAttribute('aria-pressed'), 'false');

          // Verify Open Tab link navigates to standalone /apps/cadcraft/
          const openTabHref = await wPage.locator('a:has-text("Open Tab")').getAttribute('href');
          assert.match(openTabHref || '', /apps\/cadcraft/);

          // Test chunked .part-00 failure on effectcraft in a clean context (no cached SW chunks) reveals internal error & Reload recovers cleanly
          const chunkCtx = await createCleanContext(browser, baseURL);
          const chunkPage = await chunkCtx.newPage();
          const chunkMon = monitorSecondaryPage(chunkPage, mon, {
            allowHttpStatuses: [404],
            allowPageErrors: [/Failed loading WASM chunk \(404\):.*effectcraft_web_bg\.wasm\.part-00/],
          });
          try {
            const failChunkRoute = (route) => route.fulfill({ status: 404, body: 'Missing chunk' });
            await chunkPage.route('**/apps/effectcraft/*.part-00', failChunkRoute);
            try {
              await chunkPage.goto('/tools/effectcraft.html', { waitUntil: 'domcontentloaded' });
              await chunkPage.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 30000 });
              const errStatus = chunkPage.frameLocator('#craftFrame').locator('#status.err');
              await errStatus.waitFor({ state: 'visible', timeout: 15000 });
              const errText = await errStatus.innerText();
              assert.match(errText, /EffectCraft failed to start/i);
              assert.match(errText, /404|Missing|chunk|HTTP/i);
              assert.ok(chunkMon.telemetry.ignoredPageErrors.length >= 1, 'Expected upstream throw on 404 chunk');
            } finally {
              await chunkPage.unroute('**/apps/effectcraft/*.part-00', failChunkRoute);
            }
            await chunkPage.locator('#craftReloadBtn').click();
            await chunkPage.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 90000 });
            const recoveredCanvas = chunkPage.frameLocator('#craftFrame').locator('canvas').first();
            await recoveredCanvas.waitFor({ state: 'visible', timeout: 25000 });
            const recoveredBox = await recoveredCanvas.boundingBox();
            assert.ok(recoveredBox && recoveredBox.width >= 200 && recoveredBox.height >= 150, 'EffectCraft canvas failed to recover after Reload');
          } finally {
            chunkMon.flushAndDetach();
            await chunkCtx.close();
          }
          return 'HTTP 404/abort + Retry Open + chunked .part-00 clean-context recovery + iframe Escape CSS Fullscreen verified';
          },
          { allowHttpStatuses: [404], allowConsoleErrors: true, allowRequestFailureUrls: ['/apps/cadcraft/index.html', '/api/cloud/files/'] }
        );
      } finally {
        await wPage.close();
      }
    }
  } finally {
    await cleanupAllCloudDriveAssets(page).catch((e) => {
      console.warn('Warning: failed cleaning up E2E Cloud Drive assets:', e.message);
    });
    await context.close();
  }

  return { results };
}
