/* Shared Creative Cloud Auth, Drive, and Local/Cloud Destination Chooser */
(function initCraftCloudClient() {
  "use strict";

  const STATE_STORAGE_KEY = "__craft_cloud_state_v1";
  const CHUNK_SIZE_BYTES = 8 * 1024 * 1024;
  const QUOTA_DEFAULT_BYTES = 536870912;

  const APP_LABELS = {
    photocraft: "Adobe Photoshop",
    lightcraft: "Adobe Lightroom",
    vectorcraft: "Adobe Illustrator",
    figcraft: "Figma",
    filmcraft: "Adobe Premiere Pro",
    effectcraft: "Adobe After Effects",
    soundcraft: "Avid Pro Tools",
    wordcraft: "Microsoft Word",
    gridcraft: "Microsoft Excel",
    deckcraft: "Microsoft PowerPoint",
    pdfcraft: "Adobe Acrobat",
    cadcraft: "Autodesk AutoCAD",
    general: "General",
  };

  let state = {
    authenticated: false,
    user: null,
    loading: true,
  };

  let lastTriggerEl = null;
  let activeCloseResolver = null;
  let activeModalCleanup = null;
  let restoreWorkbenchFocus = false;
  let modalInitialized = false;

  function sanitizeFilenameClient(raw) {
    const cleaned = String(raw || "")
      .replace(/[\x00-\x1f\x7f]/g, "")
      .replace(/[\\/:*?"<>|]+/g, "_")
      .trim();
    if (!cleaned || /^\.+$/.test(cleaned)) return "untitled.bin";
    if (cleaned.length <= 180) return cleaned;
    const lastDot = cleaned.lastIndexOf(".");
    if (lastDot > 0 && lastDot < cleaned.length - 1 && cleaned.length - lastDot <= 24) {
      const ext = cleaned.slice(lastDot);
      return `${cleaned.slice(0, Math.max(1, 180 - ext.length))}${ext}`;
    }
    return cleaned.slice(0, 180);
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function formatDate(unixSec) {
    if (!unixSec) return "";
    try {
      return new Date(Number(unixSec) * 1000).toLocaleString();
    } catch {
      return "";
    }
  }

  function persistState(nextState) {
    state = nextState;
    window.__CRAFT_CLOUD_STATE__ = {
      authenticated: Boolean(state.authenticated),
      user: state.user || null,
    };
    try {
      localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(window.__CRAFT_CLOUD_STATE__));
    } catch {
      // Ignore storage quota errors cleanly.
    }
    renderAccountBars();
    window.dispatchEvent(new CustomEvent("craft-cloud-auth-changed", { detail: window.__CRAFT_CLOUD_STATE__ }));
  }

  async function apiJson(url, options = {}) {
    const res = await fetch(url, {
      credentials: "same-origin",
      ...options,
      headers: {
        ...(options.body instanceof ArrayBuffer || options.body instanceof Blob
          ? {}
          : { "Content-Type": "application/json" }),
        ...(options.headers || {}),
      },
    });
    let data = null;
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("application/json")) {
      data = await res.json().catch(() => null);
    }
    if (!res.ok) {
      const msg = (data && data.error) || `Request failed (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async function refreshSession() {
    let cachedPrior = null;
    try {
      const raw = localStorage.getItem(STATE_STORAGE_KEY);
      if (raw) cachedPrior = JSON.parse(raw);
    } catch {}

    const ac = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(new Error("Session refresh timeout")), 10000) : null;
    try {
      const data = await apiJson("/api/auth/me", {
        method: "GET",
        ...(ac ? { signal: ac.signal } : {}),
      });
      persistState({
        authenticated: Boolean(data && data.authenticated),
        user: data && data.user ? data.user : null,
        loading: false,
      });
    } catch (err) {
      if (err && err.status === 401) {
        persistState({ authenticated: false, user: null, loading: false });
      } else if (cachedPrior && cachedPrior.authenticated && cachedPrior.user) {
        // Keep existing signed-in state across transient network/abort glitches so open workbenches aren't discarded.
        persistState({ authenticated: true, user: cachedPrior.user, loading: false });
      } else {
        persistState({ authenticated: false, user: null, loading: false });
      }
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
    return state;
  }

  function renderQuotaMeterHtml(user) {
    const quotaBytes = Number((user && user.quotaBytes) || QUOTA_DEFAULT_BYTES);
    const usedBytes = Number((user && user.usedBytes) || 0);
    const pct = Math.min(100, Math.round((usedBytes / Math.max(1, quotaBytes)) * 100));
    const fillClass =
      pct >= 95
        ? "craft-quota-meter__fill craft-quota-meter__fill--full"
        : pct >= 80
          ? "craft-quota-meter__fill craft-quota-meter__fill--high"
          : "craft-quota-meter__fill";
    return `
      <div class="craft-quota-meter" title="${formatBytes(usedBytes)} of ${formatBytes(quotaBytes)} used">
        <div class="craft-quota-meter__track" aria-hidden="true">
          <div class="${fillClass}" style="width: ${pct}%"></div>
        </div>
        <span>${formatBytes(usedBytes)} / ${formatBytes(quotaBytes)}</span>
      </div>
    `;
  }

  function renderAccountBars() {
    const homeBar = document.getElementById("craftCloudBar");
    if (homeBar) {
      if (state.authenticated && state.user) {
        homeBar.innerHTML = `
          <div class="craft-cloud-bar__info">
            <span class="craft-cloud-pill craft-cloud-pill--auth">
              <i class="bi bi-cloud-check" aria-hidden="true"></i>
              <span>Cloud Active</span>
            </span>
            <div class="craft-cloud-bar__meta">
              <strong class="text-white">${escapeHtml(state.user.displayName || state.user.email)} (${escapeHtml(state.user.email)})</strong>
              ${renderQuotaMeterHtml(state.user)}
            </div>
          </div>
          <div class="craft-cloud-bar__actions">
            <button type="button" class="craft-cloud-btn craft-cloud-btn--primary" data-cloud-action="open-drive">
              <i class="bi bi-folder2-open" aria-hidden="true"></i>
              <span>Cloud Drive</span>
            </button>
            <button type="button" class="craft-cloud-btn" data-cloud-action="logout">
              <i class="bi bi-box-arrow-right" aria-hidden="true"></i>
              <span>Sign Out</span>
            </button>
          </div>
        `;
      } else {
        homeBar.innerHTML = `
          <div class="craft-cloud-bar__info">
            <span class="craft-cloud-pill craft-cloud-pill--guest">
              <i class="bi bi-shield-lock" aria-hidden="true"></i>
              <span>Guest (Local Only)</span>
            </span>
            <div class="craft-cloud-bar__meta">
              <strong class="text-white">Cloud storage disabled in guest mode</strong>
              <p class="craft-cloud-bar__sub">Sign in for an isolated 512 MB cloud workspace across all 12 Creative &amp; Office apps.</p>
            </div>
          </div>
          <div class="craft-cloud-bar__actions">
            <button type="button" class="craft-cloud-btn craft-cloud-btn--primary" data-cloud-action="open-login">
              <i class="bi bi-person-check" aria-hidden="true"></i>
              <span>Sign In</span>
            </button>
            <button type="button" class="craft-cloud-btn" data-cloud-action="open-register">
              <i class="bi bi-person-plus" aria-hidden="true"></i>
              <span>Create Account (512 MB)</span>
            </button>
          </div>
        `;
      }
      bindBarActions(homeBar);
    }

    const headerActions = document.getElementById("craftCloudActions");
    if (headerActions) {
      if (state.authenticated && state.user) {
        const pillText = `${state.user.email} (${formatBytes(state.user.usedBytes)} / ${formatBytes(state.user.quotaBytes)})`;
        headerActions.innerHTML = `
          <span class="craft-cloud-pill craft-cloud-pill--auth" title="${escapeHtml(pillText)}">
            <i class="bi bi-cloud-check" aria-hidden="true"></i>
            <span>${escapeHtml(pillText)}</span>
          </span>
          <button type="button" class="craft-action-btn" data-cloud-action="open-drive" aria-label="Open Creative Cloud Drive">
            <i class="bi bi-cloud-arrow-up" aria-hidden="true"></i>
            <span>Cloud Drive</span>
          </button>
          <button type="button" class="craft-action-btn" data-cloud-action="logout" aria-label="Sign out of Creative Cloud">
            <i class="bi bi-box-arrow-right" aria-hidden="true"></i>
            <span>Sign Out</span>
          </button>
        `;
      } else {
        headerActions.innerHTML = `
          <span class="craft-cloud-pill craft-cloud-pill--guest">
            <i class="bi bi-shield-lock" aria-hidden="true"></i>
            <span>Guest (Local)</span>
          </span>
          <button type="button" class="craft-action-btn" data-cloud-action="open-login" aria-label="Sign in for Cloud Storage">
            <i class="bi bi-person-check" aria-hidden="true"></i>
            <span>Cloud Sign In</span>
          </button>
        `;
      }
      bindBarActions(headerActions);
    }
  }

  function bindBarActions(container) {
    container.querySelectorAll("[data-cloud-action]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const act = btn.getAttribute("data-cloud-action");
        lastTriggerEl = btn;
        if (act === "open-login") openAuthModal("login");
        else if (act === "open-register") openAuthModal("register");
        else if (act === "open-drive") {
          const slug = getCurrentAppSlug();
          openCloudDriveModal(slug === "general" ? "all" : slug);
        }
        else if (act === "logout") await performLogout();
      });
    });
  }

  function getCurrentAppSlug() {
    const shell = document.getElementById("craftShell");
    return shell && shell.dataset && shell.dataset.slug ? shell.dataset.slug : "general";
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getFocusableModalControls(container) {
    const selector =
      "button:not([disabled]), a[href], input:not([type='hidden']):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";
    return Array.from(container.querySelectorAll(selector)).filter((el) => {
      if (el.closest("[hidden]")) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
  }

  function focusWorkbenchFrame() {
    const frame = document.getElementById("craftFrame");
    if (!frame) return;
    try {
      frame.focus();
      if (frame.contentWindow) {
        frame.contentWindow.focus();
      }
      const doc = frame.contentDocument;
      const canvas = doc && doc.querySelector("canvas");
      if (canvas && typeof canvas.focus === "function") {
        canvas.focus();
      }
    } catch {
      // Ignore cross-origin or detached iframe focus errors cleanly.
    }
  }

  function mountBackdropToActiveLayer(backdrop) {
    const host = document.fullscreenElement || document.body;
    if (host && backdrop.parentElement !== host) {
      host.appendChild(backdrop);
    }
  }

  function ensureModalRoot() {
    const existing = document.getElementById("craftCloudModalBackdrop");
    if (modalInitialized && existing) {
      mountBackdropToActiveLayer(existing);
      return existing;
    }
    modalInitialized = true;

    const backdrop = document.createElement("div");
    backdrop.id = "craftCloudModalBackdrop";
    backdrop.className = "craft-cloud-backdrop";
    backdrop.hidden = true;
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeModal();
    });
    mountBackdropToActiveLayer(backdrop);

    document.addEventListener("fullscreenchange", () => {
      mountBackdropToActiveLayer(backdrop);
    });

    document.addEventListener("keydown", (e) => {
      if (backdrop.hidden) return;
      if (e.key === "Escape") {
        e.preventDefault();
        closeModal();
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const activeTab = document.activeElement && document.activeElement.closest ? document.activeElement.closest("[role='tab']") : null;
        const tablist = activeTab && activeTab.closest("[role='tablist']");
        if (activeTab && tablist && backdrop.contains(tablist)) {
          const tabs = Array.from(tablist.querySelectorAll("[role='tab']:not([disabled])"));
          const idx = tabs.indexOf(activeTab);
          if (idx >= 0 && tabs.length > 1) {
            e.preventDefault();
            const nextIdx = e.key === "ArrowRight" ? (idx + 1) % tabs.length : (idx - 1 + tabs.length) % tabs.length;
            tabs[nextIdx].dataset.keyboardTabSwitch = "1";
            tabs[nextIdx].focus();
            tabs[nextIdx].click();
          }
          return;
        }
      }
      if (e.key === "Tab") {
        const dialog = backdrop.querySelector(".craft-cloud-dialog");
        if (!dialog) return;
        const focusables = getFocusableModalControls(dialog);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || !dialog.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialog.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    });
    return backdrop;
  }

  function showModalHtml(html, wide = false, onCancel = null, opts = {}) {
    const backdrop = ensureModalRoot();
    mountBackdropToActiveLayer(backdrop);
    if (activeModalCleanup) {
      const cleanup = activeModalCleanup;
      activeModalCleanup = null;
      try { cleanup(); } catch {}
    }
    if (activeCloseResolver) {
      const prev = activeCloseResolver;
      activeCloseResolver = null;
      prev(null);
    }
    activeCloseResolver = onCancel;
    activeModalCleanup = typeof opts.onCleanup === "function" ? opts.onCleanup : null;

    backdrop.innerHTML = `<div class="craft-cloud-dialog${wide ? " craft-cloud-dialog--wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="craftCloudModalTitle">${html}</div>`;
    backdrop.hidden = false;
    document.body.style.overflow = "hidden";

    backdrop.querySelectorAll("[data-modal-close]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(null));
    });
    const focusTarget = opts.preserveTabFocus
      ? backdrop.querySelector("[role='tab'][aria-selected='true']:not([disabled])")
      : backdrop.querySelector(
          "input:not([type='hidden']):not([disabled]), [role='tab'][aria-selected='true']:not([disabled]), button:not([disabled]):not([data-modal-close]), [data-modal-close]"
        );
    if (focusTarget) {
      try {
        window.focus();
      } catch {
        // Ignore frame focus restrictions cleanly.
      }
      focusTarget.focus({ preventScroll: true });
      requestAnimationFrame(() => {
        if (!backdrop.hidden && !backdrop.contains(document.activeElement)) {
          focusTarget.focus({ preventScroll: true });
        }
      });
    }
    return backdrop;
  }

  function closeModal(result = null) {
    const backdrop = document.getElementById("craftCloudModalBackdrop");
    if (!backdrop || backdrop.hidden) return;
    if (activeModalCleanup) {
      const cleanup = activeModalCleanup;
      activeModalCleanup = null;
      try { cleanup(); } catch {}
    }
    backdrop.hidden = true;
    backdrop.innerHTML = "";
    document.body.style.overflow = "";
    const resolver = activeCloseResolver;
    activeCloseResolver = null;
    if (resolver) resolver(result);

    const shouldFocusFrame = restoreWorkbenchFocus && !(result && result.nativePickerOpened);
    restoreWorkbenchFocus = false;
    if (shouldFocusFrame) {
      focusWorkbenchFrame();
      return;
    }
    const target =
      lastTriggerEl && document.contains(lastTriggerEl)
        ? lastTriggerEl
        : document.querySelector(
            "#craftCloudActions [data-cloud-action], #craftCloudBar [data-cloud-action='open-drive'], #craftCloudBar [data-cloud-action='open-login']"
          );
    if (target && typeof target.focus === "function") {
      try {
        target.focus();
      } catch {
        // Ignore detached trigger focus errors.
      }
    }
  }

  async function performLogout() {
    try {
      await apiJson("/api/auth/logout", { method: "POST" });
    } catch {
      // Clear local client state even if session already expired.
    }
    persistState({ authenticated: false, user: null, loading: false });
  }

  function openAuthModal(initialMode = "login") {
    let mode = initialMode === "register" ? "register" : "login";

    const render = (preserveTabFocus = false) => {
      const isReg = mode === "register";
      const backdrop = showModalHtml(`
        <div class="craft-cloud-dialog__head">
          <h2 id="craftCloudModalTitle" class="craft-cloud-dialog__title">${isReg ? "Create Cloud Account" : "Sign In to Creative Cloud"}</h2>
          <button type="button" class="craft-cloud-btn" data-modal-close aria-label="Close dialog">
            <i class="bi bi-x-lg" aria-hidden="true"></i>
          </button>
        </div>
        <form id="craftAuthForm" class="craft-cloud-dialog__body" novalidate>
          <div class="craft-cloud-tabs" role="tablist" aria-label="Authentication mode">
            <button type="button" role="tab" class="craft-cloud-tab" data-auth-tab="login" aria-selected="${!isReg}" tabindex="${!isReg ? "0" : "-1"}">Sign In</button>
            <button type="button" role="tab" class="craft-cloud-tab" data-auth-tab="register" aria-selected="${isReg}" tabindex="${isReg ? "0" : "-1"}">Create Account</button>
          </div>
          <div id="craftAuthAlert" class="craft-cloud-alert craft-cloud-alert--error" role="alert" hidden></div>
          ${
            isReg
              ? `<div class="craft-cloud-field">
                   <label class="craft-cloud-label" for="craftAuthName">Display Name</label>
                   <input id="craftAuthName" name="displayName" type="text" class="craft-cloud-input" placeholder="e.g. Widi" autocomplete="name" maxlength="64">
                 </div>`
              : ""
          }
          <div class="craft-cloud-field">
            <label class="craft-cloud-label" for="craftAuthEmail">Email</label>
            <input id="craftAuthEmail" name="email" type="email" class="craft-cloud-input" placeholder="you@example.com" autocomplete="email" required>
          </div>
          <div class="craft-cloud-field">
            <label class="craft-cloud-label" for="craftAuthPassword">Password</label>
            <input id="craftAuthPassword" name="password" type="password" class="craft-cloud-input" placeholder="${isReg ? "At least 8 characters" : "Enter your password"}" autocomplete="${isReg ? "new-password" : "current-password"}" required minlength="8">
          </div>
          <p class="craft-cloud-bar__sub">Each account includes an isolated 512 MB cloud storage workspace across all 12 apps. Guest access never stores data on the server.</p>
          <div class="craft-cloud-dialog__foot" style="padding: 12px 0 0; border-top: 1px solid var(--cloud-border); background: transparent;">
            <button type="button" class="craft-cloud-btn" data-modal-close>Cancel</button>
            <button id="craftAuthSubmitBtn" type="submit" class="craft-cloud-btn craft-cloud-btn--primary">
              ${isReg ? "Create Account" : "Sign In"}
            </button>
          </div>
        </form>
      `, false, null, { preserveTabFocus });

      backdrop.querySelectorAll("[data-auth-tab]").forEach((tab) => {
        tab.addEventListener("click", () => {
          const fromKeyboard = tab.dataset.keyboardTabSwitch === "1";
          delete tab.dataset.keyboardTabSwitch;
          mode = tab.getAttribute("data-auth-tab");
          render(fromKeyboard);
        });
      });

      const form = backdrop.querySelector("#craftAuthForm");
      const alertBox = backdrop.querySelector("#craftAuthAlert");
      const submitBtn = backdrop.querySelector("#craftAuthSubmitBtn");
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        alertBox.hidden = true;
        const email = backdrop.querySelector("#craftAuthEmail").value.trim();
        const password = backdrop.querySelector("#craftAuthPassword").value;
        const displayNameInput = backdrop.querySelector("#craftAuthName");
        const displayName = displayNameInput ? displayNameInput.value.trim() : "";

        submitBtn.disabled = true;
        submitBtn.textContent = isReg ? "Creating account..." : "Signing in...";
        try {
          const endpoint = isReg ? "/api/auth/register" : "/api/auth/login";
          const data = await apiJson(endpoint, {
            method: "POST",
            body: JSON.stringify({ email, password, displayName }),
          });
          persistState({
            authenticated: true,
            user: data.user,
            loading: false,
          });
          closeModal(data.user);
        } catch (err) {
          alertBox.textContent = err.message || "Authentication failed";
          alertBox.hidden = false;
          submitBtn.disabled = false;
          submitBtn.textContent = isReg ? "Create Account" : "Sign In";
        }
      });
    };

    render();
  }

  async function uploadBlobToCloud({
    appSlug,
    filename,
    mimeType,
    blob,
    kind = "document",
    conflictMode = "replace",
    signal,
    onProgress,
  }) {
    const cleanName = String(filename || "untitled.bin").trim() || "untitled.bin";
    const totalBytes = blob.size;
    if (totalBytes <= 0) {
      throw new Error("Cannot upload an empty 0-byte file");
    }

    // Do not abort /multipart/init in flight so any server-created uploadId can always be aborted cleanly.
    const init = await apiJson("/api/cloud/files/multipart/init", {
      method: "POST",
      body: JSON.stringify({
        appSlug: appSlug || "general",
        filename: cleanName,
        mimeType: mimeType || blob.type || "application/octet-stream",
        sizeBytes: totalBytes,
        kind,
        conflictMode,
      }),
    });

    if (!init || !init.uploadId) {
      throw new Error("Upload session could not be initialized. Please try again.");
    }
    const uploadId = init.uploadId;
    if (signal && signal.aborted) {
      await apiJson("/api/cloud/files/multipart/abort", {
        method: "POST",
        body: JSON.stringify({ uploadId }),
      }).catch(() => {});
      throw new DOMException("Upload aborted", "AbortError");
    }
    const totalParts = Math.max(1, Math.ceil(totalBytes / CHUNK_SIZE_BYTES));

    try {
      for (let partIndex = 0; partIndex < totalParts; partIndex++) {
        if (signal && signal.aborted) {
          throw new DOMException("Upload aborted", "AbortError");
        }
        const start = partIndex * CHUNK_SIZE_BYTES;
        const end = Math.min(totalBytes, start + CHUNK_SIZE_BYTES);
        const chunk = blob.slice(start, end);
        const buf = await chunk.arrayBuffer();

        await apiJson(`/api/cloud/files/multipart/${encodeURIComponent(uploadId)}/part?partNumber=${partIndex + 1}`, {
          method: "PUT",
          signal,
          headers: { "Content-Type": "application/octet-stream" },
          body: buf,
        });

        if (typeof onProgress === "function") {
          onProgress({ part: partIndex + 1, totalParts, uploadedBytes: end, totalBytes });
        }
      }

      const completed = await apiJson("/api/cloud/files/multipart/complete", {
        method: "POST",
        signal,
        body: JSON.stringify({ uploadId, conflictMode }),
      });

      if (completed && completed.quota && state.user) {
        persistState({
          ...state,
          user: {
            ...state.user,
            usedBytes: completed.quota.usedBytes,
            quotaBytes: completed.quota.quotaBytes,
          },
        });
      }
      return completed;
    } catch (err) {
      await apiJson("/api/cloud/files/multipart/abort", {
        method: "POST",
        body: JSON.stringify({ uploadId }),
      }).catch(() => {});
      throw err;
    }
  }

  async function fetchCloudFileAsFile(fileMeta, signal = undefined) {
    const res = await fetch(`/api/cloud/files/${encodeURIComponent(fileMeta.id)}/content`, {
      credentials: "same-origin",
      cache: "no-store",
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      const err = new Error(`Failed loading ${fileMeta.filename} (${res.status})`);
      err.status = res.status;
      throw err;
    }
    const blob = await res.blob();
    return new File([blob], fileMeta.filename, {
      type: fileMeta.mimeType || blob.type || "application/octet-stream",
      lastModified: (fileMeta.updatedAt || Math.floor(Date.now() / 1000)) * 1000,
    });
  }

  function openSaveChooserModal(req) {
    return new Promise((resolve) => {
      const user = state.user;
      let quotaBytes = Number((user && user.quotaBytes) || QUOTA_DEFAULT_BYTES);
      let usedBytes = Number((user && user.usedBytes) || 0);
      let reservedBytes = Number((user && user.reservedBytes) || 0);
      let wouldExceed = usedBytes + reservedBytes + req.sizeBytes > quotaBytes;
      let conflictMode = "keep_both";
      const existingMap = new Map();
      let activeUploadAbort = null;

      const backdrop = showModalHtml(
        `
        <div class="craft-cloud-dialog__head">
          <h2 id="craftCloudModalTitle" class="craft-cloud-dialog__title">Save or Export File</h2>
          <button type="button" class="craft-cloud-btn" data-modal-close aria-label="Cancel save">
            <i class="bi bi-x-lg" aria-hidden="true"></i>
          </button>
        </div>
        <div class="craft-cloud-dialog__body">
          <div class="craft-cloud-field">
            <label class="craft-cloud-label" for="craftSaveFilename">File Name</label>
            <input id="craftSaveFilename" type="text" class="craft-cloud-input" value="${escapeHtml(req.filename)}">
          </div>
          <div class="craft-cloud-toolbar">
            <span class="craft-cloud-bar__sub">App: <strong>${escapeHtml(APP_LABELS[req.appSlug] || req.appSlug)}</strong> · Size: <strong>${formatBytes(req.sizeBytes)}</strong></span>
            <div id="craftSaveQuotaHost">${user ? renderQuotaMeterHtml(user) : ""}</div>
          </div>
          <div id="craftSaveConflictBox" class="craft-cloud-conflict" hidden>
            <div id="craftSaveConflictMsg"></div>
            <div class="craft-cloud-conflict__opts" role="radiogroup" aria-label="Same filename handling">
              <label class="craft-cloud-conflict__choice">
                <input type="radio" name="craftSaveConflictMode" value="keep_both" checked>
                <span>Keep both (save numbered copy)</span>
              </label>
              <label class="craft-cloud-conflict__choice">
                <input type="radio" name="craftSaveConflictMode" value="replace">
                <span>Replace existing file</span>
              </label>
            </div>
          </div>
          <div id="craftSaveQuotaAlert" class="craft-cloud-alert craft-cloud-alert--error" role="alert" ${wouldExceed ? "" : "hidden"}>
            <i class="bi bi-exclamation-triangle" aria-hidden="true"></i>
            <span id="craftSaveQuotaMsg">Cloud quota exceeded (${formatBytes(usedBytes + reservedBytes)} used of ${formatBytes(quotaBytes)}). Free space in Cloud Drive or save locally to your device.</span>
          </div>
          <div id="craftSaveAlert" class="craft-cloud-alert craft-cloud-alert--error" role="alert" hidden></div>
          <div id="craftSaveProgressWrap" hidden>
            <div class="craft-cloud-progress"><div id="craftSaveProgressBar" class="craft-cloud-progress__bar"></div></div>
            <p id="craftSaveProgressText" class="craft-cloud-bar__sub mt-1">Uploading to Creative Cloud...</p>
          </div>
        </div>
        <div class="craft-cloud-dialog__foot">
          <button type="button" class="craft-cloud-btn" data-modal-close>Cancel</button>
          <button id="craftSaveLocalBtn" type="button" class="craft-cloud-btn">
            <i class="bi bi-download" aria-hidden="true"></i>
            <span>Save to Device</span>
          </button>
          <button id="craftSaveBothBtn" type="button" class="craft-cloud-btn" ${wouldExceed ? "disabled" : ""}>
            <i class="bi bi-layers" aria-hidden="true"></i>
            <span>Save Both</span>
          </button>
          <button id="craftSaveCloudBtn" type="button" class="craft-cloud-btn craft-cloud-btn--primary" ${wouldExceed ? "disabled" : ""}>
            <i class="bi bi-cloud-arrow-up" aria-hidden="true"></i>
            <span>Save to Cloud</span>
          </button>
        </div>
      `,
        false,
        (result) => {
          if (!result || result.cancelled) {
            if (activeUploadAbort) {
              activeUploadAbort.abort(new Error("Upload cancelled by user"));
            }
          }
          resolve(result || { cancelled: true });
        }
      );

      const nameInput = backdrop.querySelector("#craftSaveFilename");
      const conflictBox = backdrop.querySelector("#craftSaveConflictBox");
      const conflictMsg = backdrop.querySelector("#craftSaveConflictMsg");
      const quotaAlert = backdrop.querySelector("#craftSaveQuotaAlert");
      const quotaMsg = backdrop.querySelector("#craftSaveQuotaMsg");
      const quotaHost = backdrop.querySelector("#craftSaveQuotaHost");
      const alertBox = backdrop.querySelector("#craftSaveAlert");
      const progressWrap = backdrop.querySelector("#craftSaveProgressWrap");
      const progressBar = backdrop.querySelector("#craftSaveProgressBar");
      const progressText = backdrop.querySelector("#craftSaveProgressText");
      const localBtn = backdrop.querySelector("#craftSaveLocalBtn");
      const cloudBtn = backdrop.querySelector("#craftSaveCloudBtn");
      const bothBtn = backdrop.querySelector("#craftSaveBothBtn");
      let isBusy = false;

      const refreshConflictAndQuotaState = () => {
        const rawTrimmed = nameInput.value.trim();
        const sanitizedLower = rawTrimmed ? sanitizeFilenameClient(rawTrimmed).toLowerCase() : "";
        const existing = sanitizedLower ? existingMap.get(sanitizedLower) || null : null;
        if (existing) {
          conflictMsg.textContent = `A file named "${existing.filename}" (${formatBytes(existing.sizeBytes)}) already exists in ${APP_LABELS[req.appSlug] || req.appSlug}.`;
          conflictBox.hidden = false;
        } else {
          conflictBox.hidden = true;
          conflictMode = "keep_both";
          const keepRadio = backdrop.querySelector("input[name='craftSaveConflictMode'][value='keep_both']");
          if (keepRadio) keepRadio.checked = true;
        }

        const replaceableBytes = existing && conflictMode === "replace" ? Number(existing.sizeBytes || 0) : 0;
        wouldExceed = usedBytes + reservedBytes - replaceableBytes + req.sizeBytes > quotaBytes;
        if (quotaMsg) {
          quotaMsg.textContent = `Cloud quota exceeded (${formatBytes(usedBytes + reservedBytes)} used of ${formatBytes(quotaBytes)}). Free space in Cloud Drive or save locally to your device.`;
        }
        quotaAlert.hidden = !wouldExceed;
        cloudBtn.disabled = isBusy || wouldExceed;
        bothBtn.disabled = isBusy || wouldExceed;
      };

      const setBusy = (busy) => {
        isBusy = busy;
        nameInput.disabled = busy;
        localBtn.disabled = busy;
        backdrop.querySelectorAll("input[name='craftSaveConflictMode']").forEach((r) => {
          r.disabled = busy;
        });
        cloudBtn.disabled = busy || wouldExceed;
        bothBtn.disabled = busy || wouldExceed;
      };

      const validateSaveFilename = () => {
        const val = nameInput.value.trim();
        if (!val) {
          alertBox.textContent = "Please enter a file name.";
          alertBox.hidden = false;
          nameInput.focus();
          return "";
        }
        return val;
      };

      nameInput.addEventListener("input", () => {
        alertBox.hidden = true;
        refreshConflictAndQuotaState();
      });
      backdrop.querySelectorAll("input[name='craftSaveConflictMode']").forEach((radio) => {
        radio.addEventListener("change", () => {
          if (radio.checked) {
            conflictMode = radio.value;
            refreshConflictAndQuotaState();
          }
        });
      });

      (async () => {
        const allAppFiles = [];
        let nextOffset = 0;
        let lastQuota = null;
        while (true) {
          const data = await apiJson(
            `/api/cloud/files?app=${encodeURIComponent(req.appSlug || "general")}&offset=${nextOffset}`,
            { method: "GET" }
          );
          if (data && data.quota) lastQuota = data.quota;
          const chunk = (data && data.files) || [];
          allAppFiles.push(...chunk);
          if (!data || !data.hasMore || chunk.length === 0 || allAppFiles.length >= 5000) break;
          nextOffset += chunk.length;
        }
        return { files: allAppFiles, quota: lastQuota };
      })()
        .then((data) => {
          if (data && data.quota) {
            usedBytes = Number(data.quota.usedBytes || 0);
            reservedBytes = Number(data.quota.reservedBytes || 0);
            quotaBytes = Number(data.quota.quotaBytes || quotaBytes);
            if (state.user) {
              persistState({
                ...state,
                user: { ...state.user, usedBytes, quotaBytes },
              });
              if (quotaHost) {
                quotaHost.innerHTML = renderQuotaMeterHtml(state.user);
              }
            }
          }
          existingMap.clear();
          for (const f of data.files || []) {
            if (f && f.filename) {
              existingMap.set(f.filename.toLowerCase(), f);
            }
          }
          refreshConflictAndQuotaState();
        })
        .catch((err) => {
          if (err && err.status === 401) {
            alertBox.textContent = "Your Cloud session has expired. Save locally or sign in again.";
            alertBox.hidden = false;
          }
        });

      localBtn.addEventListener("click", () => {
        const finalName = validateSaveFilename();
        if (!finalName) return;
        if (typeof req.onLocal === "function") req.onLocal(finalName);
        closeModal({ source: "local", filename: finalName });
      });

      const handleCloudUpload = async (alsoLocal) => {
        const finalName = validateSaveFilename();
        if (!finalName) return;
        alertBox.hidden = true;
        progressWrap.hidden = false;
        setBusy(true);
        const ac = new AbortController();
        activeUploadAbort = ac;
        try {
          const completed = await uploadBlobToCloud({
            appSlug: req.appSlug,
            filename: finalName,
            mimeType: req.mimeType,
            blob: req.blob,
            kind: "document",
            conflictMode,
            signal: ac.signal,
            onProgress: ({ part, totalParts, uploadedBytes, totalBytes }) => {
              const pct = Math.round((uploadedBytes / Math.max(1, totalBytes)) * 100);
              progressBar.style.width = `${pct}%`;
              progressText.textContent = `Uploading part ${part} of ${totalParts} (${pct}%)...`;
            },
          });
          if (ac.signal.aborted) return;
          const savedName = (completed && completed.file && completed.file.filename) || finalName;
          if (alsoLocal && typeof req.onLocal === "function") {
            req.onLocal(savedName);
          }
          closeModal({
            source: alsoLocal ? "both" : "cloud",
            filename: savedName,
            file: completed.file,
            replaced: Boolean(completed.replaced),
          });
        } catch (err) {
          if (err && err.status === 401) {
            progressWrap.hidden = true;
            alertBox.textContent = "Your session expired. Save to Device now, then sign in again.";
            alertBox.hidden = false;
            setBusy(false);
            return;
          }
          if (ac.signal.aborted) return;
          progressWrap.hidden = true;
          alertBox.textContent = err.message || "Failed uploading to cloud storage";
          alertBox.hidden = false;
          setBusy(false);
        } finally {
          if (activeUploadAbort === ac) activeUploadAbort = null;
        }
      };

      cloudBtn.addEventListener("click", () => handleCloudUpload(false));
      bothBtn.addEventListener("click", () => handleCloudUpload(true));
    });
  }

  function matchesAcceptFilter(fileMeta, acceptStr) {
    if (!acceptStr || !String(acceptStr).trim()) return true;
    const tokens = String(acceptStr)
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (tokens.length === 0) return true;
    const fname = String((fileMeta && fileMeta.filename) || "").toLowerCase();
    const mime = String((fileMeta && fileMeta.mimeType) || "").toLowerCase().split(";")[0].trim();
    return tokens.some((tok) => {
      if (tok === "*/*") return true;
      if (tok.startsWith(".")) return fname.endsWith(tok);
      if (tok.endsWith("/*")) return mime.startsWith(tok.slice(0, tok.length - 1));
      return mime === tok;
    });
  }

  function openCloudFileChooserModal(req) {
    return new Promise((resolve) => {
      let currentFilter = req.appSlug && req.appSlug !== "general" ? req.appSlug : "all";
      let searchTerm = "";
      const hasAcceptFilter = Boolean(req.accept && String(req.accept).trim());
      let enforceAcceptFilter = hasAcceptFilter;
      const allowMultiple = Boolean(req.multiple);
      const selectedIds = new Set();

      let chooserLoadSeq = 0;
      let chooserSearchTimer = null;
      let activeFetchAbort = null;
      let latestFiles = [];

      const backdrop = showModalHtml(
        `
        <div class="craft-cloud-dialog__head">
          <h2 id="craftCloudModalTitle" class="craft-cloud-dialog__title">Open from Creative Cloud or Device</h2>
          <button type="button" class="craft-cloud-btn" data-modal-close aria-label="Cancel open">
            <i class="bi bi-x-lg" aria-hidden="true"></i>
          </button>
        </div>
        <div class="craft-cloud-dialog__body">
          <div class="craft-cloud-toolbar">
            <button id="craftChooserLocalBtn" type="button" class="craft-cloud-btn craft-cloud-btn--primary">
              <i class="bi bi-laptop" aria-hidden="true"></i>
              <span>Browse This Device (Local)</span>
            </button>
            <div class="craft-cloud-tabs" role="tablist" aria-label="Cloud file filter">
              <button type="button" role="tab" class="craft-cloud-tab" data-filter-tab="${escapeHtml(req.appSlug || "general")}" aria-selected="${currentFilter !== "all"}" tabindex="${currentFilter !== "all" ? "0" : "-1"}">${escapeHtml(APP_LABELS[req.appSlug] || "This App")}</button>
              <button type="button" role="tab" class="craft-cloud-tab" data-filter-tab="all" aria-selected="${currentFilter === "all"}" tabindex="${currentFilter === "all" ? "0" : "-1"}">All Cloud Files</button>
            </div>
          </div>
          <div class="craft-cloud-field">
            <label class="craft-cloud-label" for="craftChooserSearch">Filter Cloud Files</label>
            <input id="craftChooserSearch" type="search" class="craft-cloud-input" placeholder="Search by file name...">
            ${
              hasAcceptFilter
                ? `<label class="craft-cloud-conflict__choice" style="align-self: flex-start;">
                     <input id="craftChooserMatchAccept" type="checkbox" checked>
                     <span>Only show compatible formats (${escapeHtml(req.accept)})</span>
                   </label>`
                : ""
            }
          </div>
          <div id="craftChooserAlert" class="craft-cloud-alert craft-cloud-alert--error" role="alert" hidden></div>
          <div id="craftChooserList" class="craft-cloud-list"></div>
        </div>
        <div class="craft-cloud-dialog__foot">
          <button type="button" class="craft-cloud-btn" data-modal-close>Cancel</button>
          ${
            allowMultiple
              ? `<button id="craftChooserOpenSelectedBtn" type="button" class="craft-cloud-btn craft-cloud-btn--primary" disabled>Open Selected (0)</button>`
              : ""
          }
        </div>
      `,
        true,
        (result) => resolve(result || { source: "cancelled", files: [] }),
        {
          onCleanup: () => {
            if (chooserSearchTimer !== null) {
              clearTimeout(chooserSearchTimer);
              chooserSearchTimer = null;
            }
            if (activeFetchAbort) {
              activeFetchAbort.abort(new Error("File chooser closed"));
              activeFetchAbort = null;
            }
          },
        }
      );

      backdrop.querySelector("#craftChooserLocalBtn").addEventListener("click", () => {
        try {
          if (typeof req.onChooseLocal === "function") {
            req.onChooseLocal();
          }
          closeModal({ source: "local", nativePickerOpened: true, files: [] });
        } catch (err) {
          closeModal({ source: "cancelled", files: [], error: err });
        }
      });

      const listEl = backdrop.querySelector("#craftChooserList");
      const alertBox = backdrop.querySelector("#craftChooserAlert");
      const searchInput = backdrop.querySelector("#craftChooserSearch");
      const acceptCheckbox = backdrop.querySelector("#craftChooserMatchAccept");
      const openSelectedBtn = backdrop.querySelector("#craftChooserOpenSelectedBtn");

      const getVisibleFiles = () =>
        enforceAcceptFilter
          ? latestFiles.filter((f) => matchesAcceptFilter(f, req.accept))
          : latestFiles;

      const updateMultiButton = () => {
        if (!openSelectedBtn) return;
        const visibleIds = new Set(getVisibleFiles().map((f) => f.id));
        for (const id of Array.from(selectedIds)) {
          if (!visibleIds.has(id)) selectedIds.delete(id);
        }
        const count = selectedIds.size;
        openSelectedBtn.disabled = count === 0;
        openSelectedBtn.textContent = `Open Selected (${count})`;
      };

      const renderFileList = () => {
        const visibleFiles = getVisibleFiles();
        updateMultiButton();

        if (visibleFiles.length === 0) {
          const msg =
            enforceAcceptFilter && latestFiles.length > 0
              ? `No cloud files match ${req.accept}. Uncheck format filtering above to view all ${latestFiles.length} file(s).`
              : "No saved cloud files found here yet. Save a file in any app or switch to All Cloud Files.";
          listEl.innerHTML = `<div class="craft-cloud-state"><i class="bi bi-cloud" style="font-size: 24px;" aria-hidden="true"></i><span>${escapeHtml(msg)}</span></div>`;
          return;
        }
        listEl.innerHTML = "";
        for (const f of visibleFiles) {
          const row = document.createElement("div");
          row.className = "craft-cloud-file-row";
          const isChecked = selectedIds.has(f.id);
          row.innerHTML = `
            <div class="craft-cloud-file-row__info">
              <div class="craft-cloud-file-row__name">
                ${
                  allowMultiple
                    ? `<label class="d-inline-flex align-items-center gap-2 mb-0" style="cursor:pointer;">
                         <input type="checkbox" class="form-check-input mt-0" data-select-cloud-id="${escapeHtml(f.id)}" ${isChecked ? "checked" : ""} aria-label="Select ${escapeHtml(f.filename)}">
                         <span>${escapeHtml(f.filename)}</span>
                       </label>`
                    : escapeHtml(f.filename)
                }
              </div>
              <div class="craft-cloud-file-row__meta">${escapeHtml(APP_LABELS[f.appSlug] || f.appSlug)} · ${formatBytes(f.sizeBytes)} · ${escapeHtml(formatDate(f.updatedAt))}</div>
            </div>
            <div class="craft-cloud-file-row__actions">
              <button type="button" class="craft-cloud-btn craft-cloud-btn--primary" data-open-cloud-id="${escapeHtml(f.id)}">Open</button>
            </div>
          `;
          if (allowMultiple) {
            const cb = row.querySelector("[data-select-cloud-id]");
            cb.addEventListener("change", () => {
              if (cb.checked) selectedIds.add(f.id);
              else selectedIds.delete(f.id);
              updateMultiButton();
            });
          }
          const openBtn = row.querySelector("[data-open-cloud-id]");
          openBtn.addEventListener("click", async () => {
            alertBox.hidden = true;
            openBtn.disabled = true;
            openBtn.textContent = "Downloading...";
            const ac = typeof AbortController === "function" ? new AbortController() : null;
            activeFetchAbort = ac;
            try {
              const fileObj = await fetchCloudFileAsFile(f, ac ? ac.signal : undefined);
              if (ac && ac.signal.aborted) return;
              closeModal({ source: "cloud", files: [fileObj] });
            } catch (err) {
              if (ac && ac.signal.aborted) return;
              alertBox.textContent = (err && err.message) || "Failed downloading file from cloud storage";
              alertBox.hidden = false;
              openBtn.disabled = false;
              openBtn.textContent = "Retry Open";
            } finally {
              if (activeFetchAbort === ac) activeFetchAbort = null;
            }
          });
          listEl.appendChild(row);
        }
      };

      if (acceptCheckbox) {
        acceptCheckbox.addEventListener("change", () => {
          enforceAcceptFilter = acceptCheckbox.checked;
          renderFileList();
        });
      }

      if (openSelectedBtn) {
        openSelectedBtn.addEventListener("click", async () => {
          const visibleFiles = getVisibleFiles();
          const chosen = visibleFiles.filter((f) => selectedIds.has(f.id));
          if (chosen.length === 0) return;
          alertBox.hidden = true;
          openSelectedBtn.disabled = true;
          openSelectedBtn.textContent = `Downloading (${chosen.length})...`;
          const ac = typeof AbortController === "function" ? new AbortController() : null;
          activeFetchAbort = ac;
          try {
            const downloaded = await Promise.all(
              chosen.map((fileMeta) => fetchCloudFileAsFile(fileMeta, ac ? ac.signal : undefined))
            );
            if (ac && ac.signal.aborted) return;
            closeModal({ source: "cloud", files: downloaded });
          } catch (err) {
            if (ac && ac.signal.aborted) return;
            alertBox.textContent = (err && err.message) || "Failed downloading selected files from cloud storage";
            alertBox.hidden = false;
            updateMultiButton();
          } finally {
            if (activeFetchAbort === ac) activeFetchAbort = null;
          }
        });
      }

      async function loadFiles() {
        const seq = ++chooserLoadSeq;
        alertBox.hidden = true;
        alertBox.textContent = "";
        listEl.innerHTML = `<div class="craft-cloud-state" role="status"><div class="spinner-border spinner-border-sm text-light" aria-hidden="true"></div><span>Loading cloud files...</span></div>`;
        try {
          const qs = new URLSearchParams();
          if (currentFilter && currentFilter !== "all") qs.set("app", currentFilter);
          if (searchTerm) qs.set("search", searchTerm);
          const data = await apiJson(`/api/cloud/files?${qs.toString()}`, { method: "GET" });
          if (seq !== chooserLoadSeq) return;
          latestFiles = data.files || [];
          renderFileList();
        } catch (err) {
          if (seq !== chooserLoadSeq) return;
          if (err && err.status === 401) {
            listEl.innerHTML = `<div class="craft-cloud-state"><i class="bi bi-shield-exclamation" aria-hidden="true"></i><span>Your Cloud session has expired. Sign in again or browse a local file.</span><button type="button" class="craft-cloud-btn craft-cloud-btn--primary" id="craftChooserSignInBtn">Sign In</button></div>`;
            const reSignIn = listEl.querySelector("#craftChooserSignInBtn");
            if (reSignIn) reSignIn.addEventListener("click", () => openAuthModal("login"));
            return;
          }
          listEl.innerHTML = `<div class="craft-cloud-state"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i><span>${escapeHtml(err.message || "Failed to load cloud files")}</span><button type="button" class="craft-cloud-btn" id="craftChooserRetryBtn">Retry</button></div>`;
          const retry = listEl.querySelector("#craftChooserRetryBtn");
          if (retry) retry.addEventListener("click", loadFiles);
        }
      }

      backdrop.querySelectorAll("[data-filter-tab]").forEach((tab) => {
        tab.addEventListener("click", () => {
          currentFilter = tab.getAttribute("data-filter-tab");
          backdrop.querySelectorAll("[data-filter-tab]").forEach((t) => {
            const active = t === tab;
            t.setAttribute("aria-selected", String(active));
            t.setAttribute("tabindex", active ? "0" : "-1");
          });
          loadFiles();
        });
      });

      searchInput.addEventListener("input", () => {
        searchTerm = searchInput.value.trim();
        if (chooserSearchTimer !== null) clearTimeout(chooserSearchTimer);
        chooserSearchTimer = setTimeout(() => {
          chooserSearchTimer = null;
          loadFiles();
        }, 120);
      });

      loadFiles();
    });
  }

  function openCloudDriveModal(initialApp = "all") {
    if (!state.authenticated) {
      openAuthModal("login");
      return;
    }

    let currentFilter = initialApp || "all";
    let searchTerm = "";
    let driveLoadSeq = 0;
    let driveSearchTimer = null;
    let activeDriveAbort = null;
    let pendingFocusFileId = null;

    const appSelectOptions =
      initialApp === "all"
        ? `<select id="craftDriveAppFilter" class="craft-cloud-input" style="max-width: 210px;" aria-label="Filter by app">
             <option value="all">All 12 Studios &amp; General</option>
             ${Object.entries(APP_LABELS)
               .map(([slugVal, labelVal]) => `<option value="${escapeHtml(slugVal)}">${escapeHtml(labelVal)}</option>`)
               .join("")}
           </select>`
        : "";

    const backdrop = showModalHtml(
      `
      <div class="craft-cloud-dialog__head">
        <h2 id="craftCloudModalTitle" class="craft-cloud-dialog__title">Creative Cloud Drive</h2>
        <button type="button" class="craft-cloud-btn" data-modal-close aria-label="Close Cloud Drive">
          <i class="bi bi-x-lg" aria-hidden="true"></i>
        </button>
      </div>
      <div class="craft-cloud-dialog__body">
        <div class="craft-cloud-toolbar">
          <div id="craftDriveQuotaHost">${renderQuotaMeterHtml(state.user)}</div>
          <div>
            <button id="craftDriveUploadBtn" type="button" class="craft-cloud-btn craft-cloud-btn--primary">
              <i class="bi bi-upload" aria-hidden="true"></i>
              <span>Upload to Cloud</span>
            </button>
            <input id="craftDriveUploadInput" type="file" hidden>
          </div>
        </div>
        <div id="craftDriveAlert" class="craft-cloud-alert craft-cloud-alert--error" role="alert" hidden></div>
        <div id="craftDriveProgressWrap" hidden>
          <div class="craft-cloud-progress"><div id="craftDriveProgressBar" class="craft-cloud-progress__bar"></div></div>
          <p id="craftDriveProgressText" class="craft-cloud-bar__sub mt-1">Uploading...</p>
        </div>
        <div class="craft-cloud-toolbar">
          <div class="craft-cloud-tabs" role="tablist" aria-label="Cloud storage filter">
            <button type="button" role="tab" class="craft-cloud-tab" data-drive-tab="all" aria-selected="${currentFilter === "all"}" tabindex="${currentFilter === "all" ? "0" : "-1"}">All Apps</button>
            ${
              initialApp && initialApp !== "all" && initialApp !== "general"
                ? `<button type="button" role="tab" class="craft-cloud-tab" data-drive-tab="${escapeHtml(initialApp)}" aria-selected="${currentFilter === initialApp}" tabindex="${currentFilter === initialApp ? "0" : "-1"}">${escapeHtml(APP_LABELS[initialApp] || initialApp)}</button>`
                : ""
            }
          </div>
          ${appSelectOptions}
          <input id="craftDriveSearch" type="search" class="craft-cloud-input" style="max-width: 240px;" placeholder="Search files..." aria-label="Search cloud files">
        </div>
        <div id="craftDriveList" class="craft-cloud-list"></div>
      </div>
      <div class="craft-cloud-dialog__foot">
        <button type="button" class="craft-cloud-btn" data-modal-close>Close</button>
      </div>
    `,
      true,
      () => {
        if (activeDriveAbort) {
          activeDriveAbort.abort(new Error("Cloud Drive closed"));
        }
      },
      {
        onCleanup: () => {
          if (driveSearchTimer !== null) {
            clearTimeout(driveSearchTimer);
            driveSearchTimer = null;
          }
          if (activeDriveAbort) {
            activeDriveAbort.abort(new Error("Cloud Drive closed"));
            activeDriveAbort = null;
          }
        },
      }
    );

    const listEl = backdrop.querySelector("#craftDriveList");
    const quotaHost = backdrop.querySelector("#craftDriveQuotaHost");
    const alertBox = backdrop.querySelector("#craftDriveAlert");
    const uploadBtn = backdrop.querySelector("#craftDriveUploadBtn");
    const uploadInput = backdrop.querySelector("#craftDriveUploadInput");
    const progressWrap = backdrop.querySelector("#craftDriveProgressWrap");
    const progressBar = backdrop.querySelector("#craftDriveProgressBar");
    const progressText = backdrop.querySelector("#craftDriveProgressText");
    const searchInput = backdrop.querySelector("#craftDriveSearch");
    const appFilterSelect = backdrop.querySelector("#craftDriveAppFilter");

    function setDriveNotice(message, variant = "error") {
      if (!message) {
        alertBox.hidden = true;
        alertBox.textContent = "";
        return;
      }
      alertBox.className = `craft-cloud-alert ${variant === "ok" ? "craft-cloud-alert--ok" : "craft-cloud-alert--error"}`;
      alertBox.textContent = message;
      alertBox.hidden = false;
    }

    async function loadDrive() {
      const seq = ++driveLoadSeq;
      const focusTargetId = pendingFocusFileId;
      pendingFocusFileId = null;
      listEl.innerHTML = `<div class="craft-cloud-state" role="status"><div class="spinner-border spinner-border-sm text-light" aria-hidden="true"></div><span>Loading cloud files...</span></div>`;
      try {
        const qs = new URLSearchParams();
        if (currentFilter && currentFilter !== "all") qs.set("app", currentFilter);
        if (searchTerm) qs.set("search", searchTerm);
        const data = await apiJson(`/api/cloud/files?${qs.toString()}`, { method: "GET" });
        if (seq !== driveLoadSeq) return;
        if (data.quota && state.user) {
          persistState({
            ...state,
            user: { ...state.user, usedBytes: data.quota.usedBytes, quotaBytes: data.quota.quotaBytes },
          });
          quotaHost.innerHTML = renderQuotaMeterHtml(state.user);
        }
        const files = data.files || [];
        if (files.length === 0) {
          listEl.innerHTML = `<div class="craft-cloud-state"><i class="bi bi-folder2" style="font-size: 24px;" aria-hidden="true"></i><span>Your cloud folder is empty. Use Upload to Cloud above or save directly from any app.</span></div>`;
          return;
        }
        listEl.innerHTML = "";
        let focusRestoreBtn = null;
        for (const f of files) {
          const row = document.createElement("div");
          row.className = "craft-cloud-file-row";
          row.innerHTML = `
            <div class="craft-cloud-file-row__info">
              <div class="craft-cloud-file-row__name">${escapeHtml(f.filename)}</div>
              <div class="craft-cloud-file-row__meta">${escapeHtml(APP_LABELS[f.appSlug] || f.appSlug)} · ${formatBytes(f.sizeBytes)} · ${escapeHtml(formatDate(f.updatedAt))}</div>
            </div>
            <div class="craft-cloud-file-row__actions">
              <a class="craft-cloud-btn" href="/api/cloud/files/${encodeURIComponent(f.id)}/content" download="${escapeHtml(f.filename)}">
                <i class="bi bi-download" aria-hidden="true"></i>
                <span>Download</span>
              </a>
              <button type="button" class="craft-cloud-btn" data-rename-id="${escapeHtml(f.id)}">Rename</button>
              <button type="button" class="craft-cloud-btn craft-cloud-btn--danger" data-delete-id="${escapeHtml(f.id)}" aria-label="Delete ${escapeHtml(f.filename)}">Delete</button>
            </div>
          `;
          const renameBtn = row.querySelector("[data-rename-id]");
          if (focusTargetId && focusTargetId === f.id) {
            focusRestoreBtn = renameBtn;
          }
          renameBtn.addEventListener("click", () => {
            const infoEl = row.querySelector(".craft-cloud-file-row__info");
            const actionsEl = row.querySelector(".craft-cloud-file-row__actions");
            if (!infoEl || !actionsEl) return;
            actionsEl.hidden = true;
            infoEl.innerHTML = `
              <form class="craft-cloud-rename-form">
                <input type="text" class="craft-cloud-input" value="${escapeHtml(f.filename)}" aria-label="New file name" required maxlength="180">
                <button type="submit" class="craft-cloud-btn craft-cloud-btn--primary">Save</button>
                <button type="button" class="craft-cloud-btn" data-rename-cancel>Cancel</button>
              </form>
            `;
            const form = infoEl.querySelector("form");
            const input = infoEl.querySelector("input");
            input.focus();
            input.select();
            infoEl.querySelector("[data-rename-cancel]").addEventListener("click", () => {
              pendingFocusFileId = f.id;
              loadDrive();
            });
            form.addEventListener("submit", async (e) => {
              e.preventDefault();
              const nextName = input.value.trim();
              if (!nextName || nextName === f.filename) {
                pendingFocusFileId = f.id;
                await loadDrive();
                return;
              }
              const saveBtn = infoEl.querySelector("button[type='submit']");
              const cancelBtn = infoEl.querySelector("[data-rename-cancel]");
              if (saveBtn) saveBtn.disabled = true;
              if (cancelBtn) cancelBtn.disabled = true;
              setDriveNotice("");
              try {
                await apiJson(`/api/cloud/files/${encodeURIComponent(f.id)}`, {
                  method: "PATCH",
                  body: JSON.stringify({ filename: nextName }),
                });
                if (searchTerm && !nextName.toLowerCase().includes(searchTerm.toLowerCase())) {
                  searchTerm = "";
                  searchInput.value = "";
                  setDriveNotice(`Renamed to "${nextName}". Search filter cleared so the file stays visible.`, "ok");
                }
                pendingFocusFileId = f.id;
                await loadDrive();
              } catch (err) {
                setDriveNotice(err.message || "Failed renaming file", "error");
                pendingFocusFileId = f.id;
                await loadDrive();
              }
            });
          });
          const actionsEl = row.querySelector(".craft-cloud-file-row__actions");
          const deleteBtn = row.querySelector("[data-delete-id]");
          deleteBtn.addEventListener("click", () => {
            deleteBtn.hidden = true;
            const confirmWrap = document.createElement("span");
            confirmWrap.className = "d-inline-flex gap-1 align-items-center";
            confirmWrap.innerHTML = `
              <button type="button" class="craft-cloud-btn craft-cloud-btn--danger" data-confirm-delete-id="${escapeHtml(f.id)}" aria-label="Confirm delete ${escapeHtml(f.filename)}">Confirm</button>
              <button type="button" class="craft-cloud-btn" data-cancel-delete-id="${escapeHtml(f.id)}" aria-label="Cancel delete ${escapeHtml(f.filename)}">Cancel</button>
            `;
            actionsEl.appendChild(confirmWrap);
            const confirmBtn = confirmWrap.querySelector("[data-confirm-delete-id]");
            const cancelBtn = confirmWrap.querySelector("[data-cancel-delete-id]");
            confirmBtn.focus();
            cancelBtn.addEventListener("click", () => {
              confirmWrap.remove();
              deleteBtn.hidden = false;
              deleteBtn.focus();
            });
            confirmBtn.addEventListener("click", async () => {
              confirmBtn.disabled = true;
              cancelBtn.disabled = true;
              setDriveNotice("");
              try {
                await apiJson(`/api/cloud/files/${encodeURIComponent(f.id)}`, { method: "DELETE" });
                await loadDrive();
              } catch (err) {
                setDriveNotice(err.message || "Failed deleting file", "error");
                confirmBtn.disabled = false;
                cancelBtn.disabled = false;
              }
            });
          });
          listEl.appendChild(row);
        }
        if (focusRestoreBtn && typeof focusRestoreBtn.focus === "function") {
          focusRestoreBtn.focus();
        }
      } catch (err) {
        if (seq !== driveLoadSeq) return;
        if (err && err.status === 401) {
          listEl.innerHTML = `<div class="craft-cloud-state"><i class="bi bi-shield-exclamation" aria-hidden="true"></i><span>Your Cloud session has expired. Sign in again to access Cloud Drive.</span><button type="button" class="craft-cloud-btn craft-cloud-btn--primary" id="craftDriveSignInBtn">Sign In</button></div>`;
          const signBtn = listEl.querySelector("#craftDriveSignInBtn");
          if (signBtn) signBtn.addEventListener("click", () => openAuthModal("login"));
          return;
        }
        listEl.innerHTML = `<div class="craft-cloud-state"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i><span>${escapeHtml(err.message || "Unable to load cloud storage")}</span><button type="button" class="craft-cloud-btn" id="craftDriveRetryBtn">Retry</button></div>`;
        const retry = listEl.querySelector("#craftDriveRetryBtn");
        if (retry) retry.addEventListener("click", loadDrive);
      }
    }

    if (uploadBtn) {
      uploadBtn.addEventListener("click", () => {
        if (!activeDriveAbort) uploadInput.click();
      });
    }

    uploadInput.addEventListener("change", async () => {
      const file = uploadInput.files && uploadInput.files[0];
      uploadInput.value = "";
      if (!file || activeDriveAbort) return;
      setDriveNotice("");
      if (uploadBtn) uploadBtn.disabled = true;
      progressWrap.hidden = false;
      const ac = new AbortController();
      activeDriveAbort = ac;
      try {
        const targetSlug = currentFilter && currentFilter !== "all" ? currentFilter : getCurrentAppSlug();
        const completed = await uploadBlobToCloud({
          appSlug: targetSlug,
          filename: file.name,
          mimeType: file.type,
          blob: file,
          kind: "asset",
          conflictMode: "keep_both",
          signal: ac.signal,
          onProgress: ({ part, totalParts, uploadedBytes, totalBytes }) => {
            const pct = Math.round((uploadedBytes / Math.max(1, totalBytes)) * 100);
            progressBar.style.width = `${pct}%`;
            progressText.textContent = `Uploading part ${part} of ${totalParts} (${pct}%)...`;
          },
        });
        if (ac.signal.aborted) return;
        progressWrap.hidden = true;
        await loadDrive();
        const savedName = completed && completed.file && completed.file.filename;
        if (savedName && savedName !== file.name) {
          setDriveNotice(`Uploaded as "${savedName}" (existing file kept).`, "ok");
        }
      } catch (err) {
        if (ac.signal.aborted) return;
        progressWrap.hidden = true;
        setDriveNotice(err.message || "Upload failed", "error");
      } finally {
        if (uploadBtn) uploadBtn.disabled = false;
        if (activeDriveAbort === ac) activeDriveAbort = null;
      }
    });

    backdrop.querySelectorAll("[data-drive-tab]").forEach((tab) => {
      tab.addEventListener("click", () => {
        currentFilter = tab.getAttribute("data-drive-tab");
        if (appFilterSelect) appFilterSelect.value = currentFilter === "all" ? "all" : currentFilter;
        backdrop.querySelectorAll("[data-drive-tab]").forEach((t) => {
          const active = t === tab;
          t.setAttribute("aria-selected", String(active));
          t.setAttribute("tabindex", active ? "0" : "-1");
        });
        loadDrive();
      });
    });

    if (appFilterSelect) {
      appFilterSelect.addEventListener("change", () => {
        currentFilter = appFilterSelect.value || "all";
        backdrop.querySelectorAll("[data-drive-tab]").forEach((t) => {
          const active = t.getAttribute("data-drive-tab") === currentFilter || (currentFilter === "all" && t.getAttribute("data-drive-tab") === "all");
          t.setAttribute("aria-selected", String(active));
          t.setAttribute("tabindex", active ? "0" : "-1");
        });
        loadDrive();
      });
    }

    searchInput.addEventListener("input", () => {
      searchTerm = searchInput.value.trim();
      if (driveSearchTimer !== null) clearTimeout(driveSearchTimer);
      driveSearchTimer = setTimeout(() => {
        driveSearchTimer = null;
        loadDrive();
      }, 120);
    });

    loadDrive();
  }

  // Expose unified bridge handler consumed by wasm-cloud-bridge.js inside all 12 app iframes.
  window.__CRAFT_CLOUD_BRIDGE_HANDLER__ = async function handleCraftBridgeRequest(req) {
    if (!req || !state.authenticated) {
      if (req && req.action === "save" && typeof req.onLocal === "function") {
        req.onLocal(req.filename);
      } else if (req && req.action === "open" && typeof req.onChooseLocal === "function") {
        req.onChooseLocal();
      }
      return { source: "local", files: [] };
    }
    if (req.action === "save") {
      lastTriggerEl = null;
      restoreWorkbenchFocus = true;
      return await openSaveChooserModal(req);
    }
    if (req.action === "open") {
      lastTriggerEl = null;
      restoreWorkbenchFocus = true;
      return await openCloudFileChooserModal(req);
    }
    return null;
  };

  window.CraftCloud = {
    refreshSession,
    openAuthModal,
    openCloudDriveModal,
    uploadBlobToCloud,
    fetchCloudFileAsFile,
    getState: () => ({ ...state }),
  };

  window.addEventListener("storage", (e) => {
    if (e.key !== STATE_STORAGE_KEY && e.key !== null) return;
    const currentSerialized = JSON.stringify(window.__CRAFT_CLOUD_STATE__ || null);
    if (e.key === STATE_STORAGE_KEY && e.newValue === currentSerialized) return;
    refreshSession();
  });

  window.__CRAFT_CLOUD_READY__ = refreshSession();
})();
