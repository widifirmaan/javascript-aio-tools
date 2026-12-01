/* Shared iOS / iPadOS 26/27 Light & Dark Liquid Glass Theme Controller */
(function initIosTheme() {
  "use strict";

  const STORAGE_KEY = "__ios_theme_v1";

  function getSavedTheme() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      // Ignore storage restrictions cleanly.
    }
    return "dark";
  }

  function applyTheme(theme) {
    const resolved = theme === "light" ? "light" : "dark";
    if (resolved === "light") {
      document.documentElement.setAttribute("data-theme", "light");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }

    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      const icon = btn.querySelector("i");
      const label = btn.querySelector("[data-theme-label]");
      const isLight = resolved === "light";
      btn.setAttribute("aria-pressed", String(isLight));
      btn.setAttribute("title", isLight ? "Switch to Dark mode" : "Switch to Light mode");
      if (icon) {
        icon.className = isLight ? "bi bi-moon-stars" : "bi bi-sun";
      }
      if (label) {
        label.textContent = isLight ? "Dark" : "Light";
      }
    });
  }

  function toggleTheme() {
    const next = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage restrictions cleanly.
    }
    applyTheme(next);
  }

  function bindThemeControls() {
    // Inject a compact glass theme button on tool detail pages if no toggle exists in the DOM.
    if (!document.querySelector("[data-theme-toggle]")) {
      const target =
        document.querySelector(".craft-header-actions") ||
        document.querySelector(".page-title .container");
      if (target) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ios-glass-btn ms-auto";
        btn.setAttribute("data-theme-toggle", "");
        btn.setAttribute("aria-label", "Switch Light or Dark theme");
        btn.innerHTML = '<i class="bi bi-sun" aria-hidden="true"></i>';
        target.appendChild(btn);
      }
    }

    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      if (btn.dataset.themeBound === "1") return;
      btn.dataset.themeBound = "1";
      btn.addEventListener("click", toggleTheme);
    });

    applyTheme(getSavedTheme());
  }

  // Mark document when running inside the iPadOS/iOS windowed launcher iframe.
  try {
    if (window.self !== window.top) {
      document.documentElement.classList.add("sb-in-window");
    }
  } catch {
    document.documentElement.classList.add("sb-in-window");
  }

  // Apply immediately to avoid flash of wrong theme before DOMContentLoaded.
  applyTheme(getSavedTheme());

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindThemeControls);
  } else {
    bindThemeControls();
  }

  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY) applyTheme(getSavedTheme());
  });
})();
