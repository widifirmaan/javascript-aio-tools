/**
* Template Name: SnapFolio
* Template URL: https://bootstrapmade.com/snapfolio-bootstrap-portfolio-template/
* Updated: Jul 21 2025 with Bootstrap v5.3.7
* Author: BootstrapMade.com
* License: https://bootstrapmade.com/license/
*/

(function() {
  "use strict";

  /**
   * Header toggle
   */
  const headerToggleBtn = document.querySelector('.header-toggle');

  function headerToggle() {
    const header = document.querySelector('#header');
    if (header) header.classList.toggle('header-show');
    if (headerToggleBtn) {
      headerToggleBtn.classList.toggle('bi-list');
      headerToggleBtn.classList.toggle('bi-x');
    }
  }
  if (headerToggleBtn) {
    headerToggleBtn.addEventListener('click', headerToggle);
  }

  /**
   * Hide mobile nav on same-page/hash links
   */
  document.querySelectorAll('#navmenu a').forEach(navmenu => {
    navmenu.addEventListener('click', () => {
      if (document.querySelector('.header-show')) {
        headerToggle();
      }
    });

  });

  /**
   * Toggle mobile nav dropdowns
   */
  document.querySelectorAll('.navmenu .toggle-dropdown').forEach(navmenu => {
    navmenu.addEventListener('click', function(e) {
      e.preventDefault();
      this.parentNode.classList.toggle('active');
      this.parentNode.nextElementSibling.classList.toggle('dropdown-active');
      e.stopImmediatePropagation();
    });
  });

  /**
   * Preloader
   */
  const preloader = document.querySelector('#preloader');
  if (preloader) {
    const removePreloader = () => {
      if (preloader.parentNode) preloader.remove();
    };
    if (document.readyState === 'complete') {
      removePreloader();
    } else {
      window.addEventListener('load', removePreloader);
      setTimeout(removePreloader, 1200);
    }
  }

  /**
   * Scroll top button
   */
  let scrollTop = document.querySelector('.scroll-top');

  function toggleScrollTop() {
    if (scrollTop) {
      window.scrollY > 100 ? scrollTop.classList.add('active') : scrollTop.classList.remove('active');
    }
  }
  if (scrollTop) {
    scrollTop.addEventListener('click', (e) => {
      e.preventDefault();
      window.scrollTo({
        top: 0,
        behavior: 'smooth'
      });
    });
  }

  window.addEventListener('load', toggleScrollTop);
  document.addEventListener('scroll', toggleScrollTop);

  /**
   * Animation on scroll function and init
   */
  function aosInit() {
    if (typeof AOS !== 'undefined') {
      AOS.init({
        duration: 600,
        easing: 'ease-in-out',
        once: true,
        mirror: false
      });
    }
  }
  if (document.readyState === 'complete') {
    aosInit();
  } else {
    window.addEventListener('load', aosInit);
  }

  /**
   * Init typed.js
   */
  const selectTyped = document.querySelector('.typed');
  if (selectTyped && typeof Typed !== 'undefined') {
    let typed_strings = selectTyped.getAttribute('data-typed-items') || '';
    typed_strings = typed_strings.split(',');
    new Typed('.typed', {
      strings: typed_strings,
      loop: true,
      typeSpeed: 100,
      backSpeed: 50,
      backDelay: 2000
    });
  }

  /**
   * Initiate Pure Counter
   */
  if (typeof PureCounter !== 'undefined') {
    new PureCounter();
  }

  /**
   * Animate the skills items on reveal
   */
  let skillsAnimation = document.querySelectorAll('.skills-animation');
  if (typeof Waypoint !== 'undefined') {
    skillsAnimation.forEach((item) => {
      new Waypoint({
        element: item,
        offset: '80%',
        handler: function(direction) {
          let progress = item.querySelectorAll('.progress .progress-bar');
          progress.forEach(el => {
            el.style.width = el.getAttribute('aria-valuenow') + '%';
          });
        }
      });
    });
  }

  /**
   * Initiate glightbox
   */
  if (typeof GLightbox !== 'undefined') {
    GLightbox({
      selector: '.glightbox'
    });
  }

  /**
   * Init isotope layout and filters
   */
  if (typeof Isotope !== 'undefined' && typeof imagesLoaded !== 'undefined') {
    document.querySelectorAll('.isotope-layout').forEach(function(isotopeItem) {
      let layout = isotopeItem.getAttribute('data-layout') ?? 'masonry';
      let filter = isotopeItem.getAttribute('data-default-filter') ?? '*';
      let sort = isotopeItem.getAttribute('data-sort') ?? 'original-order';

      let initIsotope;
      imagesLoaded(isotopeItem.querySelector('.isotope-container'), function() {
        initIsotope = new Isotope(isotopeItem.querySelector('.isotope-container'), {
          itemSelector: '.isotope-item',
          layoutMode: layout,
          filter: filter,
          sortBy: sort
        });
      });

      isotopeItem.querySelectorAll('.isotope-filters li').forEach(function(filters) {
        filters.addEventListener('click', function() {
          isotopeItem.querySelector('.isotope-filters .filter-active').classList.remove('filter-active');
          this.classList.add('filter-active');
          initIsotope.arrange({
            filter: this.getAttribute('data-filter')
          });
          if (typeof aosInit === 'function') {
            aosInit();
          }
        }, false);
      });

    });
  }

  /**
   * Init swiper sliders
   */
  function initSwiper() {
    if (typeof Swiper === 'undefined') return;
    document.querySelectorAll(".init-swiper").forEach(function(swiperElement) {
      let config = JSON.parse(
        swiperElement.querySelector(".swiper-config").innerHTML.trim()
      );

      if (swiperElement.classList.contains("swiper-tab")) {
        initSwiperWithCustomPagination(swiperElement, config);
      } else {
        new Swiper(swiperElement, config);
      }
    });
  }

  window.addEventListener("load", initSwiper);

  /**
   * Correct scrolling position upon page load for URLs containing hash links.
   */
  function safeHashTarget(hash) {
    if (!hash || hash.length < 2) return null;
    try {
      return document.querySelector(hash);
    } catch {
      return null;
    }
  }

  window.addEventListener('load', function(e) {
    const initialTarget = safeHashTarget(window.location.hash);
    if (initialTarget) {
      setTimeout(() => {
        const scrollMarginTop = parseInt(getComputedStyle(initialTarget).scrollMarginTop, 10) || 0;
        window.scrollTo({
          top: initialTarget.offsetTop - scrollMarginTop,
          behavior: 'smooth'
        });
      }, 100);
    }
  });

  /**
   * Navmenu Scrollspy
   */
  let navmenulinks = document.querySelectorAll('.navmenu a');

  function navmenuScrollspy() {
    navmenulinks.forEach(navmenulink => {
      const section = safeHashTarget(navmenulink.hash);
      if (!section) return;
      let position = window.scrollY + 200;
      if (position >= section.offsetTop && position <= (section.offsetTop + section.offsetHeight)) {
        document.querySelectorAll('.navmenu a.active').forEach(link => link.classList.remove('active'));
        navmenulink.classList.add('active');
      } else {
        navmenulink.classList.remove('active');
      }
    })
  }
  window.addEventListener('load', navmenuScrollspy);
  document.addEventListener('scroll', navmenuScrollspy);

  // ---------------------------------------------------------------------------
  // 1-on-1 iPadOS 26/27 & iOS 26/27 SpringBoard Launcher Engine
  // ---------------------------------------------------------------------------
  const sbClock = document.getElementById('sbClock');
  if (sbClock) {
    const updateClock = () => {
      const now = new Date();
      const timeStr = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      const dateStr = now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      sbClock.textContent = `${timeStr}  ${dateStr}`;
    };
    updateClock();
    setInterval(updateClock, 30000);
  }

  const filterBar = document.getElementById('tool-filter-bar');
  const toolGrid = document.getElementById('tool-grid');
  if (toolGrid) {
    const MAX_DOCK_DESKTOP = 6;
    const MAX_DOCK_MOBILE = 4;
    const PREF_STORAGE_PREFIX = '__sb_layout_v1:';
    const DEFAULT_DOCK_SLUGS = ['image-compressor', 'photocraft', 'figcraft', 'settings', 'pdf-tools', 'wordcraft'];

    const rawCards = Array.from(toolGrid.children).filter((el) => el.tagName === 'DIV');
    const settingsTile = document.getElementById('sbSettingsTile');
    const appMap = new Map();
    const defaultOrder = [];

    rawCards.forEach((card) => {
      const link = card.querySelector('a.stretched-link');
      const iconEl = card.querySelector('.service-icon i');
      const descEl = card.querySelector('p');
      if (!link) return;
      const href = link.getAttribute('href') || '';
      const slug = href.replace(/^tools\//, '').replace(/\.html$/i, '');
      card.dataset.slug = slug;
      defaultOrder.push(slug);
      appMap.set(slug, {
        slug,
        href,
        title: link.textContent.trim(),
        desc: descEl ? descEl.textContent.trim() : '',
        iconClass: iconEl ? iconEl.className : 'bi bi-app',
        category: card.dataset.category || 'utilities',
        card,
      });

      // Add pin badge + running indicator inside each card
      const innerCard = card.querySelector('.service-card');
      if (innerCard && !innerCard.querySelector('.sb-pin-badge')) {
        const pinBadge = document.createElement('button');
        pinBadge.type = 'button';
        pinBadge.className = 'sb-pin-badge';
        pinBadge.title = 'Pin to Dock';
        pinBadge.setAttribute('aria-label', `Pin ${link.textContent.trim()} to Dock`);
        pinBadge.innerHTML = '<i class="bi bi-plus" aria-hidden="true"></i>';
        pinBadge.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          pinToDock(slug);
        });
        innerCard.appendChild(pinBadge);
      }
      if (innerCard && !innerCard.querySelector('.sb-running-dot')) {
        const runDot = document.createElement('span');
        runDot.className = 'sb-running-dot';
        runDot.setAttribute('aria-hidden', 'true');
        innerCard.appendChild(runDot);
      }
    });

    appMap.set('settings', {
      slug: 'settings',
      href: '#settings',
      title: 'Settings',
      desc: 'Account, Cloud, Appearance, Home Screen & Dock preferences',
      iconClass: 'bi bi-gear-wide-connected',
      category: 'system',
      card: settingsTile,
    });

    const sbBody = document.body;
    const sbMain = document.querySelector('.sb-main');
    const sbViewport = document.getElementById('services');
    const edgePrevEl = document.getElementById('sbEdgePrev');
    const edgeNextEl = document.getElementById('sbEdgeNext');
    const pageDotsEl = document.getElementById('sbPageDots');
    const dockEl = document.getElementById('sbDock');
    const dockItemsEl = document.getElementById('sbDockItems');
    const doneEditBtn = document.getElementById('sbDoneEditBtn');
    const syncStatusEl = document.getElementById('sbSyncStatus');

    const appWindowHost = document.getElementById('sbAppWindowHost');
    const appBackdropEl = document.getElementById('sbAppBackdrop');
    const appWindowEl = document.getElementById('sbAppWindow');
    const appWindowTitle = document.getElementById('sbAppWindowTitle');
    const appWindowIcon = document.getElementById('sbAppWindowIcon');
    const appFramesWrap = document.getElementById('sbAppFrames');
    const appCloseBtn = document.getElementById('sbAppCloseBtn');
    const appMinBtn = document.getElementById('sbAppMinBtn');
    const appExpandBtn = document.getElementById('sbAppExpandBtn');
    const appReloadBtn = document.getElementById('sbAppReloadBtn');
    const appTabLink = document.getElementById('sbAppTabLink');
    const appHomeIndicator = document.getElementById('sbAppHomeIndicator');

    const quickOverlay = document.getElementById('sbQuickOverlay');
    const quickMenu = document.getElementById('sbQuickActions');
    const quickTitle = document.getElementById('sbQuickActionsTitle');
    const quickOpenBtn = document.getElementById('sbQuickOpenBtn');
    const quickTabBtn = document.getElementById('sbQuickTabBtn');
    const quickPinBtn = document.getElementById('sbQuickPinBtn');
    const quickPinLabel = document.getElementById('sbQuickPinLabel');
    const quickEditBtn = document.getElementById('sbQuickEditBtn');

    const libraryModal = document.getElementById('sbLibraryModal');
    const libraryCloseBtn = document.getElementById('sbLibraryCloseBtn');
    const launchpadBtn = document.getElementById('sbLaunchpadBtn');
    const libraryGrid = document.getElementById('sbLibraryGrid');
    const searchInput = document.getElementById('tool-search-input');
    const searchClearBtn = document.getElementById('tool-search-clear');
    const searchEmptyEl = document.getElementById('tool-search-empty');
    const searchResetBtn = document.getElementById('tool-search-reset-btn');

    const settingsModal = document.getElementById('sbSettingsModal');
    const settingsCloseBtn = document.getElementById('sbSettingsCloseBtn');
    const settingsDoneBtn = document.getElementById('sbSettingsDoneBtn');
    const settingsHeading = document.getElementById('sbSettingsHeading');
    const dockManagerList = document.getElementById('sbDockManagerList');
    const settingsAppList = document.getElementById('sbSettingsAppList');

    let currentPage = 0;
    let activeCategory = 'all';
    let searchQuery = '';
    let isEditing = false;
    let draggedSlug = null;
    let draggedFrom = null;
    let edgeFlipTimer = null;
    let quickTargetSlug = '';
    let saveSyncTimer = null;
    const MAX_RUNNING_FRAMES = 6;
    const runningFrames = new Map();
    const runningOrder = [];
    let activeAppSlug = null;
    let isAppFloating = false;
    let activeWindowAnim = null;
    let windowAnimSeq = 0;
    let dismissSafetyTimer = null;

    function cancelWindowAnimation() {
      windowAnimSeq += 1;
      if (dismissSafetyTimer) {
        clearTimeout(dismissSafetyTimer);
        dismissSafetyTimer = null;
      }
      if (activeWindowAnim) {
        activeWindowAnim.cancel();
        activeWindowAnim = null;
      }
    }

    function syncRunningIndicators() {
      rawCards.forEach((card) => {
        card.classList.toggle('is-running', runningFrames.has(card.dataset.slug));
      });
      if (dockItemsEl) {
        dockItemsEl.querySelectorAll('.sb-dock__item').forEach((wrap) => {
          const btn = wrap.querySelector('.sb-dock__btn');
          if (btn) btn.classList.toggle('is-running', runningFrames.has(wrap.dataset.slug));
        });
      }
    }

    function findIconOriginEl(slug) {
      if (!slug) return null;
      const gridCard = appMap.get(slug)?.card;
      if (gridCard && gridCard.classList.contains('is-current-page') && !gridCard.classList.contains('sb-page-hidden')) {
        const iconBox = gridCard.querySelector('.service-icon');
        if (iconBox) return iconBox;
      }
      if (dockItemsEl) {
        const dockBtn = dockItemsEl.querySelector(`.sb-dock__item[data-slug="${slug}"] .sb-dock__btn`);
        if (dockBtn && dockBtn.offsetParent !== null) return dockBtn;
      }
      return gridCard ? gridCard.querySelector('.service-icon') || gridCard : null;
    }

    function computeMorphKeyframes(originEl) {
      if (!appWindowEl) return null;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const targetRect = appWindowEl.getBoundingClientRect();
      const originRect = originEl
        ? originEl.getBoundingClientRect()
        : { left: vw / 2 - 34, top: vh / 2 - 34, width: 68, height: 68 };
      const dx = originRect.left + originRect.width / 2 - (targetRect.left + targetRect.width / 2);
      const dy = originRect.top + originRect.height / 2 - (targetRect.top + targetRect.height / 2);
      const sx = Math.max(0.04, originRect.width / Math.max(1, targetRect.width));
      const sy = Math.max(0.04, originRect.height / Math.max(1, targetRect.height));
      return {
        fromTransform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
        targetRadius: getComputedStyle(appWindowEl).borderRadius || '22px',
      };
    }

    function updateHistoryAppParam(slug, replace = false) {
      try {
        const url = new URL(window.location.href);
        if (slug) url.searchParams.set('app', slug);
        else url.searchParams.delete('app');
        const nextUrl = url.pathname + url.search + url.hash;
        if (replace) window.history.replaceState({ sbApp: slug || null }, '', nextUrl);
        else window.history.pushState({ sbApp: slug || null }, '', nextUrl);
      } catch {
        // Ignore history restrictions cleanly.
      }
    }

    function openAppWindow(slug, originEl, opts = {}) {
      const item = appMap.get(slug);
      if (!item || slug === 'settings') return;
      if (!appWindowHost || !appWindowEl || !appFramesWrap) {
        window.location.href = item.href;
        return;
      }
      if (isEditing) setEditMode(false);
      hideQuickActions();
      closeLibrary();
      closeSettings();
      cancelWindowAnimation();

      activeAppSlug = slug;
      if (appWindowTitle) appWindowTitle.textContent = item.title;
      if (appTabLink) appTabLink.setAttribute('href', item.href);
      if (appWindowIcon) {
        appWindowIcon.innerHTML = '';
        const mini = document.createElement('i');
        mini.className = item.iconClass;
        mini.style.color = getIconAccent(slug);
        appWindowIcon.appendChild(mini);
      }

      // Mount or foreground cached app iframe (preserving state across minimize/switch)
      let frame = runningFrames.get(slug);
      if (!frame) {
        frame = document.createElement('iframe');
        frame.className = 'sb-app-frame';
        frame.src = item.href;
        frame.title = `${item.title} workspace`;
        frame.dataset.appSlug = slug;
        frame.setAttribute('allow', 'fullscreen; autoplay; clipboard-read; clipboard-write; microphone; camera');
        frame.setAttribute('allowfullscreen', '');
        appFramesWrap.appendChild(frame);
        runningFrames.set(slug, frame);
      }
      const orderIdx = runningOrder.indexOf(slug);
      if (orderIdx !== -1) runningOrder.splice(orderIdx, 1);
      runningOrder.push(slug);
      while (runningOrder.length > MAX_RUNNING_FRAMES) {
        const evicted = runningOrder.shift();
        if (evicted && evicted !== slug) {
          const deadFrame = runningFrames.get(evicted);
          if (deadFrame) deadFrame.remove();
          runningFrames.delete(evicted);
        }
      }

      runningFrames.forEach((f, s) => {
        f.hidden = s !== slug;
      });

      const wasHidden = appWindowHost.hidden;
      appWindowHost.hidden = false;
      appWindowEl.classList.toggle('is-floating', isAppFloating && window.innerWidth >= 992);
      sbBody.classList.add('sb-app-active');
      syncRunningIndicators();

      if (opts.updateHistory !== false) {
        updateHistoryAppParam(slug, !!opts.replaceHistory);
      }

      const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (wasHidden && !reduced && typeof appWindowEl.animate === 'function' && !opts.skipAnimation) {
        const morph = computeMorphKeyframes(originEl || findIconOriginEl(slug));
        if (morph) {
          const seq = ++windowAnimSeq;
          const anim = appWindowEl.animate(
            [
              { transform: morph.fromTransform, borderRadius: '26px', opacity: 0.65 },
              { transform: 'translate3d(0, 0, 0) scale(1, 1)', borderRadius: morph.targetRadius, opacity: 1 },
            ],
            { duration: 380, easing: 'cubic-bezier(0.22, 1.06, 0.36, 1)' }
          );
          activeWindowAnim = anim;
          anim.onfinish = () => {
            if (seq === windowAnimSeq) activeWindowAnim = null;
          };
        }
      }
    }

    function dismissAppWindow({ destroy = false, updateHistory = true } = {}) {
      if (!activeAppSlug || !appWindowHost || appWindowHost.hidden) return;
      const slug = activeAppSlug;
      cancelWindowAnimation();

      const finish = () => {
        if (dismissSafetyTimer) {
          clearTimeout(dismissSafetyTimer);
          dismissSafetyTimer = null;
        }
        appWindowHost.hidden = true;
        sbBody.classList.remove('sb-app-active');
        if (destroy) {
          const frame = runningFrames.get(slug);
          if (frame) frame.remove();
          runningFrames.delete(slug);
          const idx = runningOrder.indexOf(slug);
          if (idx !== -1) runningOrder.splice(idx, 1);
        }
        activeAppSlug = null;
        syncRunningIndicators();
        if (updateHistory) updateHistoryAppParam(null, false);
      };

      const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!reduced && appWindowEl && typeof appWindowEl.animate === 'function') {
        const morph = computeMorphKeyframes(findIconOriginEl(slug));
        if (morph) {
          const seq = ++windowAnimSeq;
          sbBody.classList.remove('sb-app-active');
          const anim = appWindowEl.animate(
            [
              { transform: 'translate3d(0, 0, 0) scale(1, 1)', borderRadius: morph.targetRadius, opacity: 1 },
              { transform: morph.fromTransform, borderRadius: '26px', opacity: 0 },
            ],
            { duration: 270, easing: 'cubic-bezier(0.32, 0, 0.24, 1)', fill: 'forwards' }
          );
          activeWindowAnim = anim;
          const settle = () => {
            if (seq !== windowAnimSeq) return;
            windowAnimSeq += 1;
            if (activeWindowAnim === anim) {
              anim.cancel();
              activeWindowAnim = null;
            }
            finish();
          };
          anim.onfinish = settle;
          dismissSafetyTimer = setTimeout(settle, 310);
          return;
        }
      }
      finish();
    }

    function minimizeAppWindow(updateHistory = true) {
      dismissAppWindow({ destroy: false, updateHistory });
    }

    function closeAppWindow(updateHistory = true) {
      dismissAppWindow({ destroy: true, updateHistory });
    }

    let layoutState = {
      order: [...defaultOrder],
      dock: [...DEFAULT_DOCK_SLUGS],
      iconStyle: 'dark',
      wallpaper: 'ocean',
    };

    function getAccountNamespace() {
      try {
        const st = window.__CRAFT_CLOUD_STATE__;
        if (st && st.authenticated && st.user && st.user.id) {
          return {
            ns: 'u_' + String(st.user.id).replace(/[^a-zA-Z0-9_-]/g, ''),
            authenticated: true,
            email: st.user.email || '',
          };
        }
      } catch {
        // Ignore state probe errors cleanly.
      }
      return { ns: 'guest', authenticated: false, email: '' };
    }

    function normalizeLayoutState(raw) {
      const incoming = raw && typeof raw === 'object' ? raw : {};
      const validSet = new Set(defaultOrder);
      const nextOrder = [];
      if (Array.isArray(incoming.order)) {
        for (const s of incoming.order) {
          if (validSet.has(s) && !nextOrder.includes(s)) nextOrder.push(s);
        }
      }
      for (const s of defaultOrder) {
        if (!nextOrder.includes(s)) nextOrder.push(s);
      }

      const nextDock = [];
      if (Array.isArray(incoming.dock)) {
        for (const s of incoming.dock) {
          if ((validSet.has(s) || s === 'settings') && !nextDock.includes(s) && nextDock.length < MAX_DOCK_DESKTOP) {
            nextDock.push(s);
          }
        }
      }
      if (nextDock.length === 0) {
        nextDock.push(...DEFAULT_DOCK_SLUGS);
      }

      const iconStyle =
        incoming.iconStyle === 'light' || incoming.iconStyle === 'clear' || incoming.iconStyle === 'dark'
          ? incoming.iconStyle
          : 'dark';
      const wallpaper =
        incoming.wallpaper === 'pearl' || incoming.wallpaper === 'midnight' || incoming.wallpaper === 'ocean'
          ? incoming.wallpaper
          : 'ocean';

      return { order: nextOrder, dock: nextDock, iconStyle, wallpaper };
    }

    function getItemsPerPage() {
      return window.innerWidth >= 992 ? 24 : 20;
    }

    function getVisibleGridItems() {
      const ordered = layoutState.order
        .map((slug) => appMap.get(slug)?.card)
        .filter((card) => card && !card.classList.contains('d-none'));
      if (settingsTile && activeCategory === 'all') {
        ordered.push(settingsTile);
      }
      return ordered;
    }

    function applyAppearance() {
      sbBody.dataset.iconStyle = layoutState.iconStyle;
      sbBody.dataset.wallpaper = layoutState.wallpaper;

      document.querySelectorAll('[data-icon-style-choice]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.iconStyleChoice === layoutState.iconStyle);
      });
      document.querySelectorAll('[data-wallpaper-choice]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.wallpaperChoice === layoutState.wallpaper);
      });
    }

    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setTimeout(() => persistLayout(), 20);
      });
    });

    function updateEdgeZones(totalPages) {
      const pages = totalPages || Math.max(1, Math.ceil(getVisibleGridItems().length / getItemsPerPage()));
      if (edgePrevEl) edgePrevEl.classList.toggle('is-available', currentPage > 0);
      if (edgeNextEl) edgeNextEl.classList.toggle('is-available', currentPage < pages - 1);
    }

    function getColsPerRow() {
      return window.innerWidth >= 992 ? 6 : 4;
    }

    function updateGridCarouselPosition(totalPages) {
      const pages = totalPages || Math.max(1, Math.ceil(getVisibleGridItems().length / getItemsPerPage()));
      toolGrid.style.setProperty('--sb-pages', String(pages));
      toolGrid.style.setProperty('--sb-cols', String(getColsPerRow()));
      toolGrid.style.setProperty('--sb-page', String(currentPage));
      getVisibleGridItems().forEach((el, idx) => {
        const pageIdx = Math.floor(idx / getItemsPerPage());
        el.dataset.sbPage = String(pageIdx);
        el.classList.toggle('is-current-page', pageIdx === currentPage);
      });
    }

    function renderGrid() {
      // Reorder DOM nodes to match layoutState.order (keeping settingsTile at end)
      layoutState.order.forEach((slug) => {
        const entry = appMap.get(slug);
        if (entry && entry.card) {
          toolGrid.appendChild(entry.card);
        }
      });
      if (settingsTile) toolGrid.appendChild(settingsTile);

      const cols = getColsPerRow();
      const perPage = getItemsPerPage();
      const visibleItems = getVisibleGridItems();
      const totalPages = Math.max(1, Math.ceil(visibleItems.length / perPage));
      if (currentPage >= totalPages) currentPage = totalPages - 1;
      if (currentPage < 0) currentPage = 0;

      rawCards.forEach((c) => {
        c.classList.add('sb-page-hidden');
        c.classList.remove('is-current-page');
        c.style.gridColumn = '';
        c.style.gridRow = '';
      });
      if (settingsTile) {
        settingsTile.classList.add('sb-page-hidden');
        settingsTile.classList.remove('is-current-page');
        settingsTile.style.gridColumn = '';
        settingsTile.style.gridRow = '';
      }

      visibleItems.forEach((el, idx) => {
        const pageIdx = Math.floor(idx / perPage);
        const slotIdx = idx % perPage;
        el.classList.remove('sb-page-hidden');
        el.style.gridColumn = String(pageIdx * cols + (slotIdx % cols) + 1);
        el.style.gridRow = String(Math.floor(slotIdx / cols) + 1);
        el.dataset.sbPage = String(pageIdx);
        el.classList.toggle('is-current-page', pageIdx === currentPage);
      });

      // Update pin badges & active dot visibility
      rawCards.forEach((card) => {
        const slug = card.dataset.slug;
        const badge = card.querySelector('.sb-pin-badge');
        if (badge) {
          badge.style.visibility = layoutState.dock.includes(slug) ? 'hidden' : 'visible';
        }
        card.classList.toggle('is-running', runningFrames.has(slug));
      });

      toolGrid.style.setProperty('--sb-drag-x', '0px');
      updateGridCarouselPosition(totalPages);
      updateEdgeZones(totalPages);
      renderPageDots(totalPages);
    }

    function renderPageDots(totalPages) {
      if (!pageDotsEl) return;
      pageDotsEl.innerHTML = '';
      for (let i = 0; i < totalPages; i++) {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = `sb-page-dot${i === currentPage ? ' is-active' : ''}`;
        dot.setAttribute('role', 'tab');
        dot.setAttribute('aria-selected', String(i === currentPage));
        dot.setAttribute('aria-label', `Home Screen page ${i + 1}`);
        dot.addEventListener('click', () => goToPage(i));
        pageDotsEl.appendChild(dot);
      }
    }

    function goToPage(nextPage) {
      const perPage = getItemsPerPage();
      const totalPages = Math.max(1, Math.ceil(getVisibleGridItems().length / perPage));
      const clamped = Math.max(0, Math.min(totalPages - 1, nextPage));
      const changed = clamped !== currentPage;
      currentPage = clamped;
      toolGrid.classList.remove('is-swiping');
      toolGrid.style.setProperty('--sb-drag-x', '0px');
      updateGridCarouselPosition(totalPages);
      if (changed) {
        updateEdgeZones(totalPages);
        renderPageDots(totalPages);
      }
    }

    function getIconAccent(slug) {
      const item = appMap.get(slug);
      if (!item) return '#64d2ff';
      if (slug === 'settings') return '#8e8e93';
      if (item.category === 'graphics') return '#bf5af2';
      if (item.category === 'media') return '#ff375f';
      if (item.category === 'office') return '#0a84ff';
      const palette = ['#30d158', '#64d2ff', '#ff9f0a', '#5e5ce6'];
      const idx = Math.max(0, layoutState.order.indexOf(slug));
      return palette[idx % palette.length];
    }

    function renderDock() {
      if (!dockItemsEl) return;
      dockItemsEl.innerHTML = '';
      layoutState.dock.forEach((slug) => {
        const item = appMap.get(slug);
        if (!item) return;

        const wrap = document.createElement('div');
        wrap.className = 'sb-dock__item';
        wrap.dataset.slug = slug;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `sb-dock__btn${runningFrames.has(slug) ? ' is-running' : ''}`;
        btn.draggable = isEditing;
        btn.title = item.title;
        btn.setAttribute('aria-label', `Launch ${item.title}`);

        const icon = document.createElement('i');
        icon.className = item.iconClass;
        icon.style.color = getIconAccent(slug);
        icon.setAttribute('aria-hidden', 'true');
        btn.appendChild(icon);

        btn.addEventListener('click', (e) => {
          if (isEditing) {
            e.preventDefault();
            return;
          }
          if (slug === 'settings') {
            openSettings('account');
          } else {
            openAppWindow(slug, btn);
          }
        });

        btn.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          openQuickActions(slug, e.clientX, e.clientY);
        });

        attachDragHandlers(btn, slug, 'dock');

        const unpin = document.createElement('button');
        unpin.type = 'button';
        unpin.className = 'sb-unpin-badge';
        unpin.title = `Remove ${item.title} from Dock`;
        unpin.setAttribute('aria-label', `Remove ${item.title} from Dock`);
        unpin.innerHTML = '<i class="bi bi-dash" aria-hidden="true"></i>';
        unpin.addEventListener('click', (e) => {
          e.stopPropagation();
          unpinFromDock(slug);
        });

        wrap.append(btn, unpin);
        dockItemsEl.appendChild(wrap);
      });
    }

    function renderDockManager() {
      if (!dockManagerList) return;
      dockManagerList.innerHTML = '';
      const allSlugs = [...layoutState.order, 'settings'];
      allSlugs.forEach((slug) => {
        const item = appMap.get(slug);
        if (!item) return;
        const pinned = layoutState.dock.includes(slug);
        const row = document.createElement('div');
        row.className = 'sb-dock-manager-item';

        const label = document.createElement('span');
        label.className = 'text-truncate';
        label.textContent = item.title;

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = `sb-choice-pill${pinned ? ' is-active' : ''}`;
        toggleBtn.style.minHeight = '32px';
        toggleBtn.style.padding = '2px 12px';
        toggleBtn.style.fontSize = '12.5px';
        toggleBtn.textContent = pinned ? 'Pinned' : 'Pin';
        toggleBtn.addEventListener('click', () => {
          if (pinned) {
            unpinFromDock(slug);
          } else {
            pinToDock(slug);
          }
        });

        row.append(label, toggleBtn);
        dockManagerList.appendChild(row);
      });
    }

    function updateSyncStatusText(customText) {
      if (!syncStatusEl) return;
      if (customText) {
        syncStatusEl.textContent = customText;
        return;
      }
      const { authenticated, email } = getAccountNamespace();
      syncStatusEl.textContent = authenticated
        ? `Customized icon order, Dock pins, and appearance are synced to ${email}.`
        : 'Layout saved locally for Guest. Sign in to sync customized icon positions & Dock pins per account.';
    }

    function persistLayout() {
      const { ns, authenticated } = getAccountNamespace();
      const payload = {
        order: layoutState.order,
        dock: layoutState.dock,
        theme: document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
        iconStyle: layoutState.iconStyle,
        wallpaper: layoutState.wallpaper,
      };
      try {
        localStorage.setItem(PREF_STORAGE_PREFIX + ns, JSON.stringify(payload));
      } catch {
        // Ignore storage errors cleanly.
      }

      if (authenticated) {
        if (saveSyncTimer) clearTimeout(saveSyncTimer);
        saveSyncTimer = setTimeout(async () => {
          try {
            const res = await fetch('/api/auth/preferences', {
              method: 'PUT',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ springboard: payload }),
            });
            if (res.ok) {
              updateSyncStatusText();
            }
          } catch {
            // Keep local cache intact if offline.
          }
        }, 250);
      } else {
        updateSyncStatusText();
      }
    }

    async function loadAccountLayout() {
      const { ns, authenticated } = getAccountNamespace();
      let cached = null;
      try {
        const raw = localStorage.getItem(PREF_STORAGE_PREFIX + ns);
        if (raw) cached = JSON.parse(raw);
      } catch {
        cached = null;
      }

      layoutState = normalizeLayoutState(cached);
      applyAppearance();
      renderGrid();
      renderDock();
      renderDockManager();
      updateSyncStatusText();

      if (authenticated) {
        try {
          const res = await fetch('/api/auth/preferences', { credentials: 'same-origin', cache: 'no-cache' });
          if (res.ok) {
            const data = await res.json();
            if (data && data.springboard) {
              layoutState = normalizeLayoutState(data.springboard);
              try {
                localStorage.setItem(PREF_STORAGE_PREFIX + ns, JSON.stringify(data.springboard));
              } catch {
                // Ignore storage write errors.
              }
              applyAppearance();
              renderGrid();
              renderDock();
              renderDockManager();
            }
          }
        } catch {
          // Use cached local state when offline.
        }
      }
    }

    function pinToDock(slug) {
      if (!appMap.has(slug)) return;
      if (layoutState.dock.includes(slug)) return;
      const maxDock = window.innerWidth < 992 ? MAX_DOCK_MOBILE : MAX_DOCK_DESKTOP;
      const next = [...layoutState.dock];
      if (next.length >= maxDock) {
        let removeIdx = -1;
        for (let i = next.length - 1; i >= 0; i--) {
          if (next[i] !== 'settings') {
            removeIdx = i;
            break;
          }
        }
        if (removeIdx >= 0) next.splice(removeIdx, 1);
        else next.pop();
      }
      next.push(slug);
      layoutState.dock = next;
      renderDock();
      renderGrid();
      renderDockManager();
      persistLayout();
    }

    function unpinFromDock(slug) {
      if (layoutState.dock.length <= 1) return;
      layoutState.dock = layoutState.dock.filter((s) => s !== slug);
      renderDock();
      renderGrid();
      renderDockManager();
      persistLayout();
    }

    function reorderGridIcons(sourceSlug, targetSlug) {
      if (!sourceSlug || !targetSlug || sourceSlug === targetSlug) return;
      const fromIdx = layoutState.order.indexOf(sourceSlug);
      const toIdx = layoutState.order.indexOf(targetSlug);
      if (fromIdx < 0 || toIdx < 0) return;
      const next = [...layoutState.order];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      layoutState.order = next;
      renderGrid();
      renderDockManager();
      persistLayout();
    }

    function reorderDockIcons(sourceSlug, targetSlug) {
      if (!sourceSlug || !targetSlug || sourceSlug === targetSlug) return;
      const next = [...layoutState.dock];
      const toIdx = next.indexOf(targetSlug);
      if (toIdx < 0) return;
      const fromIdx = next.indexOf(sourceSlug);
      if (fromIdx >= 0) {
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
      } else {
        const maxDock = window.innerWidth < 992 ? MAX_DOCK_MOBILE : MAX_DOCK_DESKTOP;
        if (next.length >= maxDock) next.pop();
        next.splice(toIdx, 0, sourceSlug);
      }
      layoutState.dock = next;
      renderDock();
      renderGrid();
      renderDockManager();
      persistLayout();
    }

    function moveIconToPage(sourceSlug, targetPage) {
      if (!sourceSlug || !appMap.has(sourceSlug) || sourceSlug === 'settings') return;
      const fromIdx = layoutState.order.indexOf(sourceSlug);
      if (fromIdx < 0) return;
      const perPage = getItemsPerPage();
      const next = [...layoutState.order];
      const [moved] = next.splice(fromIdx, 1);
      const insertIdx = Math.max(0, Math.min(next.length, (targetPage + 1) * perPage - 1));
      next.splice(insertIdx, 0, moved);
      layoutState.order = next;
      currentPage = targetPage;
      renderGrid();
      renderDockManager();
      persistLayout();
    }

    function setEditMode(active) {
      isEditing = Boolean(active);
      sbBody.classList.toggle('sb-editing', isEditing);
      rawCards.forEach((card) => {
        card.setAttribute('draggable', isEditing ? 'true' : 'false');
      });
      if (dockItemsEl) {
        dockItemsEl.querySelectorAll('.sb-dock__btn').forEach((btn) => {
          btn.setAttribute('draggable', isEditing ? 'true' : 'false');
        });
      }
    }

    function clearEdgeFlipTimer() {
      if (edgeFlipTimer) {
        clearTimeout(edgeFlipTimer);
        edgeFlipTimer = null;
      }
      if (edgePrevEl) edgePrevEl.classList.remove('is-hot');
      if (edgeNextEl) edgeNextEl.classList.remove('is-hot');
    }

    function startDragSession(slug, source, el) {
      draggedSlug = slug;
      draggedFrom = source;
      sbBody.classList.add('sb-dragging-active');
      updateEdgeZones();
      if (el) el.classList.add('sb-dragging');
    }

    function endDragSession() {
      clearEdgeFlipTimer();
      sbBody.classList.remove('sb-dragging-active');
      document.querySelectorAll('.sb-dragging').forEach((n) => n.classList.remove('sb-dragging'));
      document.querySelectorAll('.sb-drop-target').forEach((n) => n.classList.remove('sb-drop-target'));
      draggedSlug = null;
      draggedFrom = null;
    }

    function attachDragHandlers(el, slug, source) {
      el.setAttribute('draggable', isEditing ? 'true' : 'false');
      el.addEventListener('dragstart', (e) => {
        if (!isEditing) {
          e.preventDefault();
          return;
        }
        startDragSession(slug, source, el);
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', slug);
        }
      });

      el.addEventListener('dragend', endDragSession);

      el.addEventListener('dragover', (e) => {
        if (!draggedSlug || draggedSlug === slug) return;
        e.preventDefault();
        el.classList.add('sb-drop-target');
      });

      el.addEventListener('dragleave', () => {
        el.classList.remove('sb-drop-target');
      });

      el.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.classList.remove('sb-drop-target');
        if (!draggedSlug || draggedSlug === slug) return;
        if (source === 'dock') {
          reorderDockIcons(draggedSlug, slug);
        } else if (source === 'grid') {
          if (draggedFrom === 'dock') {
            unpinFromDock(draggedSlug);
          }
          reorderGridIcons(draggedSlug, slug);
        }
      });
    }

    // Bind Edge Page-Flip Drop Zones for dragging icons across pages
    function bindEdgeDropZone(zoneEl, delta) {
      if (!zoneEl) return;
      zoneEl.addEventListener('dragenter', (e) => {
        if (!draggedSlug || !zoneEl.classList.contains('is-available')) return;
        e.preventDefault();
        if (edgeFlipTimer) return;
        zoneEl.classList.add('is-hot');
        edgeFlipTimer = setTimeout(() => {
          edgeFlipTimer = null;
          zoneEl.classList.remove('is-hot');
          goToPage(currentPage + delta);
        }, 420);
      });
      zoneEl.addEventListener('dragover', (e) => {
        if (!draggedSlug || !zoneEl.classList.contains('is-available')) return;
        e.preventDefault();
      });
      zoneEl.addEventListener('dragleave', (e) => {
        if (e.relatedTarget && zoneEl.contains(e.relatedTarget)) return;
        clearEdgeFlipTimer();
      });
      zoneEl.addEventListener('drop', (e) => {
        if (!draggedSlug) return;
        e.preventDefault();
        e.stopPropagation();
        const perPage = getItemsPerPage();
        const totalPages = Math.max(1, Math.ceil(getVisibleGridItems().length / perPage));
        const targetPage = Math.max(0, Math.min(totalPages - 1, currentPage + delta));
        if (draggedFrom === 'dock') unpinFromDock(draggedSlug);
        moveIconToPage(draggedSlug, targetPage);
        endDragSession();
      });
    }
    bindEdgeDropZone(edgePrevEl, -1);
    bindEdgeDropZone(edgeNextEl, 1);

    // Allow dropping an icon on empty viewport area of the current page to move it onto that page
    if (sbViewport) {
      sbViewport.addEventListener('dragover', (e) => {
        if (!draggedSlug || e.target.closest('.sb-edge-zone')) return;
        e.preventDefault();
      });
      sbViewport.addEventListener('drop', (e) => {
        if (!draggedSlug || e.target.closest('[data-slug]') || e.target.closest('.sb-edge-zone')) return;
        e.preventDefault();
        if (draggedFrom === 'dock') unpinFromDock(draggedSlug);
        moveIconToPage(draggedSlug, currentPage);
        endDragSession();
      });
    }

    // Bind drag, long-press Jiggle Mode, Touch Drag fallback, and Quick Actions on all grid items
    let activeTouchDrag = null;

    function startTouchDrag(slug, source, originEl, clientX, clientY) {
      const item = appMap.get(slug);
      if (!item) return;
      startDragSession(slug, source, originEl);
      const ghost = document.createElement('div');
      ghost.className = 'sb-touch-ghost sb-app-btn';
      const iconClone = originEl.querySelector('.service-icon, .sb-dock__btn');
      if (iconClone) {
        ghost.appendChild(iconClone.cloneNode(true));
      }
      ghost.style.left = `${clientX}px`;
      ghost.style.top = `${clientY}px`;
      document.body.appendChild(ghost);
      activeTouchDrag = { slug, source, ghost, hotEdge: 0 };
    }

    document.addEventListener('pointermove', (e) => {
      if (!activeTouchDrag) return;
      const { ghost } = activeTouchDrag;
      ghost.style.left = `${e.clientX}px`;
      ghost.style.top = `${e.clientY}px`;

      const hit = document.elementFromPoint(e.clientX, e.clientY);
      document.querySelectorAll('.sb-drop-target').forEach((n) => n.classList.remove('sb-drop-target'));

      const edgeDelta =
        e.clientX < 56 && currentPage > 0
          ? -1
          : e.clientX > window.innerWidth - 56 &&
              currentPage < Math.max(1, Math.ceil(getVisibleGridItems().length / getItemsPerPage())) - 1
            ? 1
            : 0;

      if (edgeDelta !== 0) {
        const z = edgeDelta < 0 ? edgePrevEl : edgeNextEl;
        if (z) z.classList.add('is-hot');
        if (activeTouchDrag.hotEdge !== edgeDelta) {
          clearEdgeFlipTimer();
          activeTouchDrag.hotEdge = edgeDelta;
          edgeFlipTimer = setTimeout(() => {
            edgeFlipTimer = null;
            if (activeTouchDrag) activeTouchDrag.hotEdge = 0;
            goToPage(currentPage + edgeDelta);
          }, 420);
        }
        return;
      }

      if (activeTouchDrag.hotEdge !== 0) {
        activeTouchDrag.hotEdge = 0;
        clearEdgeFlipTimer();
      }

      const dockHit = hit && hit.closest('#sbDock');
      const cardHit = hit && hit.closest('#tool-grid > div[data-slug]');
      const dockBtnHit = hit && hit.closest('#sbDockItems .sb-dock__item[data-slug]');
      if (dockBtnHit) dockBtnHit.classList.add('sb-drop-target');
      else if (dockHit) dockHit.classList.add('sb-drop-target');
      else if (cardHit && cardHit.dataset.slug !== activeTouchDrag.slug) cardHit.classList.add('sb-drop-target');
    });

    function finishTouchDrag(clientX, clientY) {
      if (!activeTouchDrag) return;
      const { slug, source, ghost } = activeTouchDrag;
      ghost.remove();
      activeTouchDrag = null;
      const hit = document.elementFromPoint(clientX, clientY);
      const dockBtnHit = hit && hit.closest('#sbDockItems .sb-dock__item[data-slug]');
      const dockHit = hit && hit.closest('#sbDock');
      const cardHit = hit && hit.closest('#tool-grid > div[data-slug]');

      if (dockBtnHit && dockBtnHit.dataset.slug) {
        reorderDockIcons(slug, dockBtnHit.dataset.slug);
      } else if (dockHit) {
        pinToDock(slug);
      } else if (cardHit && cardHit.dataset.slug && cardHit.dataset.slug !== slug) {
        if (source === 'dock') unpinFromDock(slug);
        reorderGridIcons(slug, cardHit.dataset.slug);
      } else if (hit && hit.closest('.sb-viewport')) {
        if (source === 'dock') unpinFromDock(slug);
        moveIconToPage(slug, currentPage);
      }
      endDragSession();
    }

    document.addEventListener('pointerup', (e) => {
      if (activeTouchDrag) finishTouchDrag(e.clientX, e.clientY);
    });
    document.addEventListener('pointercancel', () => {
      if (activeTouchDrag) {
        activeTouchDrag.ghost.remove();
        activeTouchDrag = null;
        endDragSession();
      }
    });

    rawCards.forEach((card) => {
      const slug = card.dataset.slug;
      const innerCard = card.querySelector('.service-card');
      const link = card.querySelector('a.stretched-link');
      if (!innerCard || !slug) return;

      attachDragHandlers(card, slug, 'grid');

      if (link) {
        link.draggable = false;
        link.addEventListener('click', (e) => {
          if (isEditing || sbViewport?.dataset.justSwiped === '1') {
            e.preventDefault();
            return;
          }
          if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
            e.preventDefault();
            openAppWindow(slug, innerCard.querySelector('.service-icon') || innerCard);
          }
        });
      }

      let pressTimer = null;
      let startX = 0;
      let startY = 0;
      innerCard.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        startX = e.clientX;
        startY = e.clientY;
        if (isEditing && e.pointerType === 'touch') {
          startTouchDrag(slug, 'grid', card, e.clientX, e.clientY);
          return;
        }
        pressTimer = setTimeout(() => {
          setEditMode(true);
          if (e.pointerType === 'touch') {
            startTouchDrag(slug, 'grid', card, startX, startY);
          }
        }, 520);
      });
      const cancelPress = () => {
        if (pressTimer) {
          clearTimeout(pressTimer);
          pressTimer = null;
        }
      };
      innerCard.addEventListener('pointermove', (e) => {
        if (pressTimer && (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10)) {
          cancelPress();
        }
      });
      innerCard.addEventListener('pointerup', cancelPress);
      innerCard.addEventListener('pointercancel', cancelPress);

      card.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openQuickActions(slug, e.clientX, e.clientY);
      });
    });

    if (dockEl) {
      dockEl.addEventListener('dragover', (e) => {
        if (!draggedSlug) return;
        e.preventDefault();
        dockEl.classList.add('sb-drop-target');
      });
      dockEl.addEventListener('dragleave', () => {
        dockEl.classList.remove('sb-drop-target');
      });
      dockEl.addEventListener('drop', (e) => {
        e.preventDefault();
        dockEl.classList.remove('sb-drop-target');
        if (draggedSlug && !e.target.closest('.sb-dock__btn')) {
          pinToDock(draggedSlug);
        }
      });
    }

    if (doneEditBtn) {
      doneEditBtn.addEventListener('click', () => setEditMode(false));
    }

    // Seamless iOS / iPadOS horizontal carousel swipe & trackpad momentum-aware wheel
    const swipeSurface = sbMain || sbViewport;
    if (swipeSurface && sbViewport) {
      let swipeStartX = 0;
      let swipeStartY = 0;
      let swipeStartTime = 0;
      let swipeLastX = 0;
      let swiping = false;
      let axisLock = null;
      let dragRafId = null;
      let pendingDragOffset = 0;

      let wheelAccumX = 0;
      let wheelSettling = false;
      let wheelLastPeak = 0;
      let wheelLastDir = 0;
      let wheelIdleTimer = null;
      let wheelSettleTimer = null;

      function applyRubberBand(dx, pageWidth) {
        const sign = dx < 0 ? -1 : 1;
        const abs = Math.abs(dx);
        return sign * (1 - 1 / (abs / (Math.max(1, pageWidth) * 0.55) + 1)) * (Math.max(1, pageWidth) * 0.35);
      }

      function scheduleDragOffset(px) {
        pendingDragOffset = px;
        if (dragRafId !== null) return;
        dragRafId = requestAnimationFrame(() => {
          dragRafId = null;
          toolGrid.style.setProperty('--sb-drag-x', `${pendingDragOffset.toFixed(1)}px`);
        });
      }

      swipeSurface.addEventListener('pointerdown', (e) => {
        if (
          isEditing ||
          sbBody.classList.contains('sb-app-active') ||
          e.button !== 0 ||
          e.target.closest('button.sb-pin-badge')
        ) {
          return;
        }
        swiping = true;
        axisLock = null;
        swipeStartX = e.clientX;
        swipeStartY = e.clientY;
        swipeLastX = e.clientX;
        swipeStartTime = Date.now();
      });

      window.addEventListener('pointermove', (e) => {
        if (!swiping || isEditing) return;
        const dx = e.clientX - swipeStartX;
        const dy = e.clientY - swipeStartY;
        swipeLastX = e.clientX;

        if (!axisLock) {
          if (Math.abs(dx) < 7 && Math.abs(dy) < 7) return;
          axisLock = Math.abs(dx) >= Math.abs(dy) * 0.9 ? 'h' : 'v';
        }
        if (axisLock !== 'h') return;

        toolGrid.classList.add('is-swiping');
        const totalPages = Math.max(1, Math.ceil(getVisibleGridItems().length / getItemsPerPage()));
        const pageWidth = Math.max(240, sbViewport.clientWidth || window.innerWidth);
        const atEdge = (currentPage === 0 && dx > 0) || (currentPage >= totalPages - 1 && dx < 0);
        scheduleDragOffset(atEdge ? applyRubberBand(dx, pageWidth) : dx);
      });

      const endSwipe = (clientX, committed) => {
        if (!swiping) return;
        swiping = false;
        if (dragRafId !== null) {
          cancelAnimationFrame(dragRafId);
          dragRafId = null;
        }
        const finalX = clientX || swipeLastX;
        const dx = finalX - swipeStartX;
        const pageWidth = Math.max(240, sbViewport.clientWidth || window.innerWidth);
        const elapsed = Math.max(1, Date.now() - swipeStartTime);
        const velocity = Math.abs(dx) / elapsed;
        const shouldFlip =
          committed &&
          axisLock === 'h' &&
          (Math.abs(dx) > Math.max(44, pageWidth * 0.14) || (Math.abs(dx) > 18 && velocity > 0.3));

        if (committed && axisLock === 'h' && Math.abs(dx) > 10) {
          sbViewport.dataset.justSwiped = '1';
          setTimeout(() => {
            delete sbViewport.dataset.justSwiped;
          }, 200);
        }

        toolGrid.classList.remove('is-swiping');
        toolGrid.style.setProperty('--sb-drag-x', '0px');
        if (shouldFlip) {
          goToPage(dx < 0 ? currentPage + 1 : currentPage - 1);
        }
        axisLock = null;
      };

      window.addEventListener('pointerup', (e) => endSwipe(e.clientX, true));
      window.addEventListener('pointercancel', () => endSwipe(0, false));

      // Momentum-aware two-finger horizontal wheel & Shift+Wheel pagination
      swipeSurface.addEventListener(
        'wheel',
        (e) => {
          if (sbBody.classList.contains('sb-app-active')) return;
          const horizontalDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
          if (Math.abs(horizontalDelta) < 4) return;
          e.preventDefault();

          const dir = horizontalDelta > 0 ? 1 : -1;
          if (wheelSettling) {
            // Swallow inertia tail from previous swipe unless user reversed cleanly
            if (dir === wheelLastDir && Math.abs(horizontalDelta) <= Math.max(wheelLastPeak * 0.9, 18)) {
              wheelLastPeak = Math.abs(horizontalDelta);
              clearTimeout(wheelSettleTimer);
              wheelSettleTimer = setTimeout(() => {
                wheelSettling = false;
              }, 140);
              return;
            }
            wheelSettling = false;
          }

          wheelAccumX += horizontalDelta;
          clearTimeout(wheelIdleTimer);

          if (Math.abs(wheelAccumX) >= 42) {
            const commitDir = wheelAccumX > 0 ? 1 : -1;
            wheelLastDir = commitDir;
            wheelLastPeak = Math.abs(horizontalDelta);
            wheelAccumX = 0;
            wheelSettling = true;
            toolGrid.classList.remove('is-swiping');
            toolGrid.style.setProperty('--sb-drag-x', '0px');
            clearTimeout(wheelSettleTimer);
            wheelSettleTimer = setTimeout(() => {
              wheelSettling = false;
            }, 260);
            goToPage(currentPage + commitDir);
            return;
          }

          const totalPages = Math.max(1, Math.ceil(getVisibleGridItems().length / getItemsPerPage()));
          const pageWidth = Math.max(240, sbViewport.clientWidth || window.innerWidth);
          const previewDx = -wheelAccumX;
          const atEdge = (currentPage === 0 && previewDx > 0) || (currentPage >= totalPages - 1 && previewDx < 0);
          toolGrid.classList.add('is-swiping');
          toolGrid.style.setProperty('--sb-drag-x', `${(atEdge ? applyRubberBand(previewDx, pageWidth) : previewDx).toFixed(1)}px`);

          wheelIdleTimer = setTimeout(() => {
            wheelAccumX = 0;
            toolGrid.classList.remove('is-swiping');
            toolGrid.style.setProperty('--sb-drag-x', '0px');
          }, 120);
        },
        { passive: false }
      );
    }

    // Quick Actions Popover (1:1 Figma Home Screen Quick Actions)
    function hideQuickActions() {
      if (quickMenu) quickMenu.hidden = true;
      if (quickOverlay) quickOverlay.hidden = true;
      quickTargetSlug = '';
    }

    function openQuickActions(slug, clientX, clientY) {
      const item = appMap.get(slug);
      if (!item || !quickMenu || !quickOverlay || !quickTitle) return;
      quickTargetSlug = slug;
      quickTitle.textContent = item.title;
      if (quickPinLabel) {
        quickPinLabel.textContent = layoutState.dock.includes(slug) ? 'Remove from Dock' : 'Pin to Dock';
      }
      if (quickTabBtn) {
        quickTabBtn.hidden = slug === 'settings';
      }
      const left = Math.min(clientX, window.innerWidth - 260);
      const top = Math.min(clientY, window.innerHeight - 220);
      quickMenu.style.left = `${Math.max(12, left)}px`;
      quickMenu.style.top = `${Math.max(12, top)}px`;
      quickOverlay.hidden = false;
      quickMenu.hidden = false;
    }

    if (quickOverlay) quickOverlay.addEventListener('click', hideQuickActions);
    if (quickOpenBtn) {
      quickOpenBtn.addEventListener('click', () => {
        const item = appMap.get(quickTargetSlug);
        hideQuickActions();
        if (!item) return;
        if (item.slug === 'settings') openSettings('account');
        else openAppWindow(item.slug, findIconOriginEl(item.slug));
      });
    }
    if (quickTabBtn) {
      quickTabBtn.addEventListener('click', () => {
        const item = appMap.get(quickTargetSlug);
        hideQuickActions();
        if (item && item.slug !== 'settings') window.open(item.href, '_blank', 'noopener,noreferrer');
      });
    }
    if (quickPinBtn) {
      quickPinBtn.addEventListener('click', () => {
        const slug = quickTargetSlug;
        hideQuickActions();
        if (!slug) return;
        if (layoutState.dock.includes(slug)) unpinFromDock(slug);
        else pinToDock(slug);
      });
    }
    if (quickEditBtn) {
      quickEditBtn.addEventListener('click', () => {
        hideQuickActions();
        setEditMode(true);
      });
    }

    // App Library / Spotlight Overlay (_Launch Pad)
    function renderLibraryApps() {
      if (!libraryGrid) return;
      const q = searchQuery.trim().toLowerCase();
      libraryGrid.innerHTML = '';
      let matches = 0;

      layoutState.order.forEach((slug) => {
        const item = appMap.get(slug);
        if (!item) return;
        const text = `${item.title} ${item.desc} ${item.category}`.toLowerCase();
        if (q && !text.includes(q)) return;
        matches += 1;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sb-library-app';
        btn.innerHTML = `
          <span class="sb-library-app__icon"><i class="${item.iconClass}" style="color:${getIconAccent(slug)}" aria-hidden="true"></i></span>
          <span></span>
        `;
        btn.lastElementChild.textContent = item.title;
        btn.addEventListener('click', () => {
          openAppWindow(slug, btn.querySelector('.sb-library-app__icon') || btn);
        });
        libraryGrid.appendChild(btn);
      });

      if (searchClearBtn) searchClearBtn.classList.toggle('visible', q.length > 0);
      if (searchEmptyEl) searchEmptyEl.classList.toggle('d-none', matches > 0);
    }

    function openLibrary() {
      if (!libraryModal) return;
      renderLibraryApps();
      libraryModal.hidden = false;
      if (searchInput) setTimeout(() => searchInput.focus(), 60);
    }

    function closeLibrary() {
      if (libraryModal) libraryModal.hidden = true;
    }

    if (launchpadBtn) launchpadBtn.addEventListener('click', openLibrary);
    if (libraryCloseBtn) libraryCloseBtn.addEventListener('click', closeLibrary);
    if (libraryModal) {
      libraryModal.addEventListener('click', (e) => {
        if (e.target === libraryModal) closeLibrary();
      });
    }
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        searchQuery = searchInput.value || '';
        renderLibraryApps();
      });
    }
    if (searchClearBtn && searchInput) {
      searchClearBtn.addEventListener('click', () => {
        searchQuery = '';
        searchInput.value = '';
        renderLibraryApps();
        searchInput.focus();
      });
    }
    if (searchResetBtn) {
      searchResetBtn.addEventListener('click', () => {
        searchQuery = '';
        if (searchInput) searchInput.value = '';
        renderLibraryApps();
      });
    }

    // Settings Split View Window (Account & Cloud, Appearance, Home Screen & Dock, Apps & Filter, About)
    const tabHeadings = {
      account: 'Account & Cloud',
      appearance: 'Appearance',
      layout: 'Home Screen & Dock',
      apps: 'Apps & Filter',
      about: 'About',
    };

    function switchSettingsTab(tab) {
      document.querySelectorAll('[data-settings-tab]').forEach((btn) => {
        btn.classList.toggle('is-selected', btn.dataset.settingsTab === tab);
      });
      document.querySelectorAll('[data-settings-panel]').forEach((panel) => {
        panel.hidden = panel.dataset.settingsPanel !== tab;
      });
      if (settingsHeading) settingsHeading.textContent = tabHeadings[tab] || 'Settings';
      if (tab === 'layout') renderDockManager();
      if (tab === 'apps') renderSettingsAppList();
    }

    function openSettings(tab = 'account') {
      if (!settingsModal) return;
      switchSettingsTab(tab);
      settingsModal.hidden = false;
    }

    function closeSettings() {
      if (settingsModal) settingsModal.hidden = true;
    }

    if (settingsTile) settingsTile.addEventListener('click', () => {
      if (!isEditing) openSettings('account');
    });
    if (settingsCloseBtn) settingsCloseBtn.addEventListener('click', closeSettings);
    if (settingsDoneBtn) settingsDoneBtn.addEventListener('click', closeSettings);
    if (settingsModal) {
      settingsModal.addEventListener('click', (e) => {
        if (e.target === settingsModal) closeSettings();
      });
    }
    document.querySelectorAll('[data-settings-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchSettingsTab(btn.dataset.settingsTab || 'account'));
    });

    // Appearance controls inside Settings
    document.querySelectorAll('[data-icon-style-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        layoutState.iconStyle = btn.dataset.iconStyleChoice || 'dark';
        applyAppearance();
        persistLayout();
      });
    });

    document.querySelectorAll('[data-wallpaper-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        layoutState.wallpaper = btn.dataset.wallpaperChoice || 'ocean';
        applyAppearance();
        persistLayout();
      });
    });

    const enterEditBtn = document.getElementById('sbEnterEditBtn');
    if (enterEditBtn) {
      enterEditBtn.addEventListener('click', () => {
        closeSettings();
        setEditMode(true);
      });
    }

    const resetLayoutBtn = document.getElementById('sbResetLayoutBtn');
    if (resetLayoutBtn) {
      resetLayoutBtn.addEventListener('click', () => {
        layoutState = normalizeLayoutState(null);
        currentPage = 0;
        applyAppearance();
        renderGrid();
        renderDock();
        renderDockManager();
        persistLayout();
      });
    }

    // Category filter inside Settings -> Apps & Filter (keeps #tool-filter-bar & #tool-grid in sync)
    function renderSettingsAppList() {
      if (!settingsAppList) return;
      settingsAppList.innerHTML = '';
      layoutState.order.forEach((slug) => {
        const item = appMap.get(slug);
        if (!item) return;
        if (activeCategory !== 'all' && item.category !== activeCategory) return;

        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'sb-dock-manager-item text-start';
        row.innerHTML = `<span class="text-truncate"></span><i class="bi bi-arrow-up-right" aria-hidden="true"></i>`;
        row.firstElementChild.textContent = item.title;
        row.addEventListener('click', () => {
          closeSettings();
          openAppWindow(slug, findIconOriginEl(slug));
        });
        settingsAppList.appendChild(row);
      });
    }

    if (filterBar) {
      const filterButtons = Array.from(filterBar.querySelectorAll('.tool-filter-btn'));
      filterButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
          activeCategory = btn.dataset.filter || 'all';
          filterButtons.forEach((b) => {
            const isActive = b === btn;
            b.classList.toggle('active', isActive);
            b.setAttribute('aria-pressed', String(isActive));
          });
          rawCards.forEach((card) => {
            const cat = card.dataset.category || 'utilities';
            card.classList.toggle('d-none', activeCategory !== 'all' && cat !== activeCategory);
          });
          currentPage = 0;
          renderGrid();
          renderSettingsAppList();
        });
      });
    }

    // App Window Controls (Close / Minimize / Fullpage <-> Floating / Reload / Home Indicator / Back History)
    if (appCloseBtn) appCloseBtn.addEventListener('click', () => closeAppWindow(true));
    if (appMinBtn) appMinBtn.addEventListener('click', () => minimizeAppWindow(true));
    if (appBackdropEl) {
      appBackdropEl.addEventListener('click', () => {
        if (isAppFloating && window.innerWidth >= 992) minimizeAppWindow(true);
      });
    }
    if (appExpandBtn) {
      appExpandBtn.addEventListener('click', () => {
        isAppFloating = !isAppFloating;
        if (appWindowEl) {
          appWindowEl.classList.toggle('is-floating', isAppFloating && window.innerWidth >= 992);
        }
        appExpandBtn.setAttribute('aria-pressed', String(isAppFloating));
      });
    }
    if (appReloadBtn) {
      appReloadBtn.addEventListener('click', () => {
        if (!activeAppSlug) return;
        const frame = runningFrames.get(activeAppSlug);
        const item = appMap.get(activeAppSlug);
        if (frame && item) {
          frame.src = item.href;
        }
      });
    }
    if (appHomeIndicator) {
      const indicatorWrap = appHomeIndicator.parentElement || appHomeIndicator;
      let indStartY = 0;
      let indSwipedUp = false;
      indicatorWrap.addEventListener('pointerdown', (e) => {
        indStartY = e.clientY;
        indSwipedUp = false;
      });
      indicatorWrap.addEventListener('pointermove', (e) => {
        if (indStartY && e.clientY - indStartY < -22) {
          indSwipedUp = true;
          indStartY = 0;
          minimizeAppWindow(true);
        }
      });
      indicatorWrap.addEventListener('pointerup', () => {
        indStartY = 0;
      });
      appHomeIndicator.addEventListener('click', () => {
        if (!indSwipedUp) minimizeAppWindow(true);
      });
    }

    // Global keyboard, history, & resize listeners
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        hideQuickActions();
        closeLibrary();
        closeSettings();
        if (activeAppSlug && appWindowHost && !appWindowHost.hidden) {
          closeAppWindow(true);
        }
        setEditMode(false);
        return;
      }
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (
        (appWindowHost && !appWindowHost.hidden) ||
        (libraryModal && !libraryModal.hidden) ||
        (settingsModal && !settingsModal.hidden)
      ) {
        return;
      }
      if (e.key === 'ArrowRight') goToPage(currentPage + 1);
      if (e.key === 'ArrowLeft') goToPage(currentPage - 1);
    });

    window.addEventListener('popstate', () => {
      try {
        const slug = new URL(window.location.href).searchParams.get('app');
        if (slug && appMap.has(slug) && slug !== 'settings') {
          openAppWindow(slug, findIconOriginEl(slug), { updateHistory: false });
        } else if (activeAppSlug) {
          minimizeAppWindow(false);
        }
      } catch {
        // Ignore URL parsing errors cleanly.
      }
    });

    let lastPerPage = getItemsPerPage();
    window.addEventListener('resize', () => {
      const nextPerPage = getItemsPerPage();
      if (nextPerPage !== lastPerPage) {
        lastPerPage = nextPerPage;
        renderGrid();
      }
      if (appWindowEl && appWindowHost && !appWindowHost.hidden) {
        appWindowEl.classList.toggle('is-floating', isAppFloating && window.innerWidth >= 992);
      }
    });

    window.addEventListener('craft-cloud-auth-changed', () => {
      loadAccountLayout();
    });

    // Hydrate initial layout immediately & launch ?app=<slug> if present
    loadAccountLayout();
    try {
      const initialApp = new URL(window.location.href).searchParams.get('app');
      if (initialApp && appMap.has(initialApp) && initialApp !== 'settings') {
        openAppWindow(initialApp, findIconOriginEl(initialApp), { updateHistory: false, skipAnimation: true });
      }
    } catch {
      // Ignore query inspection errors cleanly.
    }
  }

})();