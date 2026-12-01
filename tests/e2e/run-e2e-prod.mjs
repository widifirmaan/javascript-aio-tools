#!/usr/bin/env node
/**
 * Real Google Chrome GUI E2E runner against live production (`https://tools.widifirmaan.web.id`)
 * or custom `--base=http://127.0.0.1:8788`.
 *
 * Flags:
 *   --base=<url>       Target base URL (default: https://tools.widifirmaan.web.id)
 *   --suite=<name>     all | home | utilities | craft (default: all)
 *   --filter=<regex>   Run matching test case names inside selected suite(s)
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT,
  DEFAULT_BASE_URL,
  ensureDir,
  launchRealChrome,
} from './helpers/chrome-runner.mjs';
import { runHomeAndCloudSuite } from './suites/home-and-cloud.mjs';
import { runUtilitiesSuite } from './suites/utilities.mjs';
import { runCraftAppsSuite } from './suites/craft-apps.mjs';

function parseArgs(argv) {
  const opts = {
    base: DEFAULT_BASE_URL,
    suite: 'all',
    filter: null,
  };
  for (const arg of argv) {
    if (arg.startsWith('--base=')) opts.base = arg.slice(7).replace(/\/+$/, '');
    else if (arg.startsWith('--suite=')) opts.suite = arg.slice(8).toLowerCase();
    else if (arg.startsWith('--filter=')) opts.filter = arg.slice(9);
    else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }
  if (!['all', 'home', 'utilities', 'craft'].includes(opts.suite)) {
    throw new Error(`Invalid --suite value "${opts.suite}". Expected one of: all, home, utilities, craft`);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const outDir = path.join(ROOT, 'test-result', 'e2e-latest');
  fs.rmSync(outDir, { recursive: true, force: true });
  ensureDir(outDir);

  console.log(`\n=============================================================`);
  console.log(`Real Chrome GUI E2E Runner`);
  console.log(`Target : ${opts.base}`);
  console.log(`Suite  : ${opts.suite}${opts.filter ? ` (filter: ${opts.filter})` : ''}`);
  console.log(`Display: ${process.env.DISPLAY || '(unset)'}`);
  console.log(`=============================================================\n`);

  const allResults = [];
  let sharedCredentials = null;
  let fatalError = null;

  async function withFreshBrowser(fn) {
    const browser = await launchRealChrome();
    try {
      return await fn(browser);
    } finally {
      await browser.close();
    }
  }

  try {
    if (opts.suite === 'all' || opts.suite === 'home') {
      console.log('--- Suite: Home & Cloud ---');
      const home = await withFreshBrowser((browser) => runHomeAndCloudSuite(browser, opts.base, outDir, { filter: opts.filter }));
      allResults.push(...home.results);
      sharedCredentials = home.credentials;
    }

    if (opts.suite === 'all' || opts.suite === 'utilities') {
      console.log('\n--- Suite: 23 Browser Utilities ---');
      const util = await withFreshBrowser((browser) => runUtilitiesSuite(browser, opts.base, outDir, { filter: opts.filter }));
      allResults.push(...util.results);
    }

    if (opts.suite === 'all' || opts.suite === 'craft') {
      console.log('\n--- Suite: 12 Craft WASM Apps ---');
      const craft = await withFreshBrowser((browser) =>
        runCraftAppsSuite(browser, opts.base, outDir, {
          filter: opts.filter,
          credentials: sharedCredentials,
        })
      );
      allResults.push(...craft.results);
    }
  } catch (err) {
    fatalError = err;
  } finally {
    const passed = allResults.filter((r) => r.status === 'PASS').length;
    const failed = allResults.filter((r) => r.status === 'FAIL').length;
    const report = {
      executedAt: new Date().toISOString(),
      baseURL: opts.base,
      suite: opts.suite,
      filter: opts.filter,
      total: allResults.length,
      passed,
      failed,
      fatalError: fatalError ? String(fatalError.stack || fatalError) : null,
      results: allResults,
    };
    const reportPath = path.join(outDir, 'report.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');

    console.log(`\n=============================================================`);
    console.log(`E2E Summary: ${passed} PASS / ${failed} FAIL (${allResults.length} total cases)`);
    console.log(`Report     : ${reportPath}`);
    if (failed > 0) {
      console.log(`\nFailed Cases:`);
      for (const r of allResults.filter((x) => x.status === 'FAIL')) {
        console.log(`  - [${r.suite}] ${r.name}: ${r.error}`);
      }
    }
    if (fatalError) {
      console.error(`Fatal Error: ${fatalError.stack || fatalError}`);
    }
    console.log(`=============================================================\n`);

    if (fatalError || failed > 0 || allResults.length === 0) {
      if (allResults.length === 0 && !fatalError) {
        console.error('Zero test cases matched! Failing instead of reporting false success.');
      }
      process.exit(1);
    }
  }
}

main().catch((err) => {
  console.error('Fatal E2E runner error:', err);
  process.exit(1);
});
