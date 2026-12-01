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

  // Category filter, live search, and iPadOS/iOS Split View sidebar controls.
  const filterBar = document.getElementById('tool-filter-bar');
  const toolGrid = document.getElementById('tool-grid');
  if (filterBar && toolGrid) {
    const filterButtons = Array.from(filterBar.querySelectorAll('.tool-filter-btn'));
    const sidebarFilterRows = Array.from(document.querySelectorAll('[data-sidebar-filter]'));
    const cards = Array.from(toolGrid.children);
    const searchInputDesktop = document.getElementById('tool-search-input');
    const searchInputMobile = document.getElementById('tool-search-input-mobile');
    const searchClearBtn = document.getElementById('tool-search-clear');
    const searchEmptyEl = document.getElementById('tool-search-empty');
    const searchResetBtn = document.getElementById('tool-search-reset-btn');

    let activeCategory = 'all';
    let searchQuery = '';

    function applyToolFilters() {
      const q = searchQuery.trim().toLowerCase();
      let visibleCount = 0;

      filterButtons.forEach((b) => {
        const isActive = (b.dataset.filter || 'all') === activeCategory;
        b.classList.toggle('active', isActive);
        b.setAttribute('aria-pressed', String(isActive));
      });

      sidebarFilterRows.forEach((row) => {
        row.classList.toggle('is-selected', (row.dataset.sidebarFilter || 'all') === activeCategory);
      });

      cards.forEach((card) => {
        const category = card.dataset.category || 'utilities';
        const matchesCategory = activeCategory === 'all' || category === activeCategory;
        const text = q ? (card.textContent || '').toLowerCase() : '';
        const matchesQuery = !q || text.includes(q);
        const matches = matchesCategory && matchesQuery;
        card.classList.toggle('d-none', !matches);
        if (matches) {
          visibleCount += 1;
          card.classList.add('aos-animate');
          card.style.opacity = '1';
        }
      });

      if (searchClearBtn) {
        searchClearBtn.classList.toggle('visible', q.length > 0);
      }
      if (searchEmptyEl) {
        searchEmptyEl.classList.toggle('d-none', visibleCount > 0);
      }
    }

    function setCategory(nextCategory) {
      activeCategory = nextCategory || 'all';
      applyToolFilters();
    }

    function setSearch(value) {
      searchQuery = value || '';
      if (searchInputDesktop && searchInputDesktop.value !== searchQuery) {
        searchInputDesktop.value = searchQuery;
      }
      if (searchInputMobile && searchInputMobile.value !== searchQuery) {
        searchInputMobile.value = searchQuery;
      }
      applyToolFilters();
    }

    filterButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        setCategory(btn.dataset.filter || 'all');
      });
    });

    sidebarFilterRows.forEach((row) => {
      row.addEventListener('click', () => {
        setCategory(row.dataset.sidebarFilter || 'all');
        if (window.innerWidth < 992 && iosShell) {
          iosShell.classList.remove('sidebar-open-mobile');
        }
      });
    });

    [searchInputDesktop, searchInputMobile].forEach((input) => {
      if (!input) return;
      input.addEventListener('input', () => setSearch(input.value));
    });

    if (searchClearBtn) {
      searchClearBtn.addEventListener('click', () => {
        setSearch('');
        if (searchInputDesktop) searchInputDesktop.focus();
      });
    }

    if (searchResetBtn) {
      searchResetBtn.addEventListener('click', () => {
        activeCategory = 'all';
        setSearch('');
      });
    }

    // Populate collapsible sidebar quick-jump lists dynamically so index.html keeps exact 35 card links.
    const studiosList = document.getElementById('iosSectionStudios');
    const utilitiesList = document.getElementById('iosSectionUtilities');
    if (studiosList && utilitiesList) {
      cards.forEach((card) => {
        const link = card.querySelector('a.stretched-link');
        const icon = card.querySelector('.service-icon i');
        if (!link) return;
        const cat = card.dataset.category || 'utilities';
        const item = document.createElement('a');
        item.className = 'ios-sidebar-row';
        item.href = link.getAttribute('href') || '#';

        const leading = document.createElement('span');
        leading.className = 'ios-sidebar-row__leading';
        const iconWrap = document.createElement('span');
        iconWrap.className = 'ios-sidebar-row__icon';
        const iconEl = document.createElement('i');
        iconEl.className = icon ? icon.className : 'bi bi-app';
        iconEl.setAttribute('aria-hidden', 'true');
        iconWrap.appendChild(iconEl);

        const titleSpan = document.createElement('span');
        titleSpan.className = 'ios-sidebar-row__title';
        titleSpan.textContent = link.textContent.trim();

        leading.append(iconWrap, titleSpan);
        item.appendChild(leading);

        if (cat === 'utilities') {
          utilitiesList.appendChild(item);
        } else {
          studiosList.appendChild(item);
        }
      });
    }
  }

  // Responsive iPadOS Split View collapse (desktop) & iOS slide-over sheet (mobile)
  const iosShell = document.getElementById('iosShell');
  const sidebarToggleBtn = document.getElementById('iosSidebarToggleBtn');
  const sidebarCloseBtn = document.getElementById('iosSidebarCloseBtn');
  const sidebarBackdrop = document.getElementById('iosSidebarBackdrop');

  function toggleSidebar() {
    if (!iosShell) return;
    if (window.innerWidth < 992) {
      const opening = !iosShell.classList.contains('sidebar-open-mobile');
      iosShell.classList.toggle('sidebar-open-mobile', opening);
      if (sidebarToggleBtn) sidebarToggleBtn.setAttribute('aria-expanded', String(opening));
    } else {
      const collapsing = !iosShell.classList.contains('sidebar-collapsed');
      iosShell.classList.toggle('sidebar-collapsed', collapsing);
      if (sidebarToggleBtn) sidebarToggleBtn.setAttribute('aria-expanded', String(!collapsing));
    }
  }

  if (sidebarToggleBtn) sidebarToggleBtn.addEventListener('click', toggleSidebar);
  if (sidebarCloseBtn) sidebarCloseBtn.addEventListener('click', toggleSidebar);
  if (sidebarBackdrop && iosShell) {
    sidebarBackdrop.addEventListener('click', () => {
      iosShell.classList.remove('sidebar-open-mobile');
      if (sidebarToggleBtn) sidebarToggleBtn.setAttribute('aria-expanded', 'false');
    });
  }

  document.querySelectorAll('.ios-section-toggle').forEach((toggleBtn) => {
    toggleBtn.addEventListener('click', () => {
      const targetId = toggleBtn.getAttribute('data-section-target');
      const targetEl = targetId ? document.getElementById(targetId) : null;
      if (!targetEl) return;
      const expanded = toggleBtn.getAttribute('aria-expanded') === 'true';
      toggleBtn.setAttribute('aria-expanded', String(!expanded));
      targetEl.hidden = expanded;
    });
  });

  document.querySelectorAll('[data-open-cloud-action]').forEach((cloudTrigger) => {
    cloudTrigger.addEventListener('click', () => {
      const cloudBtn = document.querySelector('#craftCloudBar button[data-cloud-action]');
      if (cloudBtn) {
        cloudBtn.click();
      } else {
        const bar = document.getElementById('craftCloudBar');
        if (bar) bar.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      if (window.innerWidth < 992 && iosShell) {
        iosShell.classList.remove('sidebar-open-mobile');
      }
    });
  });

})();