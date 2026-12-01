import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('SpringBoard UI, Fullpage Window & Preferences Contract', () => {
  it('exposes complete iPadOS/iOS SpringBoard and Fullpage Window Host DOM structure in index.html', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const requiredIds = [
      'sbClock',
      'sbDoneEditBtn',
      'sbEdgePrev',
      'sbEdgeNext',
      'tool-grid',
      'sbSettingsTile',
      'sbPageDots',
      'sbDock',
      'sbDockItems',
      'sbLaunchpadBtn',
      'sbQuickOverlay',
      'sbQuickActions',
      'sbQuickOpenBtn',
      'sbQuickTabBtn',
      'sbQuickPinBtn',
      'sbQuickEditBtn',
      'sbLibraryModal',
      'tool-search-input',
      'sbLibraryGrid',
      'sbSettingsModal',
      'craftCloudBar',
      'tool-filter-bar',
      'sbIconStyleChoices',
      'sbWallpaperChoices',
      'sbDockManagerList',
      'sbAppWindowHost',
      'sbAppBackdrop',
      'sbAppWindow',
      'sbAppWindowTitle',
      'sbAppWindowIcon',
      'sbAppFrames',
      'sbAppCloseBtn',
      'sbAppMinBtn',
      'sbAppExpandBtn',
      'sbAppReloadBtn',
      'sbAppTabLink',
      'sbAppHomeIndicator',
    ];

    for (const id of requiredIds) {
      assert.ok(html.includes(`id="${id}"`), `index.html missing SpringBoard element #${id}`);
    }

    assert.ok(html.includes('assets/js/ios-theme.js'), 'index.html must load assets/js/ios-theme.js');
    for (const wp of ['wallpaper-home.jpg', 'wallpaper-light.png', 'wallpaper-midnight.png']) {
      assert.ok(fs.existsSync(path.join(ROOT, 'assets/img/springboard', wp)), `Missing SpringBoard wallpaper: ${wp}`);
    }
  });

  it('defines multi-page carousel, Liquid Glass window, and embedded tool CSS rules in ipados-glass.css', () => {
    const mainCss = fs.readFileSync(path.join(ROOT, 'assets/css/main.css'), 'utf8');
    assert.match(mainCss, /@import\s+["']\.\/ipados-glass\.css["'];/);

    const css = fs.readFileSync(path.join(ROOT, 'assets/css/ipados-glass.css'), 'utf8');
    for (const token of [
      '--sb-pages:',
      '--sb-cols:',
      '--sb-page:',
      '--sb-drag-x:',
      '#tool-grid.sb-grid.is-swiping',
      '.sb-app-window',
      '.sb-app-window.is-floating',
      '.sb-window-pill',
      '.sb-home-indicator',
      'html.sb-in-window body.service-details-page #footer',
      'html.sb-in-window body.service-details-page .craft-page-header .craft-header-left',
      'touch-action: pan-y',
    ]) {
      assert.ok(css.includes(token), `ipados-glass.css missing expected SpringBoard/Window token: ${token}`);
    }
  });

  it('wires ios-theme.js across all 35 tools and marks embedded iframe documents with sb-in-window', () => {
    const themeSrc = fs.readFileSync(path.join(ROOT, 'assets/js/ios-theme.js'), 'utf8');
    const toolFiles = fs.readdirSync(path.join(ROOT, 'tools')).filter((f) => f.endsWith('.html'));
    assert.equal(toolFiles.length, 35);
    for (const file of toolFiles) {
      const html = fs.readFileSync(path.join(ROOT, 'tools', file), 'utf8');
      assert.ok(html.includes('../assets/js/ios-theme.js'), `${file} missing ../assets/js/ios-theme.js`);
    }

    const createSandbox = (embedded) => {
      const classSet = new Set();
      const attrs = new Map();
      const docEl = {
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => attrs.get(k) || null,
        removeAttribute: (k) => attrs.delete(k),
        classList: {
          add: (...cls) => cls.forEach((c) => classSet.add(c)),
          contains: (c) => classSet.has(c),
        },
      };
      const store = new Map([['__ios_theme_v1', 'light']]);
      const win = {
        addEventListener: () => {},
        localStorage: {
          getItem: (k) => store.get(k) || null,
          setItem: (k, v) => store.set(k, String(v)),
        },
        document: {
          readyState: 'complete',
          documentElement: docEl,
          querySelector: () => null,
          querySelectorAll: () => [],
          addEventListener: () => {},
        },
      };
      win.self = win;
      win.top = embedded ? {} : win;
      vm.runInNewContext(themeSrc, {
        window: win,
        document: win.document,
        localStorage: win.localStorage,
      });
      return { classSet, attrs };
    };

    const standalone = createSandbox(false);
    assert.equal(standalone.classSet.has('sb-in-window'), false);
    assert.equal(standalone.attrs.get('data-theme'), 'light');

    const embedded = createSandbox(true);
    assert.equal(embedded.classSet.has('sb-in-window'), true);
    assert.equal(embedded.attrs.get('data-theme'), 'light');
  });

  it('ships D1 migration and auth preference route wiring for per-account SpringBoard layouts', () => {
    const migration = fs.readFileSync(path.join(ROOT, 'migrations/0002_user_preferences.sql'), 'utf8');
    assert.match(migration, /CREATE TABLE IF NOT EXISTS user_preferences/i);
    assert.match(migration, /user_id TEXT PRIMARY KEY/i);
    assert.match(migration, /springboard_json TEXT NOT NULL/i);

    const routeSrc = fs.readFileSync(path.join(ROOT, 'functions/api/auth/[[route]].ts'), 'utf8');
    assert.ok(routeSrc.includes("action === 'preferences'"));
    assert.ok(routeSrc.includes('sanitizeSpringboardPayload'));
    assert.ok(routeSrc.includes('ensureUserPreferencesTable'));

    const mainJs = fs.readFileSync(path.join(ROOT, 'assets/js/main.js'), 'utf8');
    for (const sym of [
      'openAppWindow',
      'minimizeAppWindow',
      'closeAppWindow',
      'computeMorphKeyframes',
      'applyRubberBand',
      'updateGridCarouselPosition',
    ]) {
      assert.ok(mainJs.includes(sym), `main.js missing expected SpringBoard function ${sym}`);
    }
  });
});
