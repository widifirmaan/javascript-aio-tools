import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT, 'craft-apps.json');
const CACHE_DIR = path.join(ROOT, '.cache', 'craft-zips');
const DIST_DIR = path.join(ROOT, 'dist');

const STATIC_ROOT_ITEMS = [
  'index.html',
  '404.html',
  'robots.txt',
  'sitemap.xml',
  '_headers',
  'craft-apps.json',
  'assets',
  'tools',
];

const USER_AGENT = 'javascript-aio-tools-craft-sync/1.0';

function parseArgs(argv) {
  const flags = new Set(argv.filter((arg) => arg.startsWith('--')));
  const appArg = argv.find((arg) => arg.startsWith('--app='));
  return {
    sync: flags.has('--sync'),
    checkOnly: flags.has('--check-only'),
    build: flags.has('--build'),
    verifyOnly: flags.has('--verify-only'),
    appFilter: appArg ? appArg.slice('--app='.length).split(',').map((s) => s.trim()).filter(Boolean) : null,
  };
}

function githubHeaders() {
  const headers = {
    'User-Agent': USER_AGENT,
    Accept: 'application/vnd.github+json',
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  return headers;
}

/**
 * Resolve latest upstream web release via GitHub API, falling back to HTML release
 * pages if an unauthenticated local environment hits GitHub's 60 req/hr API cap.
 */
async function fetchLatestRelease(app) {
  const apiUrl = `https://api.github.com/repos/${app.repo}/releases/latest`;
  const res = await fetch(apiUrl, { headers: githubHeaders() });

  if (res.ok) {
    const data = await res.json();
    const prefix = `${app.slug}-web-`;
    const asset = (data.assets || []).find(
      (a) => a.name.startsWith(prefix) && a.name.endsWith('.zip')
    );
    if (!asset) {
      throw new Error(`No ${prefix}*.zip asset found in ${app.repo} release ${data.tag_name}`);
    }
    return {
      tag: data.tag_name,
      assetName: asset.name,
      downloadUrl: asset.browser_download_url,
      publishedAt: data.published_at || data.created_at || new Date().toISOString(),
    };
  }

  if (res.status !== 403 && res.status !== 429) {
    throw new Error(`GitHub API ${res.status} for ${app.repo}`);
  }

  const latestHtmlRes = await fetch(`https://github.com/${app.repo}/releases/latest`, {
    headers: { 'User-Agent': USER_AGENT },
    redirect: 'follow',
  });
  if (!latestHtmlRes.ok) {
    throw new Error(`GitHub fallback ${latestHtmlRes.status} for ${app.repo}`);
  }
  const tag = latestHtmlRes.url.replace(/\/+$/, '').split('/').pop();
  const assetsHtmlRes = await fetch(
    `https://github.com/${app.repo}/releases/expanded_assets/${encodeURIComponent(tag)}`,
    { headers: { 'User-Agent': USER_AGENT } }
  );
  if (!assetsHtmlRes.ok) {
    throw new Error(`GitHub expanded_assets ${assetsHtmlRes.status} for ${app.repo}@${tag}`);
  }
  const html = await assetsHtmlRes.text();
  const re = new RegExp(`href="([^"]*${app.slug}-web-[^"]*\\.zip)"`, 'i');
  const match = html.match(re);
  if (!match) {
    throw new Error(`No web zip found in HTML release ${app.repo}@${tag}`);
  }
  const downloadUrl = match[1].startsWith('http') ? match[1] : `https://github.com${match[1]}`;
  const assetName = path.basename(downloadUrl);
  return {
    tag,
    assetName,
    downloadUrl,
    publishedAt: new Date().toISOString(),
  };
}

async function syncManifest(manifest, { checkOnly, appFilter }) {
  let changed = false;
  const targets = appFilter
    ? manifest.apps.filter((a) => appFilter.includes(a.slug))
    : manifest.apps;

  for (const app of targets) {
    const latest = await fetchLatestRelease(app);
    if (latest.tag !== app.tag || latest.assetName !== app.assetName) {
      console.log(`[UPDATE] ${app.slug}: ${app.tag} -> ${latest.tag} (${latest.assetName})`);
      if (!checkOnly) {
        app.tag = latest.tag;
        app.assetName = latest.assetName;
        app.downloadUrl = latest.downloadUrl;
        app.updatedAt = latest.publishedAt;
      }
      changed = true;
    } else {
      console.log(`[OK]     ${app.slug}: ${app.tag}`);
    }
  }

  if (changed && !checkOnly) {
    fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(`Updated ${MANIFEST_PATH}`);
  }

  return changed;
}

async function ensureCachedZip(app) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const cacheName = `${app.slug}-${app.tag}.zip`;
  const zipPath = path.join(CACHE_DIR, cacheName);

  // Drop older cached archives for the same app so local cache stays bounded.
  for (const entry of fs.readdirSync(CACHE_DIR)) {
    if (entry.startsWith(`${app.slug}-`) && entry.endsWith('.zip') && entry !== cacheName) {
      fs.rmSync(path.join(CACHE_DIR, entry), { force: true });
    }
  }

  if (fs.existsSync(zipPath) && fs.statSync(zipPath).size > 0) {
    return zipPath;
  }

  console.log(`Downloading ${app.assetName}...`);
  const res = await fetch(app.downloadUrl, {
    headers: { 'User-Agent': USER_AGENT },
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`Failed downloading ${app.downloadUrl}: HTTP ${res.status}`);
  }
  const tmpPath = `${zipPath}.tmp`;
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(tmpPath, buf);
  fs.renameSync(tmpPath, zipPath);
  return zipPath;
}

function extractArchiveToAppDir(zipPath, appDir) {
  const stagingDir = `${appDir}.__extract`;
  fs.rmSync(stagingDir, { recursive: true, force: true });
  fs.rmSync(appDir, { recursive: true, force: true });
  fs.mkdirSync(stagingDir, { recursive: true });

  execFileSync('unzip', ['-oq', zipPath, '-d', stagingDir], { stdio: 'inherit' });

  const topEntries = fs.readdirSync(stagingDir);
  if (topEntries.length === 1) {
    const inner = path.join(stagingDir, topEntries[0]);
    if (fs.statSync(inner).isDirectory()) {
      fs.renameSync(inner, appDir);
      fs.rmSync(stagingDir, { recursive: true, force: true });
      return;
    }
  }
  fs.renameSync(stagingDir, appDir);
}

function walkFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

function removePrecompressedAndPerAppServerConfigs(appDir) {
  for (const filePath of walkFiles(appDir)) {
    const base = path.basename(filePath);
    if (base === '_headers' || base === '.htaccess') {
      fs.rmSync(filePath, { force: true });
      continue;
    }
    if (filePath.endsWith('.gz') || filePath.endsWith('.br')) {
      const original = filePath.slice(0, -3);
      if (fs.existsSync(original)) {
        fs.rmSync(filePath, { force: true });
      }
    }
  }
}

function buildChunkFetchScript(chunkMap) {
  const serialized = JSON.stringify(chunkMap);
  return `const CHUNK_MAP = ${serialized};
const BASE_DIR_URL = new URL("./", import.meta.url);
const ORIG_FETCH = globalThis.fetch.bind(globalThis);

function resolveChunkEntry(input) {
  const rawUrl = typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input && typeof input.url === "string"
        ? input.url
        : "";
  if (!rawUrl) return null;
  let parsed;
  try {
    parsed = new URL(rawUrl, globalThis.location ? globalThis.location.href : BASE_DIR_URL.href);
  } catch {
    return null;
  }
  if (parsed.origin !== BASE_DIR_URL.origin) return null;
  if (!parsed.pathname.startsWith(BASE_DIR_URL.pathname)) return null;
  const relPath = decodeURIComponent(parsed.pathname.slice(BASE_DIR_URL.pathname.length));
  return CHUNK_MAP[relPath] || null;
}

async function buildChunkedResponse(meta, input, init) {
  const partUrls = meta.parts.map((part) => new URL(part, BASE_DIR_URL).href);
  const reqMethod = String(
    (init && typeof init === "object" && init.method) ||
    (input && typeof input === "object" && "method" in input && input.method) ||
    "GET"
  ).toUpperCase();
  if (reqMethod === "HEAD") {
    return new Response(null, {
      status: 200,
      statusText: "OK",
      headers: {
        "Content-Type": "application/wasm",
        "Content-Length": String(meta.size),
      },
    });
  }

  const streamAbort = new AbortController();
  const callerSignal =
    (init && typeof init === "object" && init.signal) ||
    (input && typeof input === "object" && "signal" in input ? input.signal : undefined);
  if (callerSignal) {
    if (callerSignal.aborted) {
      streamAbort.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener("abort", () => streamAbort.abort(callerSignal.reason), { once: true });
    }
  }
  const fetchInit = {
    credentials:
      (init && typeof init === "object" && init.credentials) ||
      (input && typeof input === "object" && "credentials" in input && input.credentials) ||
      "same-origin",
    signal: streamAbort.signal,
  };
  const cacheOpt =
    (init && typeof init === "object" && init.cache) ||
    (input && typeof input === "object" && "cache" in input ? input.cache : undefined);
  if (cacheOpt) {
    fetchInit.cache = cacheOpt;
  }

  async function fetchPartWithRetry(url) {
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await ORIG_FETCH(url, fetchInit);
        if (res.status >= 500 && attempt === 0 && !streamAbort.signal.aborted) {
          await new Promise((r) => setTimeout(r, 300));
          continue;
        }
        return res;
      } catch (err) {
        lastErr = err;
        if (attempt === 0 && !streamAbort.signal.aborted && (!callerSignal || !callerSignal.aborted)) {
          await new Promise((r) => setTimeout(r, 300));
          continue;
        }
        return { __fetchError: err };
      }
    }
    return { __fetchError: lastErr || new TypeError("Failed to fetch") };
  }

  // Bounded 2-chunk pipeline: inspect part 0 cleanly before opening a 200 stream, then
  // prefetch part (i+1) while streaming part i to avoid HTTP/3 QUIC multi-stream drops.
  const pendingResponses = new Array(partUrls.length);
  function getPartPromise(idx) {
    if (idx < 0 || idx >= partUrls.length) return null;
    if (!pendingResponses[idx]) {
      pendingResponses[idx] = fetchPartWithRetry(partUrls[idx]);
    }
    return pendingResponses[idx];
  }

  const firstResp = await getPartPromise(0);
  if (!firstResp || firstResp.__fetchError) {
    const firstErr = (firstResp && firstResp.__fetchError) || streamAbort.signal.reason || new TypeError("Failed to fetch");
    if (!streamAbort.signal.aborted) streamAbort.abort(firstErr);
    throw firstErr;
  }
  if (!firstResp.ok || !firstResp.body) {
    const chunkErr = new Error(\`Failed loading WASM chunk (\${firstResp.status}): \${firstResp.url}\`);
    if (!streamAbort.signal.aborted) streamAbort.abort(chunkErr);
    return firstResp;
  }

  let partIndex = 1;
  if (partUrls.length > 1) getPartPromise(1);
  let activeReader = firstResp.body.getReader();

  const stream = new ReadableStream({
    async pull(controller) {
      while (true) {
        if (streamAbort.signal.aborted) {
          controller.error(streamAbort.signal.reason || new DOMException("Aborted", "AbortError"));
          return;
        }
        if (!activeReader) {
          if (partIndex >= partUrls.length) {
            controller.close();
            return;
          }
          const curIdx = partIndex++;
          if (curIdx + 1 < partUrls.length) getPartPromise(curIdx + 1);
          const resp = await getPartPromise(curIdx);
          if (!resp || resp.__fetchError) {
            const chunkErr = (resp && resp.__fetchError) || streamAbort.signal.reason || new DOMException("Aborted", "AbortError");
            if (!streamAbort.signal.aborted) streamAbort.abort(chunkErr);
            controller.error(chunkErr);
            return;
          }
          if (!resp.ok || !resp.body) {
            const chunkErr = new Error(\`Failed loading WASM chunk (\${resp.status}): \${resp.url}\`);
            if (!streamAbort.signal.aborted) streamAbort.abort(chunkErr);
            controller.error(chunkErr);
            return;
          }
          activeReader = resp.body.getReader();
        }
        try {
          const { done, value } = await activeReader.read();
          if (done) {
            activeReader = null;
            continue;
          }
          controller.enqueue(value);
          return;
        } catch (readErr) {
          if (!streamAbort.signal.aborted) streamAbort.abort(readErr);
          controller.error(readErr);
          return;
        }
      }
    },
    cancel(reason) {
      streamAbort.abort(reason);
      if (activeReader) {
        activeReader.cancel(reason).catch(() => {});
        activeReader = null;
      }
    },
  });

  return new Response(stream, {
    status: 200,
    statusText: "OK",
    headers: {
      "Content-Type": "application/wasm",
      "Content-Length": String(meta.size),
    },
  });
}

globalThis.fetch = function chunkedWasmFetch(input, init) {
  const meta = resolveChunkEntry(input);
  if (meta) {
    return buildChunkedResponse(meta, input, init);
  }
  return ORIG_FETCH(input, init);
};
`;
}

function patchHtmlForChunks(htmlPath, chunkMap) {
  let html = fs.readFileSync(htmlPath, 'utf8');
  const splitFiles = Object.keys(chunkMap);

  // Trunk emits <link rel="preload" href="./..._bg.wasm" ... integrity="..."> which would 404
  // or fail SRI once the large .wasm is replaced by <=20 MiB chunks.
  for (const relPath of splitFiles) {
    const escaped = relPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const linkRe = new RegExp(`<link\\b[^>]*href=["'](?:\\.\\/)?${escaped}(?:\\?[^"']*)?["'][^>]*>`, 'gi');
    html = html.replace(linkRe, '');
  }

  const shimTag = '<script type="module" src="./wasm-chunk-fetch.js"></script>';
  if (!html.includes('wasm-chunk-fetch.js')) {
    if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/(<head[^>]*>)/i, `$1\n  ${shimTag}`);
    } else {
      html = `${shimTag}\n${html}`;
    }
  }

  fs.writeFileSync(htmlPath, html, 'utf8');
}

function patchWorkersAndServiceWorker(appDir, chunkMap) {
  const splitEntries = Object.entries(chunkMap);
  for (const filePath of walkFiles(appDir)) {
    const rel = path.relative(appDir, filePath).replace(/\\/g, '/');
    if (rel === 'wasm-chunk-fetch.js') continue;

    if (/worker.*\.js$/i.test(path.basename(filePath))) {
      let src = fs.readFileSync(filePath, 'utf8');
      const referencesSplit = splitEntries.some(([wasmRel]) => src.includes(path.basename(wasmRel)));
      if (referencesSplit && !src.includes('wasm-chunk-fetch.js')) {
        let relFetch = path.relative(path.dirname(filePath), path.join(appDir, 'wasm-chunk-fetch.js')).replace(/\\/g, '/');
        if (!relFetch.startsWith('.')) relFetch = `./${relFetch}`;
        src = `import "${relFetch}";\n${src}`;
        fs.writeFileSync(filePath, src, 'utf8');
      }
    }

    if (path.basename(filePath) === 'sw.js') {
      let sw = fs.readFileSync(filePath, 'utf8');
      let updated = false;
      for (const [wasmRel] of splitEntries) {
        const targetRef = `./${wasmRel}`;
        if (sw.includes(targetRef)) {
          // Only precache the lightweight fetch shim in FILES so install ({ cache: "reload" })
          // never double-downloads 80+ MiB of .wasm.part-* chunks concurrently with initial page load.
          sw = sw.replace(`"${targetRef}"`, '"./wasm-chunk-fetch.js"');
          updated = true;
        }
      }
      if (updated) {
        sw = sw.replace(/(const VERSION\s*=\s*")([^"]+)(")/, '$1$2-chunked$3');
        fs.writeFileSync(filePath, sw, 'utf8');
      }
    }
  }
}

function splitLargeWasmFiles(appDir, chunkSizeBytes) {
  const chunkMap = {};
  for (const filePath of walkFiles(appDir)) {
    if (!filePath.endsWith('.wasm')) continue;
    const stat = fs.statSync(filePath);
    if (stat.size <= chunkSizeBytes) continue;

    const relPath = path.relative(appDir, filePath).replace(/\\/g, '/');
    const data = fs.readFileSync(filePath);
    const parts = [];
    let partIndex = 0;

    for (let offset = 0; offset < data.length; offset += chunkSizeBytes) {
      const slice = data.subarray(offset, Math.min(offset + chunkSizeBytes, data.length));
      const suffix = String(partIndex).padStart(2, '0');
      const partRel = `${relPath}.part-${suffix}`;
      fs.writeFileSync(path.join(appDir, partRel), slice);
      parts.push(partRel);
      partIndex += 1;
    }

    fs.rmSync(filePath, { force: true });
    chunkMap[relPath] = { size: stat.size, parts };
    console.log(
      `  [CHUNK] ${relPath} (${(stat.size / 1024 / 1024).toFixed(2)} MiB) -> ${parts.length} parts`
    );
  }

  if (Object.keys(chunkMap).length > 0) {
    fs.writeFileSync(
      path.join(appDir, 'wasm-chunk-fetch.js'),
      buildChunkFetchScript(chunkMap),
      'utf8'
    );
    const indexPath = path.join(appDir, 'index.html');
    if (fs.existsSync(indexPath)) {
      patchHtmlForChunks(indexPath, chunkMap);
    }
    patchWorkersAndServiceWorker(appDir, chunkMap);
  }
}

function fixUpstreamPackageLayout(appDir, slug) {
  // PhotoCraft places wasm-bindgen glue under app/ while snippets/ stays at the archive root.
  const rootSnippets = path.join(appDir, 'snippets');
  const subAppDir = path.join(appDir, 'app');
  const subSnippets = path.join(subAppDir, 'snippets');
  if (fs.existsSync(rootSnippets) && fs.existsSync(subAppDir) && !fs.existsSync(subSnippets)) {
    fs.cpSync(rootSnippets, subSnippets, { recursive: true });
  }

  if (slug === 'effectcraft') {
    const configPath = path.join(appDir, 'effectcraft-config.json');
    if (!fs.existsSync(configPath)) {
      fs.writeFileSync(configPath, '{"startup":"last"}\n', 'utf8');
    }
  }

  if (slug === 'photocraft') {
    const fontsDir = path.join(appDir, 'fonts');
    const manifestPath = path.join(fontsDir, 'manifest.txt');
    if (!fs.existsSync(manifestPath)) {
      fs.mkdirSync(fontsDir, { recursive: true });
      fs.writeFileSync(
        manifestPath,
        '# family | style | file | scripts | licence | licence file | sha256 | source\n',
        'utf8'
      );
    }
  }
}

function installCloudBridge(appDir) {
  const bridgeSrc = path.join(ROOT, 'assets', 'js', 'wasm-cloud-bridge.js');
  if (!fs.existsSync(bridgeSrc)) {
    throw new Error(`Missing runtime bridge asset: ${bridgeSrc}`);
  }
  const bridgeDest = path.join(appDir, 'wasm-cloud-bridge.js');
  fs.copyFileSync(bridgeSrc, bridgeDest);

  // Inject worker OPFS/IDB namespace shim into top-level Web Worker entry scripts.
  for (const filePath of walkFiles(appDir)) {
    const base = path.basename(filePath);
    if (!/worker.*\.js$/i.test(base) || filePath === bridgeDest) continue;
    if (/wasm-chunk-fetch\.js$/i.test(base)) continue;
    // Skip wasm-bindgen glue libraries (`*_bg.js` / `-<hex>.js`) except `*_loader.js` and `worker.js`.
    if (base !== 'worker.js' && !/worker.*_loader\.js$/i.test(base)) continue;
    let src = fs.readFileSync(filePath, 'utf8');
    if (src.includes('wasm-cloud-bridge.js')) continue;
    const relBridge = path
      .relative(path.dirname(filePath), bridgeDest)
      .replace(/\\/g, '/');
    const importPath = relBridge.startsWith('.') ? relBridge : `./${relBridge}`;
    src = `import "${importPath}";\n${src}`;
    fs.writeFileSync(filePath, src, 'utf8');
  }

  const indexPath = path.join(appDir, 'index.html');
  if (fs.existsSync(indexPath)) {
    let html = fs.readFileSync(indexPath, 'utf8');
    const bridgeTag = '<script src="./wasm-cloud-bridge.js"></script>';
    if (!html.includes('wasm-cloud-bridge.js')) {
      if (html.includes('<script type="module" src="./wasm-chunk-fetch.js"></script>')) {
        html = html.replace(
          '<script type="module" src="./wasm-chunk-fetch.js"></script>',
          `<script type="module" src="./wasm-chunk-fetch.js"></script>\n  ${bridgeTag}`
        );
      } else if (/<head[^>]*>/i.test(html)) {
        html = html.replace(/(<head[^>]*>)/i, `$1\n  ${bridgeTag}`);
      } else {
        html = `${bridgeTag}\n${html}`;
      }
      fs.writeFileSync(indexPath, html, 'utf8');
    }
  }

  const swPath = path.join(appDir, 'sw.js');
  if (fs.existsSync(swPath)) {
    const chunkShimPath = path.join(appDir, 'wasm-chunk-fetch.js');
    const hashInput = fs.existsSync(chunkShimPath)
      ? Buffer.concat([fs.readFileSync(bridgeSrc), fs.readFileSync(chunkShimPath)])
      : fs.readFileSync(bridgeSrc);
    const bridgeHash = crypto
      .createHash('sha256')
      .update(hashInput)
      .digest('hex')
      .slice(0, 8);
    let sw = fs.readFileSync(swPath, 'utf8');
    if (!sw.includes('./wasm-cloud-bridge.js')) {
      sw = sw.replace(/(const FILES\s*=\s*\[)/, '$1"./wasm-cloud-bridge.js", ');
    }
    sw = sw.replace(
      /ignoreSearch:\s*req\.mode\s*===\s*["']navigate["']/,
      'ignoreSearch: req.mode === "navigate" || url.searchParams.has("craftNs")'
    );
    sw = sw.replace(/(const VERSION\s*=\s*")([^"]+)(")/, `$1$2-bridge-${bridgeHash}$3`);
    fs.writeFileSync(swPath, sw, 'utf8');
  }
}

function copyStaticBaseToDist() {
  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(DIST_DIR, { recursive: true });

  for (const item of STATIC_ROOT_ITEMS) {
    const src = path.join(ROOT, item);
    if (!fs.existsSync(src)) continue;
    fs.cpSync(src, path.join(DIST_DIR, item), { recursive: true });
  }
}

function verifyDistLimits(manifest) {
  const files = walkFiles(DIST_DIR);
  const maxBytes = manifest.cloudflareMaxFileBytes;
  const maxFiles = manifest.cloudflareMaxFiles;
  const violations = [];
  let totalBytes = 0;
  let largest = { file: '', size: 0 };

  for (const filePath of files) {
    const size = fs.statSync(filePath).size;
    totalBytes += size;
    if (size > largest.size) {
      largest = { file: path.relative(DIST_DIR, filePath), size };
    }
    if (size > maxBytes) {
      violations.push(`${path.relative(DIST_DIR, filePath)} (${(size / 1024 / 1024).toFixed(2)} MiB)`);
    }
  }

  console.log('\n=== Cloudflare Pages Limit Check ===');
  console.log(`Total files : ${files.length} / ${maxFiles}`);
  console.log(`Total size  : ${(totalBytes / 1024 / 1024).toFixed(2)} MiB`);
  console.log(
    `Largest file: ${largest.file} (${(largest.size / 1024 / 1024).toFixed(2)} MiB / ${(maxBytes / 1024 / 1024).toFixed(0)} MiB limit)`
  );

  if (files.length > maxFiles) {
    throw new Error(`Exceeded Cloudflare Pages file count limit: ${files.length} > ${maxFiles}`);
  }
  if (violations.length > 0) {
    throw new Error(`Files exceeding 25 MiB limit:\n${violations.join('\n')}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

  if (args.verifyOnly) {
    verifyDistLimits(manifest);
    return;
  }

  if (args.sync || args.checkOnly) {
    const changed = await syncManifest(manifest, {
      checkOnly: args.checkOnly,
      appFilter: args.appFilter,
    });
    if (args.checkOnly && !args.build) {
      if (process.env.GITHUB_OUTPUT) {
        fs.appendFileSync(process.env.GITHUB_OUTPUT, `has_updates=${changed}\n`, 'utf8');
      }
      return;
    }
  }

  if (args.build || (!args.sync && !args.checkOnly)) {
    copyStaticBaseToDist();
    const appsRoot = path.join(DIST_DIR, 'apps');
    fs.mkdirSync(appsRoot, { recursive: true });

    const targets = args.appFilter
      ? manifest.apps.filter((a) => args.appFilter.includes(a.slug))
      : manifest.apps;

    for (const app of targets) {
      console.log(`\nPreparing ${app.name} (${app.tag})...`);
      const zipPath = await ensureCachedZip(app);
      const appDir = path.join(appsRoot, app.slug);
      extractArchiveToAppDir(zipPath, appDir);
      removePrecompressedAndPerAppServerConfigs(appDir);
      fixUpstreamPackageLayout(appDir, app.slug);
      splitLargeWasmFiles(appDir, manifest.chunkThresholdBytes);
      installCloudBridge(appDir);
    }

    verifyDistLimits(manifest);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
