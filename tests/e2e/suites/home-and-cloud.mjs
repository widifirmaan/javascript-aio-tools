/**
 * Real-Chrome GUI E2E suite for Homepage, Navigation, Filters, Scroll-Top, Responsive Mobile Layout,
 * Auth (Negative validation, Register, Duplicate email, Wrong password, Sign-In, Sign-Out),
 * Multi-Tab Session Sync, User A vs User B Cross-Account Isolation, Cloud Conflict Resolution
 * (`keep_both` / `replace` / Save Both / Save to Device), and full Cloud Drive CRUD + Download.
 */

import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  ROOT,
  createCleanContext,
  createSuiteRunner,
  captureDownloadBytes,
  buildSampleTextFile,
  ensureDir,
  monitorSecondaryPage,
} from '../helpers/chrome-runner.mjs';

export async function runHomeAndCloudSuite(browser, baseURL, artifactDir, options = {}) {
  const { runCase, results } = createSuiteRunner('HomeAndCloud', artifactDir);
  const filterRe = options && options.filter ? new RegExp(options.filter, 'i') : null;
  const shouldRun = (label) => !filterRe || filterRe.test(label);
  const context = await createCleanContext(browser, baseURL);
  const page = await context.newPage();

  const uniqueSuffix = `${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const testEmail = `e2e_qa_${uniqueSuffix}@example.com`;
  const testEmailB = `e2e_qab_${uniqueSuffix}@example.com`;
  const testPass = 'ValidPass2026!';
  let accountARegistered = false;
  const ensureSignedInHome = async () => {
    await page.goto('/', { waitUntil: 'networkidle' });
    const driveBtn = page.locator('#craftCloudBar button[data-cloud-action="open-drive"]');
    if (await driveBtn.isVisible()) return;
    if (!accountARegistered) {
      await page.locator('#craftCloudBar button[data-cloud-action="open-register"]').click();
      const backdrop = page.locator('#craftCloudModalBackdrop');
      await backdrop.waitFor({ state: 'visible', timeout: 10000 });
      await backdrop.locator('#craftAuthName').fill('QA Tester A');
      await backdrop.locator('#craftAuthEmail').fill(testEmail);
      await backdrop.locator('#craftAuthPassword').fill(testPass);
      await backdrop.locator('#craftAuthSubmitBtn').click();
      await backdrop.waitFor({ state: 'hidden', timeout: 15000 });
      accountARegistered = true;
    } else {
      await page.locator('#craftCloudBar button[data-cloud-action="open-login"]').click();
      const backdrop = page.locator('#craftCloudModalBackdrop');
      await backdrop.waitFor({ state: 'visible', timeout: 10000 });
      await backdrop.locator('#craftAuthEmail').fill(testEmail);
      await backdrop.locator('#craftAuthPassword').fill(testPass);
      await backdrop.locator('#craftAuthSubmitBtn').click();
      await backdrop.waitFor({ state: 'hidden', timeout: 15000 });
    }
    await driveBtn.waitFor({ state: 'visible', timeout: 10000 });
  };
  const ensureUserAPrivateUploaded = async () => {
    await ensureSignedInHome();
    if (userAFileId) return userAFileId;
    await page.locator('#craftCloudBar button[data-cloud-action="open-drive"]').click();
    const backdrop = page.locator('#craftCloudModalBackdrop');
    await backdrop.waitFor({ state: 'visible', timeout: 10000 });
    await backdrop.locator('#craftDriveList').waitFor({ state: 'visible', timeout: 10000 });
    const privBase = path.basename(userAOnlyPath);
    const existingRow = backdrop.locator(`.craft-cloud-file-row:has-text("${privBase}")`).first();
    if ((await existingRow.count()) === 0) {
      await backdrop.locator('#craftDriveUploadInput').setInputFiles(userAOnlyPath);
      await existingRow.waitFor({ state: 'visible', timeout: 20000 });
    }
    userAFileId = await existingRow.locator('[data-rename-id]').getAttribute('data-rename-id');
    assert.ok(userAFileId && userAFileId.length > 5, 'Failed to ensure Account A private file');
    await backdrop.locator('[data-modal-close]').first().click();
    await backdrop.waitFor({ state: 'hidden', timeout: 8000 });
    return userAFileId;
  };
  const tmpFixtureDir = path.join(artifactDir, 'fixtures');
  const tmpDlDir = path.join(artifactDir, 'downloads_home');
  const payloadContent = `Cloud Drive E2E Verification Payload ${uniqueSuffix}\nLine 2`;
  const uploadSamplePath = buildSampleTextFile(
    tmpFixtureDir,
    `cloud_note_${uniqueSuffix}.txt`,
    payloadContent
  );
  const userAOnlyPath = buildSampleTextFile(
    tmpFixtureDir,
    `userA_private_${uniqueSuffix}.txt`,
    `Private data for User A ${uniqueSuffix}`
  );
  let userAFileId = null;

  try {
    if (shouldRun('01 home')) {
      await runCase('01 home :: 35 tools, SEO tags, hash scroll, scroll-top, filter tabs & real card click', page, async () => {
        await page.goto('/', { waitUntil: 'networkidle' });
        const cardCount = await page.locator('#tool-grid > div').count();
        assert.equal(cardCount, 35, `Expected 35 tool cards, found ${cardCount}`);

        const seo = await page.evaluate(() => ({
          title: document.title.trim(),
          desc: document.querySelector('meta[name="description"]')?.getAttribute('content') || '',
          canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
          ogTitle: document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '',
          twCard: document.querySelector('meta[name="twitter:card"]')?.getAttribute('content') || '',
        }));
        assert.ok(seo.title.length > 10 && seo.desc.length > 20, `Missing homepage meta: ${JSON.stringify(seo)}`);
        assert.match(seo.canonical, /^https:\/\/tools\.widifirmaan\.web\.id\/?$/);
        assert.ok(seo.ogTitle.length > 5 && seo.twCard.length > 0, `Missing OG/Twitter tags: ${JSON.stringify(seo)}`);

        const hrefs = await page.locator('#tool-grid a.stretched-link').evaluateAll((els) => els.map((a) => a.getAttribute('href')));
        assert.equal(hrefs.length, 35);
        assert.ok(hrefs.every((h) => /^tools\/[a-z0-9-]+\.html$/i.test(h)), 'Invalid tool card link href found');
        assert.ok(await page.locator('#footer').isVisible(), 'Expected footer visible');
        const brokenImgs = await page.evaluate(() =>
          Array.from(document.images).filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.src)
        );
        assert.deepEqual(brokenImgs, [], `Broken images on homepage: ${brokenImgs.join(', ')}`);

        // Verify #scroll-top starts inactive at scrollY=0, activates after scrolling down, and resets to top
        assert.equal(await page.locator('#scroll-top').evaluate((el) => el.classList.contains('active')), false);
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await page.waitForFunction(() => {
          const el = document.getElementById('scroll-top');
          return Boolean(el && el.classList.contains('active'));
        }, null, { timeout: 5000 });
        await page.locator('#scroll-top').click();
        await page.waitForFunction(() => window.scrollY < 50, null, { timeout: 5000 });
        const y = await page.evaluate(() => window.scrollY);
        assert.ok(y < 50, `Expected #scroll-top to return near top, got scrollY=${y}`);

        const cases = [
          { filter: 'utilities', expectedVisible: 23 },
          { filter: 'graphics', expectedVisible: 4 },
          { filter: 'media', expectedVisible: 3 },
          { filter: 'office', expectedVisible: 5 },
          { filter: 'all', expectedVisible: 35 },
        ];

        for (const tc of cases) {
          const btn = page.locator(`#tool-filter-bar button[data-filter="${tc.filter}"]`);
          await btn.click();
          assert.equal(await btn.getAttribute('aria-pressed'), 'true');
          const inactivePressed = await page
            .locator(`#tool-filter-bar button[data-filter]:not([data-filter="${tc.filter}"])`)
            .evaluateAll((els) => els.map((el) => el.getAttribute('aria-pressed')));
          assert.ok(inactivePressed.every((v) => v === 'false'), `Expected inactive tabs aria-pressed="false": ${inactivePressed}`);

          const visibleCats = await page.locator('#tool-grid > div:not(.d-none)').evaluateAll((els) =>
            els.map((el) => el.dataset.category || 'utilities')
          );
          assert.equal(visibleCats.length, tc.expectedVisible, `Filter ${tc.filter} expected ${tc.expectedVisible}, got ${visibleCats.length}`);
          if (tc.filter !== 'all') {
            assert.ok(visibleCats.every((c) => c === tc.filter), `Filter ${tc.filter} showed mismatched categories: ${visibleCats.join(',')}`);
            assert.equal(await page.locator('#tool-grid > div.d-none').first().isVisible(), false);
          }
        }

        // Verify direct hash load scrolls cleanly and real card click navigates
        await page.goto('/#footer', { waitUntil: 'networkidle' });
        await page.waitForFunction(() => window.scrollY > 100, null, { timeout: 5000 });
        await page.locator('#tool-grid a[href="tools/calculator.html"]').click();
        await page.waitForURL(/\/tools\/calculator(?:\.html)?$/i, { timeout: 10000 });
        await page.goto('/', { waitUntil: 'networkidle' });
        return '35 cards/links + SEO + hash scroll + scroll-top + filter aria-pressed + card click OK';
      });
    }

    if (shouldRun('02 responsive')) {
      await runCase('02 responsive :: mobile viewport (390x844) & desktop (1440x900) have zero horizontal overflow', page, async () => {
        await page.goto('/', { waitUntil: 'networkidle' });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForFunction(() => window.innerWidth <= 390, null, { timeout: 5000 });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const mobile = await page.evaluate(() => ({
          scrollW: document.documentElement.scrollWidth,
          clientW: document.documentElement.clientWidth,
        }));
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.waitForFunction(() => window.innerWidth >= 1440, null, { timeout: 5000 });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const desktop = await page.evaluate(() => ({
          scrollW: document.documentElement.scrollWidth,
          clientW: document.documentElement.clientWidth,
        }));
        assert.ok(mobile.scrollW <= mobile.clientW + 2, `Mobile overflow: ${mobile.scrollW} > ${mobile.clientW}`);
        assert.ok(desktop.scrollW <= desktop.clientW + 2, `Desktop overflow: ${desktop.scrollW} > ${desktop.clientW}`);
        return `mobile ${mobile.scrollW}<=${mobile.clientW}, desktop ${desktop.scrollW}<=${desktop.clientW}`;
      });
    }

    if (shouldRun('03 auth-negative')) {
      await runCase('03 auth-negative :: short password, WAI-ARIA tabs & invalid login display clear UI alerts without 5xx', page, async () => {
        await page.goto('/', { waitUntil: 'networkidle' });
        await page.locator('#craftCloudBar button[data-cloud-action="open-register"]').click();
        const backdrop = page.locator('#craftCloudModalBackdrop');
        await backdrop.waitFor({ state: 'visible', timeout: 10000 });

        await backdrop.locator('#craftAuthEmail').fill(`bad_${uniqueSuffix}@example.com`);
        await backdrop.locator('#craftAuthPassword').fill('123');
        await backdrop.locator('#craftAuthSubmitBtn').click();
        await backdrop.locator('#craftAuthAlert:not([hidden])').waitFor({ state: 'visible', timeout: 10000 });
        assert.match(await backdrop.locator('#craftAuthAlert').innerText(), /between 8 and 256|8 char|at least 8/i);

        // Exercise real WAI-ARIA keyboard tablist navigation (Sign In <-> Create Account)
        await backdrop.locator('[data-auth-tab="register"]').focus();
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(
          () => document.activeElement?.getAttribute('data-auth-tab') === 'login' && document.activeElement?.getAttribute('aria-selected') === 'true',
          null,
          { timeout: 5000 }
        );
        assert.equal(await backdrop.locator('[data-auth-tab="register"]').getAttribute('aria-selected'), 'false');
        await page.keyboard.press('ArrowLeft');
        await page.waitForFunction(
          () => document.activeElement?.getAttribute('data-auth-tab') === 'register' && document.activeElement?.getAttribute('aria-selected') === 'true',
          null,
          { timeout: 5000 }
        );
        await backdrop.locator('[data-auth-tab="login"]').click();
        await backdrop.locator('#craftAuthEmail').fill(`no_such_user_${uniqueSuffix}@example.com`);
        await backdrop.locator('#craftAuthPassword').fill('WrongPassword99!');
        await backdrop.locator('#craftAuthSubmitBtn').click();
        await backdrop.locator('#craftAuthAlert:not([hidden])').waitFor({ state: 'visible', timeout: 10000 });
        assert.match(await backdrop.locator('#craftAuthAlert').innerText(), /invalid email or password/i);

        await backdrop.locator('[data-modal-close]').first().click();
        await backdrop.waitFor({ state: 'hidden', timeout: 8000 });
        return 'validation (8 chars), WAI-ARIA keyboard tabs & 401 alerts verified';
      });
    }

    if (shouldRun('04 auth-register')) {
      await runCase('04 auth-register :: create Account A, verify displayName+email, quota & session persistence across reload', page, async () => {
        await page.goto('/', { waitUntil: 'networkidle' });
        await page.locator('#craftCloudBar button[data-cloud-action="open-register"]').click();
        const backdrop = page.locator('#craftCloudModalBackdrop');
        await backdrop.waitFor({ state: 'visible', timeout: 10000 });
        await backdrop.locator('#craftAuthForm').waitFor({ state: 'visible', timeout: 10000 });

        const nameInput = backdrop.locator('#craftAuthName');
        await nameInput.waitFor({ state: 'visible', timeout: 5000 });
        await nameInput.fill('QA Tester A');
        await backdrop.locator('#craftAuthEmail').fill(testEmail);
        await backdrop.locator('#craftAuthPassword').fill(testPass);

        await backdrop.locator('#craftAuthSubmitBtn').click();
        await backdrop.waitFor({ state: 'hidden', timeout: 15000 });
        accountARegistered = true;

        await page.locator('#craftCloudBar button[data-cloud-action="open-drive"]').waitFor({ state: 'visible', timeout: 10000 });
        const barText = await page.locator('#craftCloudBar').innerText();
        assert.ok(barText.includes(testEmail) && barText.includes('QA Tester A'), `Expected email+displayName in bar, got: ${barText}`);
        assert.ok(barText.includes('512.0 MB') || barText.includes('512 MB'), `Expected quota display, got: ${barText}`);

        await page.reload({ waitUntil: 'networkidle' });
        await page.locator('#craftCloudBar button[data-cloud-action="open-drive"]').waitFor({ state: 'visible', timeout: 10000 });
        const reloadedBar = await page.locator('#craftCloudBar').innerText();
        assert.ok(reloadedBar.includes(testEmail) && reloadedBar.includes('QA Tester A'), 'Session did not persist across reload');
        return testEmail;
      });
    }

    if (shouldRun('05 cloud-drive')) {
      await runCase('05 cloud-drive :: All Apps tab, upload, search, XSS ?inline=1 sandbox, rename, 9MB R2 & delete=0B', page, async () => {
        await ensureSignedInHome();
        await page.locator('#craftCloudBar button[data-cloud-action="open-drive"]').click();
        const backdrop = page.locator('#craftCloudModalBackdrop');
        await backdrop.waitFor({ state: 'visible', timeout: 10000 });
        await backdrop.locator('#craftDriveList').waitFor({ state: 'visible', timeout: 10000 });
        assert.equal(await backdrop.locator('[data-drive-tab]').count(), 1);
        assert.equal(await backdrop.locator('[data-drive-tab="all"]').getAttribute('aria-selected'), 'true');

        // Homepage #craftDriveAppFilter filters to app='wordcraft' (empty) then back to 'all'
        const appFilterSel = backdrop.locator('#craftDriveAppFilter');
        await appFilterSel.waitFor({ state: 'visible', timeout: 5000 });
        await appFilterSel.selectOption('wordcraft');
        await backdrop.locator('#craftDriveList .craft-cloud-state').waitFor({ state: 'visible', timeout: 8000 });
        await appFilterSel.selectOption('all');

      // Test 0-byte empty file rejection
      const emptyPath = buildSampleTextFile(tmpFixtureDir, `empty_${uniqueSuffix}.txt`, '');
      await backdrop.locator('#craftDriveUploadInput').setInputFiles(emptyPath);
      await backdrop.locator('#craftDriveAlert:not([hidden])').waitFor({ state: 'visible', timeout: 8000 });
      assert.match(await backdrop.locator('#craftDriveAlert').innerText(), /0-byte|empty/i);

      // Test >512 MiB quota exceeded (413 rejected synchronously at multipart/init before chunk upload)
      ensureDir(tmpFixtureDir);
      const overQuotaPath = path.join(tmpFixtureDir, `over_quota_${uniqueSuffix}.bin`);
      fs.writeFileSync(overQuotaPath, '');
      fs.truncateSync(overQuotaPath, 513 * 1024 * 1024);
      await backdrop.locator('#craftDriveUploadInput').setInputFiles(overQuotaPath);
      await backdrop.locator('#craftDriveAlert:not([hidden])').waitFor({ state: 'visible', timeout: 10000 });
      assert.match(await backdrop.locator('#craftDriveAlert').innerText(), /quota|512 MB/i);
      fs.rmSync(overQuotaPath, { force: true });

      const baseName = path.basename(uploadSamplePath);
      await backdrop.locator('#craftDriveUploadInput').setInputFiles(uploadSamplePath);
      await backdrop.locator(`.craft-cloud-file-row:has-text("${baseName}")`).waitFor({ state: 'visible', timeout: 25000 });

      const searchInput = backdrop.locator('#craftDriveSearch');
      await searchInput.fill('definitely_missing_xyz_999');
      await backdrop.locator('#craftDriveList .craft-cloud-state').waitFor({ state: 'visible', timeout: 8000 });
      await page.waitForFunction(
        () => !document.querySelector('#craftDriveList .spinner-border') && !/loading/i.test(document.getElementById('craftDriveList')?.textContent || ''),
        null,
        { timeout: 8000 }
      );

      // Search matching substring, then rename OUTSIDE search filter -> search clears & green notice stays visible
      await searchInput.fill('cloud_note_');
      const row = backdrop.locator(`.craft-cloud-file-row:has-text("${baseName}")`).first();
      await row.waitFor({ state: 'visible', timeout: 8000 });
      await row.locator('[data-rename-id]').click();
      const renameInput = backdrop.locator('form.craft-cloud-rename-form input');
      await renameInput.waitFor({ state: 'visible', timeout: 8000 });
      const renamed = `moved_outside_${uniqueSuffix}.txt`;
      await renameInput.fill(renamed);
      await backdrop.locator('form.craft-cloud-rename-form button[type="submit"]').click();
      const renamedRow = backdrop.locator(`.craft-cloud-file-row:has-text("${renamed}")`).first();
      await renamedRow.waitFor({ state: 'visible', timeout: 10000 });
      assert.equal(await searchInput.inputValue(), '', 'Expected out-of-filter rename to clear search filter');
      assert.match(await backdrop.locator('#craftDriveAlert').innerText(), /Search filter cleared/i);

      const dl = await captureDownloadBytes(
        page,
        () => renamedRow.locator('a[download]').click(),
        tmpDlDir
      );
      assert.equal(dl.bytes.toString('utf8'), payloadContent, 'Downloaded Cloud Drive file bytes mismatch');

      // Test inline preview query (?inline=1) on text/plain (inline + CSP sandbox) AND active SVG (forced attachment + CSP sandbox)
      const inlineResp = await page.evaluate(async (fid) => {
        const res = await fetch(`/api/cloud/files/${encodeURIComponent(fid)}/content?inline=1`, { credentials: 'same-origin' });
        return {
          status: res.status,
          disp: res.headers.get('content-disposition') || '',
          csp: res.headers.get('content-security-policy') || '',
          nosniff: res.headers.get('x-content-type-options') || '',
          body: await res.text(),
        };
      }, await renamedRow.locator('[data-rename-id]').getAttribute('data-rename-id'));
      assert.equal(inlineResp.status, 200);
      assert.ok(inlineResp.disp.startsWith('inline;'), `Expected inline Content-Disposition, got: ${inlineResp.disp}`);
      assert.equal(inlineResp.csp, "sandbox; default-src 'none'");
      assert.equal(inlineResp.nosniff.toLowerCase(), 'nosniff');
      assert.equal(inlineResp.body, payloadContent);

      const xssSvgPath = buildSampleTextFile(tmpFixtureDir, `xss_probe_${uniqueSuffix}.svg`, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
      await backdrop.locator('#craftDriveUploadInput').setInputFiles(xssSvgPath);
      const xssSvgRow = backdrop.locator(`.craft-cloud-file-row:has-text("xss_probe_${uniqueSuffix}.svg")`).first();
      await xssSvgRow.waitFor({ state: 'visible', timeout: 20000 });
      const svgInlineResp = await page.evaluate(async (fid) => {
        const res = await fetch(`/api/cloud/files/${encodeURIComponent(fid)}/content?inline=1`, { credentials: 'same-origin' });
        return {
          status: res.status,
          disp: res.headers.get('content-disposition') || '',
          csp: res.headers.get('content-security-policy') || '',
        };
      }, await xssSvgRow.locator('[data-rename-id]').getAttribute('data-rename-id'));
      assert.equal(svgInlineResp.status, 200);
      assert.match(svgInlineResp.disp, /^attachment;/i, `Expected SVG ?inline=1 forced to attachment, got: ${svgInlineResp.disp}`);
      assert.equal(svgInlineResp.csp, "sandbox; default-src 'none'");

      await renamedRow.locator('[data-rename-id]').click();
      await backdrop.locator('form.craft-cloud-rename-form input').fill(`canceled_${uniqueSuffix}.txt`);
      await backdrop.locator('form.craft-cloud-rename-form [data-rename-cancel]').click();
      await backdrop.locator(`.craft-cloud-file-row:has-text("${renamed}")`).waitFor({ state: 'visible', timeout: 8000 });

      // Rename with non-ASCII/special chars, download & check Content-Disposition header
      const fancyName = `Laporan (Final) — ${uniqueSuffix}.txt`;
      await renamedRow.locator('[data-rename-id]').click();
      await backdrop.locator('form.craft-cloud-rename-form input').fill(fancyName);
      await backdrop.locator('form.craft-cloud-rename-form button[type="submit"]').click();
      const fancyRow = backdrop.locator(`.craft-cloud-file-row:has-text("${fancyName}")`).first();
      await fancyRow.waitFor({ state: 'visible', timeout: 10000 });
      const fancyFileId = await fancyRow.locator('[data-rename-id]').getAttribute('data-rename-id');
      const fancyDispHeader = await page.evaluate(async (fid) => {
        const res = await fetch(`/api/cloud/files/${encodeURIComponent(fid)}/content`, { method: 'HEAD', credentials: 'same-origin' });
        return { status: res.status, disp: res.headers.get('content-disposition') || '', corp: res.headers.get('cross-origin-resource-policy') || '', xfo: res.headers.get('x-frame-options') || '' };
      }, fancyFileId);
      assert.equal(fancyDispHeader.status, 200);
      assert.ok(fancyDispHeader.disp.includes("filename*=UTF-8''"), `Expected RFC 5987 Content-Disposition, got: ${fancyDispHeader.disp}`);
      assert.equal(fancyDispHeader.corp, 'same-origin');
      assert.equal(fancyDispHeader.xfo, 'DENY');
      const fancyDl = await captureDownloadBytes(page, () => fancyRow.locator('a[download]').click(), tmpDlDir);
      assert.equal(fancyDl.bytes.toString('utf8'), payloadContent);

      // Rename outside filter check
      const collisionPath = buildSampleTextFile(tmpFixtureDir, `collide_${uniqueSuffix}.txt`, 'collision-check');
      await backdrop.locator('#craftDriveUploadInput').setInputFiles(collisionPath);
      const collideRow = backdrop.locator(`.craft-cloud-file-row:has-text("collide_${uniqueSuffix}.txt")`).first();
      await collideRow.waitFor({ state: 'visible', timeout: 20000 });
      await collideRow.locator('[data-rename-id]').click();
      await backdrop.locator('form.craft-cloud-rename-form input').fill(fancyName);
      await backdrop.locator('form.craft-cloud-rename-form button[type="submit"]').click();
      await backdrop.locator('#craftDriveAlert:not([hidden])').waitFor({ state: 'visible', timeout: 8000 });
      assert.match(await backdrop.locator('#craftDriveAlert').innerText(), /already exists/i);

      // Upload >8 MiB file (9 MiB = 2 multipart parts) completely to R2, check quota meter increments, download & verify SHA-256
      const quotaBeforeBig = await backdrop.locator('#craftDriveQuotaHost').innerText();
      const bigPath = path.join(tmpFixtureDir, `multipart_9mb_${uniqueSuffix}.bin`);
      const bigBuf = crypto.randomBytes(9 * 1024 * 1024);
      const expectedSha = crypto.createHash('sha256').update(bigBuf).digest('hex');
      fs.writeFileSync(bigPath, bigBuf);
      try {
        await backdrop.locator('#craftDriveUploadInput').setInputFiles(bigPath);
        const bigRow = backdrop.locator(`.craft-cloud-file-row:has-text("multipart_9mb_${uniqueSuffix}.bin")`).first();
        await bigRow.waitFor({ state: 'visible', timeout: 60000 });
        const quotaAfterBig = await backdrop.locator('#craftDriveQuotaHost').innerText();
        assert.notEqual(quotaAfterBig, quotaBeforeBig);
        assert.ok(quotaAfterBig.includes('9.0 MB'), `Expected 9.0 MB in quota meter, got: ${quotaAfterBig}`);
        const bigDl = await captureDownloadBytes(page, () => bigRow.locator('a[download]').click(), tmpDlDir, 60000);
        const actualSha = crypto.createHash('sha256').update(bigDl.bytes).digest('hex');
        assert.equal(actualSha, expectedSha, '9 MiB multi-part R2 download SHA-256 mismatch');
      } finally {
        fs.rmSync(bigPath, { force: true });
      }

      // Verify inline 2-click Delete confirmation: Cancel keeps the file, Confirm deletes it and resets quota to 0 B / 512.0 MB
      const initialRowCount = await backdrop.locator('.craft-cloud-file-row').count();
      assert.ok(initialRowCount > 0, 'Expected files before delete confirmation test');
      await backdrop.locator('.craft-cloud-file-row').first().locator('[data-delete-id]').click();
      await backdrop.locator('.craft-cloud-file-row').first().locator('[data-cancel-delete-id]').waitFor({ state: 'visible', timeout: 5000 });
      await backdrop.locator('.craft-cloud-file-row').first().locator('[data-cancel-delete-id]').click();
      await backdrop.locator('.craft-cloud-file-row').first().locator('[data-delete-id]').waitFor({ state: 'visible', timeout: 5000 });
      assert.equal(await backdrop.locator('.craft-cloud-file-row').count(), initialRowCount, 'Cancel delete must keep the file');

      while ((await backdrop.locator('.craft-cloud-file-row').count()) > 0) {
        const prev = await backdrop.locator('.craft-cloud-file-row').count();
        const firstRow = backdrop.locator('.craft-cloud-file-row').first();
        await firstRow.locator('[data-delete-id]').click();
        await firstRow.locator('[data-confirm-delete-id]').waitFor({ state: 'visible', timeout: 5000 });
        await firstRow.locator('[data-confirm-delete-id]').click();
        await page.waitForFunction(
          (n) => {
            const list = document.getElementById('craftDriveList');
            const loading = /loading cloud files/i.test(list?.textContent || '');
            return !loading && document.querySelectorAll('#craftDriveList .craft-cloud-file-row').length < n;
          },
          prev,
          { timeout: 10000 }
        );
      }
      await backdrop.locator('#craftDriveList .craft-cloud-state:has-text("empty")').waitFor({ state: 'visible', timeout: 8000 });
      assert.ok((await backdrop.locator('#craftDriveQuotaHost').innerText()).includes('0 B / 512.0 MB'));

      // Test Close button abort AND Escape abort during multipart upload (>8 MiB file)
      const abortUploadPath = path.join(tmpFixtureDir, `abort_chunk_${uniqueSuffix}.bin`);
      fs.writeFileSync(abortUploadPath, Buffer.alloc(17 * 1024 * 1024, 0x41));
      try {
        const initDone1 = page.waitForResponse((res) => res.url().includes('/api/cloud/files/multipart/init') && res.status() === 201, { timeout: 10000 });
        await backdrop.locator('#craftDriveUploadInput').setInputFiles(abortUploadPath);
        await initDone1;
        const [abortBtnReq] = await Promise.all([
          page.waitForRequest((req) => req.url().includes('/api/cloud/files/multipart/abort'), { timeout: 10000 }),
          backdrop.locator('[data-modal-close]').last().click(),
        ]);
        assert.ok(abortBtnReq.url().includes('/api/cloud/files/multipart/abort'));
        await backdrop.waitFor({ state: 'hidden', timeout: 10000 });

        await page.locator('#craftCloudBar button[data-cloud-action="open-drive"]').click();
        await backdrop.waitFor({ state: 'visible', timeout: 10000 });
        await backdrop.locator('#craftDriveList').waitFor({ state: 'visible', timeout: 10000 });
        const initDone2 = page.waitForResponse((res) => res.url().includes('/api/cloud/files/multipart/init') && res.status() === 201, { timeout: 10000 });
        await backdrop.locator('#craftDriveUploadInput').setInputFiles(abortUploadPath);
        await initDone2;
        const [abortEscReq] = await Promise.all([
          page.waitForRequest((req) => req.url().includes('/api/cloud/files/multipart/abort'), { timeout: 10000 }),
          page.keyboard.press('Escape'),
        ]);
        assert.ok(abortEscReq.url().includes('/api/cloud/files/multipart/abort'));
        await backdrop.waitFor({ state: 'hidden', timeout: 10000 });
      } finally {
        fs.rmSync(abortUploadPath, { force: true });
      }

      // Re-open via Drive button, verify aborted file was not persisted, upload Account A private fixture, capture ID & close via backdrop
      await page.locator('#craftCloudBar button[data-cloud-action="open-drive"]').click();
      await backdrop.waitFor({ state: 'visible', timeout: 10000 });
      await backdrop.locator('#craftDriveList').waitFor({ state: 'visible', timeout: 10000 });
      assert.equal(await backdrop.locator(`.craft-cloud-file-row:has-text("abort_chunk_${uniqueSuffix}")`).count(), 0);

      const privBase = path.basename(userAOnlyPath);
      await backdrop.locator('#craftDriveUploadInput').setInputFiles(userAOnlyPath);
      const privRow = backdrop.locator(`.craft-cloud-file-row:has-text("${privBase}")`).first();
      await privRow.waitFor({ state: 'visible', timeout: 20000 });
      userAFileId = await privRow.locator('[data-rename-id]').getAttribute('data-rename-id');
      assert.ok(userAFileId && userAFileId.length > 5);

      // Click directly on backdrop overlay outside dialog box
      await backdrop.click({ position: { x: 8, y: 8 } });
      await backdrop.waitFor({ state: 'hidden', timeout: 8000 });
      return `0-byte, 513MB 413, ?inline=1 + SVG sandbox, rename cancel/409, 9MB R2 SHA-256 & 0B reset OK`;
      });
    }

    if (shouldRun('06 multi-tab-and-user-isolation')) {
      await runCase('06 multi-tab-and-user-isolation :: Tab2 sign-out/sign-in sync, Account B isolation, CSRF 403, 401 & Tab focus-trap', page, async (mon) => {
        await ensureUserAPrivateUploaded();
        const page2 = await context.newPage();
        const p2Mon = monitorSecondaryPage(page2, mon);
        try {
          await page2.goto('/', { waitUntil: 'networkidle' });
          await page2.locator('#craftCloudBar button[data-cloud-action="logout"]').waitFor({ state: 'visible', timeout: 10000 });

          await page2.locator('#craftCloudBar button[data-cloud-action="logout"]').click();
          await page2.locator('#craftCloudBar button[data-cloud-action="open-login"]').waitFor({ state: 'visible', timeout: 10000 });
          await page.locator('#craftCloudBar button[data-cloud-action="open-login"]').waitFor({ state: 'visible', timeout: 10000 });

          // Also verify cross-tab Sign-In sync (Tab2 logs in -> Tab1 automatically transitions to signed-in Drive bar)
          await page2.locator('#craftCloudBar button[data-cloud-action="open-login"]').click();
          const p2Backdrop = page2.locator('#craftCloudModalBackdrop');
          await p2Backdrop.waitFor({ state: 'visible', timeout: 10000 });
          await p2Backdrop.locator('#craftAuthEmail').fill(testEmail);
          await p2Backdrop.locator('#craftAuthPassword').fill(testPass);
          await p2Backdrop.locator('#craftAuthSubmitBtn').click();
          await p2Backdrop.waitFor({ state: 'hidden', timeout: 15000 });
          await page.locator('#craftCloudBar button[data-cloud-action="open-drive"]').waitFor({ state: 'visible', timeout: 10000 });

          // Sign back out before running logged-out API / Account B isolation checks
          await page2.locator('#craftCloudBar button[data-cloud-action="logout"]').click();
          await page.locator('#craftCloudBar button[data-cloud-action="open-login"]').waitFor({ state: 'visible', timeout: 10000 });
        } finally {
          p2Mon.flushAndDetach();
          await page2.close();
        }

      // Logged-out /api/cloud/files blocked with 401, and cross-origin mutation blocked with 403
      const apiChecks = await page.evaluate(async () => {
        const r401 = await fetch('/api/cloud/files', { credentials: 'same-origin' });
        await r401.arrayBuffer().catch(() => {});
        const r400 = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'not-an-email', password: 'ValidPassword123' }),
        });
        await r400.arrayBuffer().catch(() => {});
        return { s401: r401.status, s400: r400.status };
      });
      assert.equal(apiChecks.s401, 401, 'Expected unauthenticated /api/cloud/files -> 401');
      assert.equal(apiChecks.s400, 400, 'Expected invalid email register -> 400');

      const csrfOriginRes = await page.request.post(`${baseURL}/api/auth/logout`, {
        headers: { Origin: 'https://evil.attacker.example' },
      });
      assert.equal(csrfOriginRes.status(), 403, 'Expected cross-origin POST Origin -> 403');
      const csrfSecSiteRes = await fetch(`${baseURL}/api/auth/logout`, {
        method: 'POST',
        headers: { 'Sec-Fetch-Site': 'cross-site' },
      });
      assert.equal(csrfSecSiteRes.status, 403, 'Expected Sec-Fetch-Site: cross-site -> 403');
      const csrfMissingHeadersRes = await fetch(`${baseURL}/api/auth/logout`, { method: 'POST' });
      assert.equal(csrfMissingHeadersRes.status, 403, 'Expected omitted Origin/Sec-Fetch-Site/Referer -> 403');

      // Register Account B WITHOUT displayName (verifies auto-prefix fallback) & confirm modal Tab focus-trap
      await page.locator('#craftCloudBar button[data-cloud-action="open-register"]').click();
      const backdrop = page.locator('#craftCloudModalBackdrop');
      await backdrop.waitFor({ state: 'visible', timeout: 10000 });
      for (let i = 0; i < 10; i++) {
        await page.keyboard.press('Tab');
        const insideModal = await page.evaluate(() => Boolean(document.activeElement?.closest('#craftCloudModalBackdrop .craft-cloud-dialog')));
        assert.ok(insideModal, `Tab focus escaped modal on step ${i}: ${await page.evaluate(() => document.activeElement?.tagName)}`);
      }
      await page.keyboard.press('Shift+Tab');
      assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest('#craftCloudModalBackdrop .craft-cloud-dialog'))));

      await backdrop.locator('#craftAuthEmail').fill(testEmailB);
      await backdrop.locator('#craftAuthPassword').fill(testPass);
      await backdrop.locator('#craftAuthSubmitBtn').click();
      await backdrop.waitFor({ state: 'hidden', timeout: 15000 });

      const barB = await page.locator('#craftCloudBar').innerText();
      assert.ok(barB.includes(`e2e_qab_${uniqueSuffix}`), `Expected email prefix fallback display name, got: ${barB}`);

      await page.locator('#craftCloudBar button[data-cloud-action="open-drive"]').click();
      await backdrop.waitFor({ state: 'visible', timeout: 10000 });
      await backdrop.locator('#craftDriveList').waitFor({ state: 'visible', timeout: 10000 });
      const bText = await backdrop.locator('#craftDriveList').innerText();
      assert.ok(!bText.includes('userA_private_'), `Cross-user leak! User B saw User A file: ${bText}`);

      // Verify live production API blocks User B GET/PATCH/DELETE on User A's file ID with 404
      assert.ok(userAFileId, 'Missing Account A file ID from step 05');
      const liveIsolation = await page.evaluate(async (fid) => {
        const g = await fetch(`/api/cloud/files/${encodeURIComponent(fid)}/content`, { credentials: 'same-origin' });
        await g.arrayBuffer().catch(() => {});
        const p = await fetch(`/api/cloud/files/${encodeURIComponent(fid)}`, {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: 'hijack.txt' }),
        });
        await p.arrayBuffer().catch(() => {});
        const d = await fetch(`/api/cloud/files/${encodeURIComponent(fid)}`, {
          method: 'DELETE',
          credentials: 'same-origin',
        });
        await d.arrayBuffer().catch(() => {});
        return { get: g.status, patch: p.status, del: d.status };
      }, userAFileId);
      assert.deepEqual(liveIsolation, { get: 404, patch: 404, del: 404 }, `Cross-user live API failed: ${JSON.stringify(liveIsolation)}`);

      await backdrop.locator('[data-modal-close]').first().click();
      await backdrop.waitFor({ state: 'hidden', timeout: 8000 });

      // Test #craftDriveRetryBtn recovery when /api/cloud/files fails transiently
      const failDriveOnce = (route) => route.abort('failed');
      await page.route('**/api/cloud/files*', failDriveOnce);
      try {
        await page.locator('#craftCloudBar button[data-cloud-action="open-drive"]').click();
        await backdrop.locator('#craftDriveRetryBtn').waitFor({ state: 'visible', timeout: 8000 });
      } finally {
        await page.unroute('**/api/cloud/files*', failDriveOnce);
      }
      await backdrop.locator('#craftDriveRetryBtn').click();
      await backdrop.locator('#craftDriveList .craft-cloud-state').waitFor({ state: 'visible', timeout: 8000 });
      await backdrop.locator('[data-modal-close]').first().click();
      await backdrop.waitFor({ state: 'hidden', timeout: 8000 });

      await page.locator('#craftCloudBar button[data-cloud-action="logout"]').click();
      await page.locator('#craftCloudBar button[data-cloud-action="open-login"]').waitFor({ state: 'visible', timeout: 10000 });
      return '2-tab logout/login synced, 401/400/403 CSRF, modal focus-trap & Account B isolation OK';
      }, { allowConsoleErrors: true, allowRequestFailureUrls: ['/api/cloud/files'] });
    }

    if (shouldRun('07 duplicate-register-and-login')) {
      await runCase('07 duplicate-register-and-login :: duplicate Account A email rejected (409) & Sign In succeeds', page, async () => {
        if (!accountARegistered) {
          await ensureSignedInHome();
          await page.locator('#craftCloudBar button[data-cloud-action="logout"]').click();
          await page.locator('#craftCloudBar button[data-cloud-action="open-register"]').waitFor({ state: 'visible', timeout: 10000 });
        } else {
          await page.goto('/', { waitUntil: 'networkidle' });
        }
        await page.locator('#craftCloudBar button[data-cloud-action="open-register"]').click();
      const backdrop = page.locator('#craftCloudModalBackdrop');
      await backdrop.waitFor({ state: 'visible', timeout: 10000 });
      await backdrop.locator('#craftAuthEmail').fill(testEmail);
      await backdrop.locator('#craftAuthPassword').fill(testPass);
      await backdrop.locator('#craftAuthSubmitBtn').click();
      await backdrop.locator('#craftAuthAlert:not([hidden])').waitFor({ state: 'visible', timeout: 10000 });

      await backdrop.locator('[data-auth-tab="login"]').click();
      await backdrop.locator('#craftAuthEmail').fill(testEmail.toUpperCase());
      await backdrop.locator('#craftAuthPassword').fill(testPass);
      await backdrop.locator('#craftAuthSubmitBtn').click();
      await backdrop.waitFor({ state: 'hidden', timeout: 15000 });
      await page.locator('#craftCloudBar button[data-cloud-action="open-drive"]').waitFor({ state: 'visible', timeout: 10000 });
      return 'duplicate email blocked & mixed-case Account A signed in';
      });
    }

    if (shouldRun('08 save-conflict-modes')) {
      await runCase('08 save-conflict-modes :: WordCraft keep_both, replace + Save Both & Save to Device modal buttons', page, async () => {
        await ensureUserAPrivateUploaded();
        await page.goto('/tools/wordcraft.html', { waitUntil: 'domcontentloaded' });
      await page.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 90000 });
      const canvas = page.frameLocator('#craftFrame').locator('canvas#wordcraft_canvas, canvas').first();
      await canvas.waitFor({ state: 'visible', timeout: 30000 });
      const box = await canvas.boundingBox();
      await page.mouse.click(box.x + box.width * 0.225, box.y + box.height * 0.28);
      await page.evaluate(() => (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
      await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
      await page.keyboard.type('Conflict Mode Test', { delay: 15 });

      const conflictName = `qa_conflict_${uniqueSuffix}.docx`;
      const backdrop = page.locator('#craftCloudModalBackdrop');

      // Empty filename validation inside Save modal must block save & display error
      await page.keyboard.press('Control+s');
      await backdrop.waitFor({ state: 'visible', timeout: 8000 });
      await backdrop.locator('#craftSaveFilename').fill('   ');
      await backdrop.locator('#craftSaveCloudBtn').click();
      await backdrop.locator('#craftSaveAlert:not([hidden])').waitFor({ state: 'visible', timeout: 5000 });
      assert.match(await backdrop.locator('#craftSaveAlert').innerText(), /enter a file\s*name|filename/i);

      // 1st save -> Cloud only
      await backdrop.locator('#craftSaveFilename').fill(conflictName);
      await backdrop.locator('#craftSaveCloudBtn').click();
      await backdrop.waitFor({ state: 'hidden', timeout: 20000 });

      // 2nd save same filename -> conflict box visible -> keep_both default -> Save to Cloud
      await page.keyboard.press('Control+s');
      await backdrop.waitFor({ state: 'visible', timeout: 8000 });
      await backdrop.locator('#craftSaveFilename').fill(conflictName);
      await backdrop.locator('#craftSaveConflictBox:not([hidden])').waitFor({ state: 'visible', timeout: 8000 });
      await backdrop.locator('#craftSaveCloudBtn').click();
      await backdrop.waitFor({ state: 'hidden', timeout: 20000 });

      // 3rd save same filename -> choose Replace + Save Both (uploads & downloads locally!)
      await page.keyboard.press('Control+s');
      await backdrop.waitFor({ state: 'visible', timeout: 8000 });
      await backdrop.locator('#craftSaveFilename').fill(conflictName);
      await backdrop.locator('#craftSaveConflictBox:not([hidden])').waitFor({ state: 'visible', timeout: 8000 });
      await backdrop.locator('input[name="craftSaveConflictMode"][value="replace"]').check();
      const bothDl = await captureDownloadBytes(page, () => backdrop.locator('#craftSaveBothBtn').click(), tmpDlDir, 20000);
      await backdrop.waitFor({ state: 'hidden', timeout: 15000 });
      assert.ok(bothDl.size > 500, 'Expected Save Both to produce valid local DOCX download');
      assert.ok(bothDl.bytes[0] === 0x50 && bothDl.bytes[1] === 0x4b, 'Expected Save Both DOCX to have ZIP PK header');
      assert.ok(bothDl.bytes.includes('word/document.xml'), 'Expected Save Both DOCX to contain word/document.xml');

      // 4th save -> Save to Device only
      await page.keyboard.press('Control+s');
      await backdrop.waitFor({ state: 'visible', timeout: 8000 });
      await backdrop.locator('#craftSaveFilename').fill(conflictName);
      const localDl = await captureDownloadBytes(page, () => backdrop.locator('#craftSaveLocalBtn').click(), tmpDlDir, 15000);
      await backdrop.waitFor({ state: 'hidden', timeout: 10000 });
      assert.ok(localDl.size > 500, 'Expected Save to Device download');
      assert.ok(localDl.bytes[0] === 0x50 && localDl.bytes[1] === 0x4b, 'Expected Local DOCX to have ZIP PK header');

      // Cancel inside Save modal must NOT save anything
      await page.keyboard.press('Control+s');
      await backdrop.waitFor({ state: 'visible', timeout: 8000 });
      await backdrop.locator('#craftSaveFilename').fill(`cancelled_save_${uniqueSuffix}.docx`);
      await backdrop.locator('button[data-modal-close]').last().click();
      await backdrop.waitFor({ state: 'hidden', timeout: 8000 });
      const wcCanvasBox = await page.frameLocator('#craftFrame').locator('canvas').first().boundingBox();
      if (wcCanvasBox) {
        await page.mouse.click(wcCanvasBox.x + wcCanvasBox.width * 0.5, wcCanvasBox.y + wcCanvasBox.height * 0.45);
      }
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

      // Verify Cloud Chooser per-app filter tab vs All Apps, #craftChooserSearch, and #craftChooserRetryBtn recovery
      const failChooserOnce = (route) => route.abort('failed');
      await page.route('**/api/cloud/files*', failChooserOnce);
      try {
        await page.keyboard.press('Control+o');
        await backdrop.locator('#craftChooserRetryBtn').waitFor({ state: 'visible', timeout: 8000 });
      } finally {
        await page.unroute('**/api/cloud/files*', failChooserOnce);
      }
      await backdrop.locator('#craftChooserRetryBtn').click();
      await backdrop.locator(`#craftChooserList .craft-cloud-file-row:has-text("${conflictName}")`).first().waitFor({ state: 'visible', timeout: 8000 });
      const wcOnlyChooserTxt = await backdrop.locator('#craftChooserList').innerText();
      assert.ok(!wcOnlyChooserTxt.includes(`userA_private_${uniqueSuffix}.txt`), 'WordCraft tab should hide general file');

      await backdrop.locator('[data-filter-tab="all"]').click();
      await backdrop.locator(`#craftChooserList .craft-cloud-file-row:has-text("userA_private_${uniqueSuffix}.txt")`).first().waitFor({ state: 'visible', timeout: 8000 });
      await backdrop.locator('#craftChooserSearch').fill('userA_private_');
      await page.waitForFunction(
        ({ privName, cName }) => {
          const list = document.getElementById('craftChooserList');
          if (!list || list.querySelector('.spinner-border')) return false;
          const rows = Array.from(list.querySelectorAll('.craft-cloud-file-row'));
          return rows.some((r) => (r.textContent || '').includes(privName)) && !rows.some((r) => (r.textContent || '').includes(cName));
        },
        { privName: `userA_private_${uniqueSuffix}.txt`, cName: conflictName },
        { timeout: 10000 }
      );
      assert.equal(await backdrop.locator(`#craftChooserList .craft-cloud-file-row:has-text("${conflictName}")`).count(), 0);
      assert.equal(await backdrop.locator(`#craftChooserList .craft-cloud-file-row:has-text("userA_private_${uniqueSuffix}.txt")`).count(), 1);
      await backdrop.locator('#craftChooserSearch').fill('');
      await backdrop.locator('[data-filter-tab="wordcraft"]').click();
      await page.waitForFunction(
        ({ privName, cName }) => {
          const list = document.getElementById('craftChooserList');
          if (!list || list.querySelector('.spinner-border')) return false;
          const rows = Array.from(list.querySelectorAll('.craft-cloud-file-row'));
          return rows.some((r) => (r.textContent || '').includes(cName)) && !rows.some((r) => (r.textContent || '').includes(privName));
        },
        { privName: `userA_private_${uniqueSuffix}.txt`, cName: conflictName },
        { timeout: 10000 }
      );
      assert.equal(await backdrop.locator(`#craftChooserList .craft-cloud-file-row:has-text("userA_private_")`).count(), 0);
      await page.keyboard.press('Escape');
      await backdrop.waitFor({ state: 'hidden', timeout: 8000 });

      // Verify WordCraft Drive shows WAI-ARIA tablist (WordCraft <-> All Apps), conflict (2) copy cleanly (no (3))
      await page.locator('#craftCloudActions button[data-cloud-action="open-drive"]').click();
      await backdrop.waitFor({ state: 'visible', timeout: 8000 });
      await backdrop.locator(`#craftDriveList .craft-cloud-file-row:has-text("${conflictName}")`).first().waitFor({ state: 'visible', timeout: 8000 });
      const wcDriveTxt = await backdrop.locator('#craftDriveList').innerText();
      assert.ok(wcDriveTxt.includes(conflictName), 'Expected WordCraft tab to show saved docx');
      assert.ok(!wcDriveTxt.includes(`userA_private_${uniqueSuffix}.txt`), 'Expected WordCraft tab to hide general txt file');

      await backdrop.locator('[data-drive-tab="wordcraft"]').focus();
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction(
        () => document.activeElement?.getAttribute('data-drive-tab') === 'all' && document.activeElement?.getAttribute('aria-selected') === 'true',
        null,
        { timeout: 5000 }
      );
      await backdrop.locator(`#craftDriveList .craft-cloud-file-row:has-text("userA_private_${uniqueSuffix}.txt")`).first().waitFor({ state: 'visible', timeout: 8000 });
      await backdrop.locator('[data-modal-close]').first().click();
      await backdrop.waitFor({ state: 'hidden', timeout: 8000 });

      // Navigate to Homepage Drive where #craftDriveAppFilter renders, test app filter sync, and delete all Account A files cleanly
      await page.goto('/', { waitUntil: 'networkidle' });
      await page.locator('#craftCloudBar button[data-cloud-action="open-drive"]').click();
      await backdrop.waitFor({ state: 'visible', timeout: 8000 });
      const appFilter = backdrop.locator('#craftDriveAppFilter');
      await appFilter.waitFor({ state: 'visible', timeout: 5000 });
      await appFilter.selectOption('wordcraft');
      assert.equal(await backdrop.locator('[data-drive-tab="all"]').getAttribute('aria-selected'), 'false');
      await backdrop.locator(`#craftDriveList .craft-cloud-file-row:has-text("${conflictName}")`).first().waitFor({ state: 'visible', timeout: 8000 });
      assert.equal(await backdrop.locator(`#craftDriveList .craft-cloud-file-row:has-text("userA_private_${uniqueSuffix}.txt")`).count(), 0);
      await appFilter.selectOption('all');
      assert.equal(await backdrop.locator('[data-drive-tab="all"]').getAttribute('aria-selected'), 'true');
      await backdrop.locator(`#craftDriveList .craft-cloud-file-row:has-text("userA_private_${uniqueSuffix}.txt")`).first().waitFor({ state: 'visible', timeout: 8000 });
      const driveTxt = await backdrop.locator('#craftDriveList').innerText();
      const baseStem = conflictName.replace(/\.docx$/, '');
      assert.ok(driveTxt.includes(conflictName), 'Original conflicted file missing');
      assert.ok(driveTxt.includes(`${baseStem} (2).docx`), 'keep_both copy missing');
      assert.ok(!driveTxt.includes(`${baseStem} (3).docx`), 'replace should not create (3)');

      while ((await backdrop.locator('.craft-cloud-file-row').count()) > 0) {
        const prev = await backdrop.locator('.craft-cloud-file-row').count();
        const firstRow = backdrop.locator('.craft-cloud-file-row').first();
        await firstRow.locator('[data-delete-id]').click();
        await firstRow.locator('[data-confirm-delete-id]').waitFor({ state: 'visible', timeout: 5000 });
        await firstRow.locator('[data-confirm-delete-id]').click();
        await page.waitForFunction(
          (n) => {
            const list = document.getElementById('craftDriveList');
            return Boolean(list && !list.querySelector('.spinner-border') && list.querySelectorAll('.craft-cloud-file-row').length < n);
          },
          prev,
          { timeout: 10000 }
        );
      }
      await backdrop.locator('[data-modal-close]').first().click();
      await backdrop.waitFor({ state: 'hidden', timeout: 8000 });

      // Test Sign-Out directly from Craft workbench header -> reloads workbench back to guest namespace
      await page.goto('/tools/wordcraft.html', { waitUntil: 'domcontentloaded' });
      await page.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 60000 });
      await page.locator('#craftCloudActions button[data-cloud-action="logout"]').click();
      await page.locator('#craftCloudActions button[data-cloud-action="open-login"]').waitFor({ state: 'visible', timeout: 10000 });
      await page.locator('#craftLoadingState').waitFor({ state: 'hidden', timeout: 90000 });
      const guestNs = await page.frames().find((f) => f.url().includes('/apps/wordcraft/'))?.evaluate(() => window.__CRAFT_BRIDGE__?.namespace);
      assert.equal(guestNs, 'guest', `Expected guest namespace after Craft header sign-out, got ${guestNs}`);

      // Sign back in via Craft header for subsequent navigation/shared credentials
      await page.locator('#craftCloudActions button[data-cloud-action="open-login"]').click();
      await backdrop.waitFor({ state: 'visible', timeout: 8000 });
      await backdrop.locator('#craftAuthEmail').fill(testEmail);
      await backdrop.locator('#craftAuthPassword').fill(testPass);
      await backdrop.locator('#craftAuthSubmitBtn').click();
      await backdrop.waitFor({ state: 'hidden', timeout: 15000 });
      await page.locator('#craftCloudActions button[data-cloud-action="open-drive"]').waitFor({ state: 'visible', timeout: 10000 });
      return `keep_both + replace + SaveBoth (${bothDl.size}B) + Local (${localDl.size}B) + tab filters & header logout->guest verified`;
      }, { allowConsoleErrors: true, allowRequestFailureUrls: ['/api/cloud/files'] });
    }

    if (shouldRun('09 site-navigation')) {
      await runCase('09 site-navigation :: sidebar Other Tools links, Craft badges, robots/sitemap, COOP/COEP headers', page, async () => {
      await page.goto('/tools/image-compressor.html', { waitUntil: 'networkidle' });
      const sidebarLink = page.locator('#service-details a[href*="remove-bg"], aside a[href*="remove-bg"], a[href="remove-bg.html"]').first();
      await sidebarLink.waitFor({ state: 'visible', timeout: 8000 });
      await sidebarLink.click();
      await page.waitForURL(/remove-bg/i, { timeout: 10000 });

      const backHome = page.locator('header a[href="../"], header a[href="/"], .page-title a[href="../index.html"], .page-title a[href="../"]').first();
      await backHome.click();
      await page.waitForSelector('#tool-grid', { timeout: 10000 });

      // Check COOP/COEP + security headers on static pages, no wildcard ACAO on /api/*, robots.txt, and direct 200 sitemap.xml URLs
      const headRes = await page.request.get(`${baseURL}/`);
      const h = headRes.headers();
      assert.equal(h['cross-origin-opener-policy'], 'same-origin');
      assert.equal(h['cross-origin-embedder-policy'], 'credentialless');
      assert.equal((h['x-content-type-options'] || '').toLowerCase(), 'nosniff');
      assert.equal(h['referrer-policy'], 'strict-origin-when-cross-origin');
      assert.equal((h['x-frame-options'] || '').toUpperCase(), 'SAMEORIGIN');
      assert.match(h['content-security-policy'] || '', /frame-ancestors\s+'self'/i);

      const apiMeHead = await page.request.head(`${baseURL}/api/auth/me`);
      assert.equal(apiMeHead.status(), 200);
      const apiMeRes = await page.request.get(`${baseURL}/api/auth/me`);
      assert.equal(apiMeRes.status(), 200);
      assert.equal(apiMeRes.headers()['access-control-allow-origin'] || '', '', 'Did not expect wildcard ACAO header on /api/*');
      assert.equal((apiMeRes.headers()['x-content-type-options'] || '').toLowerCase(), 'nosniff');
      assert.equal(apiMeRes.headers()['cross-origin-resource-policy'], 'same-origin');
      assert.equal((apiMeRes.headers()['x-frame-options'] || '').toUpperCase(), 'DENY');

      const craftManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'craft-apps.json'), 'utf8'));
      for (const app of craftManifest.apps) {
        const appHeadersRes = await page.request.get(`${baseURL}/apps/${app.slug}/`, { maxRedirects: 0 });
        assert.equal(appHeadersRes.status(), 200, `/apps/${app.slug}/ status=${appHeadersRes.status()}`);
        assert.match(appHeadersRes.headers()['x-robots-tag'] || '', /noindex/i, `/apps/${app.slug}/ missing noindex`);
        assert.match(appHeadersRes.headers()['cache-control'] || '', /no-cache/i, `/apps/${app.slug}/ missing no-cache`);
        assert.equal(
          (appHeadersRes.headers()['x-frame-options'] || '').toUpperCase(),
          'SAMEORIGIN',
          `/apps/${app.slug}/ x-frame-options=${appHeadersRes.headers()['x-frame-options']}`
        );
        assert.match(appHeadersRes.headers()['content-security-policy'] || '', /frame-ancestors\s+'self'/i);
      }

      const notFoundRes = await page.request.get(`${baseURL}/nonexistent-route-qa-${uniqueSuffix}`);
      assert.equal(notFoundRes.status(), 404, `Expected real HTTP 404 for unknown route, got ${notFoundRes.status()}`);
      const notFoundBody = await notFoundRes.text();
      assert.match(notFoundBody, /noindex/i);
      assert.match(notFoundBody, /Back to All 35 Tools|Back to Homepage|404/i);

      const robotsRes = await page.request.get(`${baseURL}/robots.txt`);
      assert.equal(robotsRes.status(), 200);
      const robotsTxt = await robotsRes.text();
      assert.ok(robotsTxt.includes('sitemap.xml'));
      assert.ok(robotsTxt.includes('Disallow: /api/'));
      assert.ok(robotsTxt.includes('Disallow: /apps/'));
      const sitemapRes = await page.request.get(`${baseURL}/sitemap.xml`);
      assert.equal(sitemapRes.status(), 200);
      const sitemapXml = await sitemapRes.text();
      const locUrls = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) =>
        m[1].replace(/^https:\/\/tools\.widifirmaan\.web\.id/, baseURL)
      );
      assert.equal(locUrls.length, 36, `Expected 36 sitemap URLs, got ${locUrls.length}`);
      for (const u of locUrls) {
        const r = await page.request.get(u, { maxRedirects: 0 });
        assert.equal(r.status(), 200, `Sitemap URL ${u} returned HTTP ${r.status()} (expected direct 200 without redirect)`);
      }

      // Check all 23 utilities' sidebar "Other Tools" links point to existing pages (unique href check)
      const utilHtmls = fs.readdirSync(path.join(ROOT, 'tools')).filter((f) => f.endsWith('.html'));
      const seenSidebar = new Set();
      for (const f of utilHtmls) {
        const html = fs.readFileSync(path.join(ROOT, 'tools', f), 'utf8');
        for (const m of html.matchAll(/<a\b[^>]*class="[^"]*\bsidebar-tool-link\b[^"]*"[^>]*>/g)) {
          const hrefMatch = m[0].match(/href="([^"]+)"/);
          if (hrefMatch) seenSidebar.add(hrefMatch[1]);
        }
      }
      assert.ok(seenSidebar.size >= 15, `Expected >= 15 unique sidebar tool links, got ${seenSidebar.size}`);
      for (const rel of seenSidebar) {
        const sr = await page.request.get(`${baseURL}/tools/${rel}`);
        assert.equal(sr.status(), 200, `Broken sidebar tool link /tools/${rel} -> ${sr.status()}`);
      }

      // Check Craft Open Tab & dynamically hydrated version release badges across all 12 Craft workbenches
      for (const app of craftManifest.apps) {
        await page.goto(`/tools/${app.slug}.html`, { waitUntil: 'domcontentloaded' });
        const openTabHref = await page.locator('a:has-text("Open Tab")').getAttribute('href');
        assert.ok(openTabHref && openTabHref.includes(`apps/${app.slug}`), `${app.slug} OpenTab=${openTabHref}`);
        const expectedHref = `https://github.com/${app.repo}/releases/tag/${encodeURIComponent(app.tag)}`;
        await page.waitForFunction(
          (exp) => document.getElementById('craftVersionLink')?.getAttribute('href') === exp,
          expectedHref,
          { timeout: 10000 }
        );
        const relTxt = (await page.locator('#craftVersionLink').innerText()).trim();
        assert.equal(relTxt, `${app.tag} on GitHub`, `${app.slug} badge text=${relTxt}`);
      }
      return `COOP/COEP + 12 /apps headers + robots + ${locUrls.length} sitemap URLs + ${seenSidebar.size} sidebar links + 12 dynamic badges OK`;
      });
    }

    if (shouldRun('09b not-found-page') || shouldRun('09 site-navigation')) {
      await runCase(
        '09b not-found-page :: Chrome navigation to unknown route renders branded 404 page & Back to Homepage link',
        page,
        async () => {
          const resp404 = await page.goto(`/nonexistent-route-qa-${uniqueSuffix}`, { waitUntil: 'domcontentloaded' });
          assert.equal(resp404?.status(), 404, `Expected real HTTP 404 status in Chrome navigation, got ${resp404?.status()}`);
          const robotsMeta = await page.locator('meta[name="robots"]').getAttribute('content');
          assert.match(robotsMeta || '', /noindex/i);
          const backLink = page.locator('a[href="/"], a:has-text("Back to All 35 Tools"), a:has-text("Back to Homepage")').first();
          await backLink.waitFor({ state: 'visible', timeout: 5000 });
          await backLink.click();
          await page.waitForSelector('#tool-grid', { timeout: 10000 });
          return '404 noindex + Back to All 35 Tools DOM navigation verified';
        },
        { allowHttpStatuses: [404] }
      );
    }

    if (shouldRun('10 all-pages-mobile-responsive')) {
      await runCase('10 all-pages-mobile-responsive :: 390x844 zero overflow + live mobile modal & tool interaction', page, async (mon) => {
      const mobCtx = await createCleanContext(browser, baseURL);
      const mobPage = await mobCtx.newPage();
      const mobMon = monitorSecondaryPage(mobPage, mon);
      await mobPage.setViewportSize({ width: 390, height: 844 });
      try {
        const toolFiles = fs.readdirSync(path.join(ROOT, 'tools')).filter((f) => f.endsWith('.html')).sort();
        assert.equal(toolFiles.length, 35, `Expected 35 tool HTML pages, found ${toolFiles.length}`);
        for (const f of toolFiles) {
          await mobPage.goto(`/tools/${f}`, { waitUntil: 'load' });
          await mobPage.evaluate(() =>
            (document.fonts ? document.fonts.ready : Promise.resolve()).then(
              () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
            )
          );
          const dims = await mobPage.evaluate(() => ({
            sw: document.documentElement.scrollWidth,
            cw: document.documentElement.clientWidth,
          }));
          assert.ok(dims.sw <= dims.cw + 2, `Mobile 390px horizontal overflow on /tools/${f}: ${dims.sw} > ${dims.cw}`);
        }
        const craftManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'craft-apps.json'), 'utf8'));
        for (const app of craftManifest.apps) {
          await mobPage.goto(`/apps/${app.slug}/`, { waitUntil: 'load' });
          await mobPage.evaluate(() =>
            (document.fonts ? document.fonts.ready : Promise.resolve()).then(
              () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
            )
          );
          const sDims = await mobPage.evaluate(() => ({
            sw: document.documentElement.scrollWidth,
            cw: document.documentElement.clientWidth,
          }));
          assert.ok(sDims.sw <= sDims.cw + 2, `Mobile 390px overflow on standalone /apps/${app.slug}/: ${sDims.sw} > ${sDims.cw}`);
        }

        // Real interactive UI checks inside 390x844 mobile viewport (Cloud Auth modal, Calculator, Craft header)
        await mobPage.goto('/', { waitUntil: 'networkidle' });
        await mobPage.locator('#craftCloudBar button[data-cloud-action="open-login"]').click();
        const mobDialog = mobPage.locator('#craftCloudModalBackdrop .craft-cloud-dialog');
        await mobDialog.waitFor({ state: 'visible', timeout: 8000 });
        const dialogBox = await mobDialog.boundingBox();
        assert.ok(dialogBox && dialogBox.x >= 0 && dialogBox.x + dialogBox.width <= 391, `Mobile modal clipped: ${JSON.stringify(dialogBox)}`);
        await mobPage.locator('#craftCloudModalBackdrop [data-modal-close]').first().click();

        await mobPage.goto('/tools/calculator.html', { waitUntil: 'networkidle' });
        await mobPage.locator('button.calc-btn:text-is("9")').click();
        await mobPage.locator('button.calc-btn:text-is("+")').click();
        await mobPage.locator('button.calc-btn:text-is("6")').click();
        await mobPage.locator('button.calc-btn:text-is("=")').click();
        assert.equal(await mobPage.locator('#expression1').inputValue(), '15');

        await mobPage.goto('/tools/wordcraft.html', { waitUntil: 'domcontentloaded' });
        await mobPage.locator('#craftReloadBtn').waitFor({ state: 'visible', timeout: 8000 });
        for (const sel of ['#craftReloadBtn', '#craftFullscreenBtn', 'a:has-text("Open Tab")']) {
          const b = await mobPage.locator(sel).first().boundingBox();
          assert.ok(
            b && b.width >= 44 && b.height >= 44 && b.x >= 0 && b.x + b.width <= 391,
            `Mobile Craft control ${sel} geometry failed: ${JSON.stringify(b)}`
          );
        }
        return `0 overflow across 35 tools + 390x844 Auth modal, Calc & 3 Craft header buttons OK`;
      } finally {
        mobMon.flushAndDetach();
        await mobCtx.close();
      }
      });
    }
  } finally {
    await context.close();
  }

  return { results, credentials: { email: testEmail, password: testPass }, extraEmails: [testEmailB] };
}
