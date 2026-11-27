import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const puppeteer = require("/home/widifirmaan/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js");

const CHROME_PATH = "/usr/bin/google-chrome";
const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const MANIFEST_PATH = path.join(ROOT_DIR, "craft-apps.json");

const baseArgIndex = process.argv.indexOf("--base-url");
const BASE_URL =
  (baseArgIndex >= 0 ? process.argv[baseArgIndex + 1] : null) ||
  process.env.CRAFT_TEST_BASE_URL ||
  "https://tools.widifirmaan.web.id";

async function verifyHomepageAndResponsive(browser) {
  console.log(`\n[1/2] Testing Homepage Filter, Theme & Responsive Layout at ${BASE_URL}/`);
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));

  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle2", timeout: 60000 });

  const counts = await page.evaluate(async () => {
    const readVisible = () =>
      Array.from(document.querySelectorAll("#tool-grid > div")).filter(
        (el) => !el.classList.contains("d-none")
      ).length;
    const result = { initial: readVisible() };
    for (const cat of ["utilities", "graphics", "media", "office", "all"]) {
      const btn = document.querySelector(`#tool-filter-bar button[data-filter="${cat}"]`);
      if (btn) {
        btn.click();
        await new Promise((r) => setTimeout(r, 80));
        result[cat] = readVisible();
      }
    }
    return result;
  });

  assert.equal(counts.initial, 35, `Expected 35 initial cards, got ${counts.initial}`);
  assert.equal(counts.utilities, 23, `Expected 23 utility cards, got ${counts.utilities}`);
  assert.equal(counts.graphics, 4, `Expected 4 graphics cards, got ${counts.graphics}`);
  assert.equal(counts.media, 3, `Expected 3 media cards, got ${counts.media}`);
  assert.equal(counts.office, 5, `Expected 5 office cards, got ${counts.office}`);
  assert.equal(counts.all, 35, `Expected 35 cards on Reset All, got ${counts.all}`);

  const footerHasAttribution = await page.evaluate(() =>
    /ArtCraft|storytold/i.test(document.querySelector("#footer")?.innerText || "")
  );
  assert.equal(footerHasAttribution, false, "Footer should not contain third-party Powered by text");

  for (const width of [1440, 768, 390]) {
    await page.setViewport({ width, height: 900 });
    await new Promise((r) => setTimeout(r, 120));
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    assert.equal(overflow, false, `Horizontal overflow detected on index at ${width}px`);
  }

  assert.deepEqual(errors, [], `Homepage pageerrors: ${errors.join("; ")}`);
  await page.close();
  console.log("  ✓ All 35 cards, 4 category filters, footer hygiene, and 3 viewports passed (0 errors).");
}

async function verifyCraftWrapper(browser, app) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));

  await page.setViewport({ width: 1440, height: 900 });
  const targetUrl = `${BASE_URL}/tools/${app.slug}.html`;
  await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 60000 });

  await page.waitForSelector("#craftLoadingState", { timeout: 10000 });
  const loadingText = await page.$eval("#craftLoadingState", (el) => el.innerText.trim());
  assert.equal(loadingText, "Loading apps...", `${app.slug} loader text mismatch`);

  await page.waitForFunction(
    () => document.querySelector("#craftLoadingState")?.classList.contains("d-none"),
    { timeout: 120000 }
  );

  const canvasInfo = await page.evaluate(() => {
    const frame = document.getElementById("craftFrame");
    const doc = frame?.contentDocument;
    const canvas = doc?.querySelector("canvas");
    const footerText = document.querySelector("#footer")?.innerText || "";
    const title = document.title;
    const breadcrumb = document.querySelector(".breadcrumbs .breadcrumb-item.active")?.innerText?.trim();
    return {
      title,
      breadcrumb,
      footerText,
      width: canvas?.width || 0,
      height: canvas?.height || 0,
      errorHidden: document.querySelector("#craftErrorState")?.classList.contains("d-none"),
    };
  });

  assert.ok(canvasInfo.errorHidden, `${app.slug} showed error state instead of workbench`);
  assert.ok(canvasInfo.width > 320 && canvasInfo.height > 200, `${app.slug} canvas did not size cleanly`);
  assert.ok(canvasInfo.title.includes(app.name), `${app.slug} title missing "${app.name}"`);
  assert.equal(canvasInfo.breadcrumb, app.name, `${app.slug} breadcrumb mismatch`);
  assert.ok(!/Powered by/i.test(canvasInfo.footerText), `${app.slug} footer still has Powered by`);
  assert.deepEqual(errors, [], `${app.slug} pageerrors: ${errors.join("; ")}`);

  await ctx.close();
  console.log(`  ✓ ${app.name} (${app.slug}): ${canvasInfo.width}x${canvasInfo.height}, 0 errors`);
}

(async () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  const apps = manifest.apps || [];
  assert.equal(apps.length, 12, `Expected 12 Craft apps in manifest, got ${apps.length}`);

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: "new",
    protocolTimeout: 120000,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--enable-unsafe-swiftshader",
      "--use-gl=angle",
      "--use-angle=swiftshader",
    ],
  });

  try {
    await verifyHomepageAndResponsive(browser);
    console.log(`\n[2/2] Verifying all 12 Craft app wrappers at ${BASE_URL}/tools/<slug>.html...`);
    for (const app of apps) {
      await verifyCraftWrapper(browser, app);
    }
    console.log("\nALL 12 CRAFT APPS + HOMEPAGE VERIFIED SUCCESSFULLY.\n");
  } finally {
    await browser.close();
  }
})();
