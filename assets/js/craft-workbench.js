(function () {
  "use strict";

  const shell = document.getElementById("craftShell");
  if (!shell) return;

  const slug = shell.dataset.slug;
  const appName = shell.dataset.name || slug;
  const repo = shell.dataset.repo || `storytold/${slug}`;
  const appUrl = `../apps/${slug}/`;

  const frame = document.getElementById("craftFrame");
  const loadingState = document.getElementById("craftLoadingState");
  const errorState = document.getElementById("craftErrorState");
  const errorMessage = document.getElementById("craftErrorMessage");
  const reloadBtn = document.getElementById("craftReloadBtn");
  const retryBtn = document.getElementById("craftRetryBtn");
  const fullscreenBtn = document.getElementById("craftFullscreenBtn");
  const versionBadge = document.getElementById("craftVersionLink");

  let readinessTimer = null;
  let hideDelayTimer = null;
  let readinessRunId = 0;
  let mountedNamespace = null;

  function getCurrentNamespace() {
    try {
      const st = window.__CRAFT_CLOUD_STATE__;
      if (st && st.authenticated && st.user && st.user.id) {
        return "u_" + String(st.user.id).replace(/[^a-zA-Z0-9_-]/g, "");
      }
    } catch {
      // Ignore state inspection errors cleanly.
    }
    return "guest";
  }

  async function syncVersionLabel() {
    if (!versionBadge) return;
    try {
      const res = await fetch("../craft-apps.json", { cache: "no-cache" });
      if (!res.ok) return;
      const data = await res.json();
      const entry = (data.apps || []).find((item) => item.slug === slug);
      if (entry && entry.tag) {
        versionBadge.textContent = `${entry.tag} on GitHub`;
        versionBadge.href = `https://github.com/${repo}/releases/tag/${encodeURIComponent(entry.tag)}`;
      }
    } catch {
      // Keep fallback releases link when manifest cannot be fetched.
    }
  }

  function stopReadinessPolling() {
    readinessRunId += 1;
    if (readinessTimer !== null) {
      clearInterval(readinessTimer);
      readinessTimer = null;
    }
    if (hideDelayTimer !== null) {
      clearTimeout(hideDelayTimer);
      hideDelayTimer = null;
    }
  }

  function showLoading() {
    stopReadinessPolling();
    if (errorState) errorState.classList.add("d-none");
    if (loadingState) loadingState.classList.remove("d-none");
  }

  function hideLoading() {
    stopReadinessPolling();
    if (loadingState) loadingState.classList.add("d-none");
  }

  function showError(detail) {
    stopReadinessPolling();
    if (loadingState) loadingState.classList.add("d-none");
    if (errorState) errorState.classList.remove("d-none");
    if (errorMessage && detail) {
      errorMessage.textContent = detail;
    }
  }

  function isElementVisible(doc, el) {
    if (!el || el.hidden) return false;
    const style = doc.defaultView ? doc.defaultView.getComputedStyle(el) : null;
    if (style && (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")) {
      return false;
    }
    return el.getClientRects().length > 0;
  }

  function isAppRendered(doc) {
    if (!doc || !doc.body) return false;

    // Reveal immediately if the app displays a visible internal fatal error dialog.
    const fatalCandidates = doc.querySelectorAll("[id$='_stopped'], #fatal.on, #device-lost, [role='alert']");
    for (const fatalEl of fatalCandidates) {
      if (isElementVisible(doc, fatalEl) && fatalEl.textContent.trim().length > 0) {
        return true;
      }
    }

    const canvas = doc.querySelector("canvas");
    if (!canvas || canvas.width <= 320 || canvas.height <= 200) {
      return false;
    }

    const innerLoaders = doc.querySelectorAll("[id$='_loading'], #loading");
    for (const el of innerLoaders) {
      if (isElementVisible(doc, el) && el.innerText && el.innerText.trim().length > 0) {
        return false;
      }
    }

    const text = (doc.body.innerText || "").trim();
    if (/^loading\b/i.test(text)) {
      return false;
    }

    return true;
  }

  function waitUntilAppRendered() {
    stopReadinessPolling();
    const currentRunId = readinessRunId;
    const startedAt = Date.now();
    const maxWaitMs = 90000;

    readinessTimer = setInterval(() => {
      if (!frame || currentRunId !== readinessRunId) {
        stopReadinessPolling();
        return;
      }

      try {
        const doc = frame.contentDocument;
        if (isAppRendered(doc)) {
          if (readinessTimer !== null) {
            clearInterval(readinessTimer);
            readinessTimer = null;
          }
          const reveal = () => {
            if (currentRunId === readinessRunId) {
              hideLoading();
            }
          };
          const win = frame.contentWindow;
          if (win && win.requestAnimationFrame) {
            win.requestAnimationFrame(() => {
              win.requestAnimationFrame(() => {
                hideDelayTimer = setTimeout(reveal, 220);
              });
            });
          } else {
            hideDelayTimer = setTimeout(reveal, 220);
          }
          return;
        }
      } catch {
        hideLoading();
        return;
      }

      if (Date.now() - startedAt > maxWaitMs) {
        showError(`${appName} took too long to initialize WebAssembly. Please reload or open in a new tab.`);
      }
    }, 150);
  }

  async function mountWorkbench() {
    showLoading();
    if (window.__CRAFT_CLOUD_READY__) {
      try {
        await window.__CRAFT_CLOUD_READY__;
      } catch {
        // Fallback cleanly to guest namespace.
      }
    }
    mountedNamespace = getCurrentNamespace();
    try {
      const probe = await fetch(`${appUrl}index.html`, {
        method: "HEAD",
        cache: "no-cache",
      });
      if (!probe.ok) {
        showError(
          `${appName} WebAssembly files are not present at ${appUrl} (HTTP ${probe.status}). Run "npm run craft:build" and serve the "dist" directory with "npm run craft:preview".`
        );
        return;
      }
    } catch {
      showError(
        `Unable to reach ${appUrl} from this origin. Serve the built "dist" folder over HTTP(S) using "npm run craft:preview".`
      );
      return;
    }

    if (frame) {
      frame.src = appUrl;
    }
  }

  if (frame) {
    frame.addEventListener("load", () => {
      if (frame.getAttribute("src")) {
        waitUntilAppRendered();
      }
    });
  }

  if (reloadBtn) {
    reloadBtn.addEventListener("click", () => {
      if (frame && frame.contentWindow) {
        showLoading();
        frame.contentWindow.location.reload();
      } else {
        mountWorkbench();
      }
    });
  }

  if (retryBtn) {
    retryBtn.addEventListener("click", () => {
      mountWorkbench();
    });
  }

  if (fullscreenBtn && shell.requestFullscreen) {
    fullscreenBtn.addEventListener("click", () => {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      } else {
        shell.requestFullscreen().catch(() => {});
      }
    });
  }

  // Expose 1-click full-resolution export button for LightCraft because upstream Web modal hides folder path selection.
  if (slug === "lightcraft") {
    const actionsBar = document.querySelector(".craft-header-actions");
    if (actionsBar) {
      const exportBtn = document.createElement("button");
      exportBtn.id = "craftQuickExportBtn";
      exportBtn.type = "button";
      exportBtn.className = "craft-action-btn";
      exportBtn.setAttribute("aria-label", "Export selected photo as JPEG");
      exportBtn.innerHTML = `<i class="bi bi-image" aria-hidden="true"></i><span>Export JPEG</span>`;
      exportBtn.addEventListener("click", async () => {
        const win = frame && frame.contentWindow;
        if (!win || !win.__CRAFT_BRIDGE__ || typeof win.__CRAFT_BRIDGE__.quickExport !== "function") {
          return;
        }
        exportBtn.disabled = true;
        exportBtn.innerHTML = `<i class="bi bi-hourglass-split" aria-hidden="true"></i><span>Exporting...</span>`;
        try {
          await win.__CRAFT_BRIDGE__.quickExport("jpeg");
        } catch (err) {
          console.error("Quick export failed:", err);
        } finally {
          exportBtn.disabled = false;
          exportBtn.innerHTML = `<i class="bi bi-image" aria-hidden="true"></i><span>Export JPEG</span>`;
        }
      });
      actionsBar.prepend(exportBtn);
    }
  }

  window.addEventListener("craft-cloud-auth-changed", () => {
    const nextNs = getCurrentNamespace();
    if (mountedNamespace !== null && nextNs !== mountedNamespace) {
      mountedNamespace = nextNs;
      if (frame && frame.contentWindow && frame.getAttribute("src")) {
        showLoading();
        frame.contentWindow.location.reload();
      } else {
        mountWorkbench();
      }
    }
  });

  syncVersionLabel();
  mountWorkbench();
})();
