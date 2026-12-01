(function () {
  "use strict";

  const shell = document.getElementById("craftShell");
  if (!shell) return;

  const slug = shell.dataset.slug;
  const appName = shell.dataset.name || slug;
  const repo = shell.dataset.repo || `storytold/${slug}`;
  const appUrl = `../apps/${slug}/`;

  let frame = document.getElementById("craftFrame");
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
  let mountRunId = 0;
  let headProbeAbort = null;
  let headVerified = false;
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
    const ac = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(new Error("Manifest fetch timeout")), 8000) : null;
    try {
      const res = await fetch("../craft-apps.json", {
        cache: "no-cache",
        ...(ac ? { signal: ac.signal } : {}),
      });
      if (!res.ok) return;
      const data = await res.json();
      const entry = (data.apps || []).find((item) => item.slug === slug);
      if (entry && entry.tag) {
        versionBadge.textContent = `${entry.tag} on GitHub`;
        versionBadge.href = `https://github.com/${repo}/releases/tag/${encodeURIComponent(entry.tag)}`;
      }
    } catch {
      // Keep fallback releases link when manifest cannot be fetched.
    } finally {
      if (timer !== null) clearTimeout(timer);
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

    // Reveal immediately if the app displays a visible internal fatal error dialog or startup error status.
    const fatalCandidates = doc.querySelectorAll("[id$='_stopped'], [id$='_stalled'], #fatal.on, #device-lost, [role='alert']");
    for (const fatalEl of fatalCandidates) {
      if (isElementVisible(doc, fatalEl) && fatalEl.textContent.trim().length > 0) {
        return true;
      }
    }

    const innerLoaders = doc.querySelectorAll("[id$='_loading'], #loading, #status");
    for (const el of innerLoaders) {
      if (isElementVisible(doc, el) && el.innerText && el.innerText.trim().length > 0) {
        const msg = el.innerText.trim();
        if (/failed to load|failed to start|failed to download|couldn['’]t be downloaded|unable to|webgpu.*required|not supported|fatal|exception|error initializing/i.test(msg)) {
          return true;
        }
        return false;
      }
    }

    const canvas = doc.querySelector("canvas");
    if (
      !canvas ||
      canvas.width < 200 ||
      canvas.height <= 150 ||
      (canvas.width === 300 && canvas.height === 150)
    ) {
      return false;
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
        const win = frame.contentWindow;
        const locHref = win && win.location ? String(win.location.href || "") : "";
        if (doc && locHref && !locHref.startsWith("about:blank") && isAppRendered(doc)) {
          if (readinessTimer !== null) {
            clearInterval(readinessTimer);
            readinessTimer = null;
          }
          const reveal = () => {
            if (currentRunId === readinessRunId) {
              hideLoading();
            }
          };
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
        showError(`${appName} workspace could not be inspected cleanly. Please reload or open in a new tab.`);
        return;
      }

      if (Date.now() - startedAt > maxWaitMs) {
        showError(`${appName} took too long to initialize WebAssembly. Please reload or open in a new tab.`);
      }
    }, 150);
  }

  function handleFrameLoad() {
    if (frame && frame.getAttribute("src") && readinessTimer === null) {
      waitUntilAppRendered();
    }
  }

  function replaceWorkbenchFrame(nextSrc) {
    if (!frame || !frame.parentNode) return;
    const oldFrame = frame;
    oldFrame.removeEventListener("load", handleFrameLoad);

    const nextFrame = document.createElement("iframe");
    for (const attr of ["id", "class", "title", "width", "height", "allow"]) {
      const val = oldFrame.getAttribute(attr);
      if (val !== null) nextFrame.setAttribute(attr, val);
    }
    if (oldFrame.hasAttribute("allowfullscreen")) {
      nextFrame.setAttribute("allowfullscreen", "");
    }
    nextFrame.addEventListener("load", handleFrameLoad);

    // Tear down the prior browsing context cleanly before attaching the fresh one
    // so mid-boot reloads never call location.reload() on uncommitted about:blank
    // or leak cancelled WASM streaming errors.
    try {
      if (oldFrame.contentWindow && typeof oldFrame.contentWindow.stop === "function") {
        oldFrame.contentWindow.stop();
      }
    } catch {
      // Ignore cross-realm teardown access errors.
    }
    oldFrame.src = "about:blank";
    oldFrame.replaceWith(nextFrame);
    frame = nextFrame;
    frame.src = nextSrc;
    // Start boot timeout polling immediately because top-level await in ESM WASM blocks iframe load event.
    waitUntilAppRendered();
  }

  // Prevent accidental drops outside #craftFrame (header/padding) from navigating the tab away.
  document.addEventListener("dragover", (e) => {
    e.preventDefault();
  });
  document.addEventListener("drop", (e) => {
    if (!e.target || e.target.tagName !== "INPUT") {
      e.preventDefault();
    }
  });

  async function mountWorkbench(forceProbe = false) {
    const runId = ++mountRunId;
    if (headProbeAbort) {
      headProbeAbort.abort();
      headProbeAbort = null;
    }
    showLoading();

    if (window.__CRAFT_CLOUD_READY__) {
      try {
        await window.__CRAFT_CLOUD_READY__;
      } catch {
        // Fallback cleanly to guest namespace.
      }
    }
    if (runId !== mountRunId) return;
    mountedNamespace = getCurrentNamespace();

    if (!headVerified || forceProbe) {
      const ac = new AbortController();
      headProbeAbort = ac;
      try {
        const probe = await fetch(`${appUrl}index.html`, {
          method: "HEAD",
          cache: "no-cache",
          signal: ac.signal,
        });
        if (runId !== mountRunId) return;
        if (!probe.ok) {
          const isLocalHost = /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname || "");
          showError(
            isLocalHost
              ? `${appName} WebAssembly files are not present at ${appUrl} (HTTP ${probe.status}). Run "npm run craft:build" and serve the "dist" directory with "npm run craft:preview".`
              : `${appName} WebAssembly workspace is temporarily unavailable (HTTP ${probe.status}). Please retry in a moment or open in a new tab.`
          );
          return;
        }
        headVerified = true;
      } catch (err) {
        if (ac.signal.aborted || runId !== mountRunId) return;
        const isLocalHost = /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname || "");
        showError(
          isLocalHost
            ? `Unable to reach ${appUrl} from this origin. Serve the built "dist" folder over HTTP(S) using "npm run craft:preview".`
            : `Unable to reach ${appName} over the network right now. Please check your connection and retry.`
        );
        return;
      } finally {
        if (headProbeAbort === ac) headProbeAbort = null;
      }
    }

    if (runId !== mountRunId) return;
    mountedNamespace = getCurrentNamespace();
    replaceWorkbenchFrame(appUrl);
  }

  if (frame) {
    frame.addEventListener("load", handleFrameLoad);
  }

  if (reloadBtn) {
    reloadBtn.addEventListener("click", () => {
      mountWorkbench(true);
    });
  }

  if (retryBtn) {
    retryBtn.addEventListener("click", () => {
      mountWorkbench(true);
    });
  }

  if (fullscreenBtn) {
    const exitFsBtn = document.createElement("button");
    exitFsBtn.id = "craftExitFullscreenBtn";
    exitFsBtn.type = "button";
    exitFsBtn.className = "craft-action-btn craft-exit-fullscreen-btn";
    exitFsBtn.setAttribute("aria-label", "Exit fullscreen");
    exitFsBtn.innerHTML = `<i class="bi bi-fullscreen-exit" aria-hidden="true"></i><span>Exit Fullscreen</span>`;
    exitFsBtn.hidden = true;
    shell.appendChild(exitFsBtn);

    const syncFullscreenUi = () => {
      const active =
        document.fullscreenElement === shell ||
        shell.classList.contains("craft-workbench-shell--fullscreen");
      fullscreenBtn.setAttribute("aria-pressed", String(active));
      exitFsBtn.hidden = !active;
    };

    const leaveFullscreen = () => {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      shell.classList.remove("craft-workbench-shell--fullscreen");
      syncFullscreenUi();
      fullscreenBtn.focus();
    };

    exitFsBtn.addEventListener("click", leaveFullscreen);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && shell.classList.contains("craft-workbench-shell--fullscreen")) {
        const backdrop = document.getElementById("craftCloudModalBackdrop");
        if (backdrop && !backdrop.hidden) return;
        e.preventDefault();
        leaveFullscreen();
      }
    });

    fullscreenBtn.addEventListener("click", () => {
      if (document.fullscreenElement || shell.classList.contains("craft-workbench-shell--fullscreen")) {
        leaveFullscreen();
        return;
      }
      if (shell.requestFullscreen) {
        shell.requestFullscreen()
          .then(syncFullscreenUi)
          .catch(() => {
            shell.classList.add("craft-workbench-shell--fullscreen");
            syncFullscreenUi();
          });
      } else {
        shell.classList.add("craft-workbench-shell--fullscreen");
        syncFullscreenUi();
      }
    });
    document.addEventListener("fullscreenchange", () => {
      if (document.fullscreenElement === shell) {
        shell.classList.remove("craft-workbench-shell--fullscreen");
      }
      syncFullscreenUi();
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
          window.alert(`${appName} is still loading or export bridge is unavailable.`);
          return;
        }
        exportBtn.disabled = true;
        exportBtn.innerHTML = `<i class="bi bi-hourglass-split" aria-hidden="true"></i><span>Exporting...</span>`;
        // Let the disabled/spinner button state paint before WASM runs heavy synchronous RAW encode.
        await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 20)));
        try {
          await win.__CRAFT_BRIDGE__.quickExport("jpeg");
        } catch (err) {
          console.error("Quick export failed:", err);
          window.alert((err && err.message) || "Failed exporting photo. Open or select a photo first.");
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
      mountWorkbench(false);
    }
  });

  syncVersionLabel();
  mountWorkbench();
})();
