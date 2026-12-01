import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('Site Manifest & Asset Integrity', () => {
  it('verifies all 35 homepage tool cards match existing tools/*.html files and category filter counts', () => {
    const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const hrefs = [...indexHtml.matchAll(/href="(tools\/[^"]+\.html)"/g)].map((m) => m[1]);
    assert.equal(hrefs.length, 35, `Expected 35 tool links on index.html, found ${hrefs.length}`);
    assert.equal(new Set(hrefs).size, 35, 'Duplicate tool hrefs found on index.html');

    for (const rel of hrefs) {
      assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing tool page referenced by index.html: ${rel}`);
    }

    const graphicsCount = (indexHtml.match(/data-category="graphics"/g) || []).length;
    const mediaCount = (indexHtml.match(/data-category="media"/g) || []).length;
    const officeCount = (indexHtml.match(/data-category="office"/g) || []).length;
    assert.equal(graphicsCount, 4);
    assert.equal(mediaCount, 3);
    assert.equal(officeCount, 5);
    assert.ok(indexHtml.includes('All (35)'));
    assert.ok(indexHtml.includes('Utilities (23)'));
  });

  it('verifies craft-apps.json aligns with tools/<slug>.html workbench shells', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'craft-apps.json'), 'utf8'));
    assert.equal(manifest.apps.length, 12);

    const requiredIds = [
      'craftShell',
      'craftFrame',
      'craftVersionLink',
      'craftLoadingState',
      'craftErrorState',
      'craftRetryBtn',
      'craftReloadBtn',
      'craftFullscreenBtn',
      'craftCloudActions',
    ];

    for (const app of manifest.apps) {
      const htmlPath = path.join(ROOT, 'tools', `${app.slug}.html`);
      assert.ok(fs.existsSync(htmlPath), `Missing Craft workbench HTML for ${app.slug}`);
      const html = fs.readFileSync(htmlPath, 'utf8');
      assert.ok(html.includes(`data-slug="${app.slug}"`), `${app.slug}.html missing data-slug attribute`);
      assert.ok(html.includes(`data-name="${app.name}"`), `${app.slug}.html data-name does not match "${app.name}"`);
      assert.ok(html.includes(`data-repo="${app.repo}"`), `${app.slug}.html missing data-repo attribute`);
      assert.ok(html.includes(`href="../apps/${app.slug}/"`), `${app.slug}.html missing Open Tab standalone link`);
      assert.ok(html.includes('name="twitter:card"'), `${app.slug}.html missing twitter:card meta tag`);
      assert.ok(/allow="[^"]*autoplay[^"]*"/.test(html), `${app.slug}.html iframe allow missing autoplay`);
      for (const reqId of requiredIds) {
        assert.ok(html.includes(`id="${reqId}"`), `${app.slug}.html missing required #${reqId}`);
      }
    }
  });

  it('verifies all local CSS/JS assets and sitemap.xml URLs align cleanly on disk', () => {
    const toolFiles = fs.readdirSync(path.join(ROOT, 'tools')).filter((f) => f.endsWith('.html'));
    assert.equal(toolFiles.length, 35);

    const checkLocalAssets = (html, baseDir, label) => {
      const refs = [
        ...html.matchAll(/(?:from\s+['"]|<script[^>]+src=['"]|<link[^>]+href=['"]|<img[^>]+src=['"])([^'"#?]+\.(?:js|css|png|jpg|jpeg|webp|svg|ico))(?:\?[^'"]*)?['"]/gi),
      ].map((m) => m[1]);
      for (const relRef of refs) {
        if (relRef.startsWith('http://') || relRef.startsWith('https://') || relRef.startsWith('data:') || relRef.startsWith('blob:')) continue;
        const resolved = relRef.startsWith('/') ? path.join(ROOT, relRef.slice(1)) : path.resolve(baseDir, relRef);
        assert.ok(fs.existsSync(resolved), `${label} references missing asset: ${relRef}`);
      }
      const sideLinks = [...html.matchAll(/class="sidebar-tool-link"[^>]+href="([^"]+)"|href="([^"]+)"[^>]+class="sidebar-tool-link"/g)]
        .map((m) => m[1] || m[2])
        .filter(Boolean);
      for (const href of sideLinks) {
        assert.ok(fs.existsSync(path.resolve(baseDir, href)), `${label} broken sidebar-tool-link: ${href}`);
      }
    };

    const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    checkLocalAssets(indexHtml, ROOT, 'index.html');
    const fourOhFourPath = path.join(ROOT, '404.html');
    assert.ok(fs.existsSync(fourOhFourPath), 'Missing root 404.html for Cloudflare Pages');
    const fourOhFourHtml = fs.readFileSync(fourOhFourPath, 'utf8');
    checkLocalAssets(fourOhFourHtml, ROOT, '404.html');
    assert.match(fourOhFourHtml, /<meta[^>]+name="robots"[^>]+noindex/i);
    assert.match(fourOhFourHtml, /href="\/"/);

    // Verify all CSS @import and url(...) font/asset references resolve cleanly on disk
    const cssFiles = [
      path.join(ROOT, 'assets/css/main.css'),
      path.join(ROOT, 'assets/css/ipados-glass.css'),
      path.join(ROOT, 'assets/css/cloud-modal.css'),
      path.join(ROOT, 'assets/css/craft-workbench.css'),
      path.join(ROOT, 'assets/vendor/fonts/fonts.css'),
    ];
    for (const cssPath of cssFiles) {
      if (!fs.existsSync(cssPath)) continue;
      const css = fs.readFileSync(cssPath, 'utf8');
      for (const m of css.matchAll(/url\(\s*['"]?([^'")?#]+)['"]?(?:\?[^'")#]*)?(?:#[^'")]*)?\s*\)/gi)) {
        const assetRel = m[1].trim();
        if (!assetRel || assetRel.startsWith('data:') || assetRel.startsWith('http')) continue;
        const resolved = assetRel.startsWith('/') ? path.join(ROOT, assetRel.slice(1)) : path.resolve(path.dirname(cssPath), assetRel);
        assert.ok(fs.existsSync(resolved), `${path.relative(ROOT, cssPath)} references missing asset: ${assetRel}`);
      }
    }
    assert.ok(fs.existsSync(path.join(ROOT, 'assets/vendor/pdfjs/pdf.worker.min.js')));
    assert.ok(fs.existsSync(path.join(ROOT, 'craft-apps.json')));

    const headersText = fs.readFileSync(path.join(ROOT, '_headers'), 'utf8');
    assert.match(headersText, /Cross-Origin-Opener-Policy:\s*same-origin/);
    assert.match(headersText, /Cross-Origin-Embedder-Policy:\s*credentialless/);
    assert.match(headersText, /X-Content-Type-Options:\s*nosniff/);
    assert.match(headersText, /Referrer-Policy:\s*strict-origin-when-cross-origin/);
    assert.equal((headersText.match(/X-Frame-Options:\s*SAMEORIGIN/g) || []).length, 1, 'Expected single X-Frame-Options: SAMEORIGIN under /* without duplicate in /apps/*');
    assert.equal((headersText.match(/frame-ancestors\s+'self'/g) || []).length, 1, 'Expected single CSP frame-ancestors under /* without duplicate in /apps/*');
    assert.match(headersText, /\/apps\/\*[\s\S]*Cache-Control:\s*no-cache/);
    assert.match(headersText, /\/apps\/\*[\s\S]*X-Robots-Tag:\s*noindex,\s*nofollow/);

    const robotsTxt = fs.readFileSync(path.join(ROOT, 'robots.txt'), 'utf8');
    assert.ok(robotsTxt.includes('Sitemap: https://tools.widifirmaan.web.id/sitemap.xml'));
    assert.ok(robotsTxt.includes('Disallow: /api/'));
    assert.ok(robotsTxt.includes('Disallow: /apps/'));

    const checkSeoMeta = (html, label) => {
      assert.match(html, /<title>[^<]{5,}<\/title>/, `${label} missing <title>`);
      assert.match(html, /meta[^>]+name="description"[^>]+content="[^"]{10,}"/, `${label} missing description`);
      assert.match(html, /link[^>]+rel="canonical"[^>]+href="https:\/\/tools\.widifirmaan\.web\.id\//, `${label} missing canonical`);
      assert.match(html, /meta[^>]+property="og:title"/, `${label} missing og:title`);
      assert.match(html, /meta[^>]+name="twitter:card"/, `${label} missing twitter:card`);
    };
    checkSeoMeta(indexHtml, 'index.html');
    for (const file of toolFiles) {
      const html = fs.readFileSync(path.join(ROOT, 'tools', file), 'utf8');
      checkLocalAssets(html, path.join(ROOT, 'tools'), file);
      checkSeoMeta(html, file);
    }

    const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
    assert.equal(locs.length, 36, `Expected 36 URLs in sitemap.xml, got ${locs.length}`);
    assert.equal(new Set(locs).size, 36, 'Duplicate URLs found in sitemap.xml');
    assert.ok(locs.every((u) => !u.includes('/apps/') && !/\.html$/i.test(u)), 'sitemap.xml must exclude /apps/ and .html suffixes');
    assert.ok(locs.includes('https://tools.widifirmaan.web.id/'), 'sitemap.xml missing homepage URL');
    for (const file of toolFiles) {
      const slug = file.replace(/\.html$/, '');
      const cleanUrl = `https://tools.widifirmaan.web.id/tools/${slug}`;
      assert.ok(locs.includes(cleanUrl), `sitemap.xml missing clean URL ${cleanUrl}`);
    }
  });
});
