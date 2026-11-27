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
  let modalInitialized = false;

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
    try {
      const data = await apiJson("/api/auth/me", { method: "GET" });
      persistState({
        authenticated: Boolean(data && data.authenticated),
        user: data && data.user ? data.user : null,
        loading: false,
      });
    } catch {
      persistState({ authenticated: false, user: null, loading: false });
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
        headerActions.innerHTML = `
          <span class="craft-cloud-pill craft-cloud-pill--auth">
            <i class="bi bi-cloud-check" aria-hidden="true"></i>
            <span>${escapeHtml(state.user.email)} (${formatBytes(state.user.usedBytes)} / ${formatBytes(state.user.quotaBytes)})</span>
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
        else if (act === "open-drive") openCloudDriveModal(getCurrentAppSlug());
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

  function ensureModalRoot() {
    if (modalInitialized) return document.getElementById("craftCloudModalBackdrop");
    modalInitialized = true;

    const backdrop = document.createElement("div");
    backdrop.id = "craftCloudModalBackdrop";
    backdrop.className = "craft-cloud-backdrop";
    backdrop.hidden = true;
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeModal();
    });
    document.body.appendChild(backdrop);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !backdrop.hidden) {
        e.preventDefault();
        closeModal();
      }
    });
    return backdrop;
  }

  function showModalHtml(html, wide = false, onCancel = null) {
    const backdrop = ensureModalRoot();
    if (activeCloseResolver) {
      const prev = activeCloseResolver;
      activeCloseResolver = null;
      prev(null);
    }
    activeCloseResolver = onCancel;

    backdrop.innerHTML = `<div class="craft-cloud-dialog${wide ? " craft-cloud-dialog--wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="craftCloudModalTitle">${html}</div>`;
    backdrop.hidden = false;

    backdrop.querySelectorAll("[data-modal-close]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(null));
    });
    const focusTarget = backdrop.querySelector("input:not([type='hidden']), button:not([disabled])");
    if (focusTarget) {
      setTimeout(() => focusTarget.focus(), 10);
    }
    return backdrop;
  }

  function closeModal(result = null) {
    const backdrop = document.getElementById("craftCloudModalBackdrop");
    if (!backdrop) return;
    backdrop.hidden = true;
    backdrop.innerHTML = "";
    const resolver = activeCloseResolver;
    activeCloseResolver = null;
    if (resolver) resolver(result);
    if (lastTriggerEl && typeof lastTriggerEl.focus === "function") {
      try {
        lastTriggerEl.focus();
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

    const render = () => {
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
            <button type="button" role="tab" class="craft-cloud-tab" data-auth-tab="login" aria-selected="${!isReg}">Sign In</button>
            <button type="button" role="tab" class="craft-cloud-tab" data-auth-tab="register" aria-selected="${isReg}">Create Account</button>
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
      `);

      backdrop.querySelectorAll("[data-auth-tab]").forEach((tab) => {
        tab.addEventListener("click", () => {
          mode = tab.getAttribute("data-auth-tab");
          render();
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
    onProgress,
  }) {
    const cleanName = String(filename || "untitled.bin").trim() || "untitled.bin";
    const totalBytes = blob.size;
    if (totalBytes <= 0) {
      throw new Error("Cannot upload an empty 0-byte file");
    }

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

    const uploadId = init.uploadId;
    const totalParts = Math.max(1, Math.ceil(totalBytes / CHUNK_SIZE_BYTES));

    try {
      for (let partIndex = 0; partIndex < totalParts; partIndex++) {
        const start = partIndex * CHUNK_SIZE_BYTES;
        const end = Math.min(totalBytes, start + CHUNK_SIZE_BYTES);
        const chunk = blob.slice(start, end);
        const buf = await chunk.arrayBuffer();

        await apiJson(`/api/cloud/files/multipart/${encodeURIComponent(uploadId)}/part?partNumber=${partIndex + 1}`, {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: buf,
        });

        if (typeof onProgress === "function") {
          onProgress({ part: partIndex + 1, totalParts, uploadedBytes: end, totalBytes });
        }
      }

      const completed = await apiJson("/api/cloud/files/multipart/complete", {
        method: "POST",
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

  async function fetchCloudFileAsFile(fileMeta) {
    const res = await fetch(`/api/cloud/files/${encodeURIComponent(fileMeta.id)}/content`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Failed loading ${fileMeta.filename} (${res.status})`);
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
      const quotaBytes = Number((user && user.quotaBytes) || QUOTA_DEFAULT_BYTES);
      const usedBytes = Number((user && user.usedBytes) || 0);
      let wouldExceed = usedBytes + req.sizeBytes > quotaBytes;
      let conflictMode = "replace";
      const existingMap = new Map();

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
            ${user ? renderQuotaMeterHtml(user) : ""}
          </div>
          <div id="craftSaveConflictBox" class="craft-cloud-conflict" hidden>
            <div id="craftSaveConflictMsg"></div>
            <div class="craft-cloud-conflict__opts" role="radiogroup" aria-label="Same filename handling">
              <label class="craft-cloud-conflict__choice">
                <input type="radio" name="craftSaveConflictMode" value="replace" checked>
                <span>Replace existing file</span>
              </label>
              <label class="craft-cloud-conflict__choice">
                <input type="radio" name="craftSaveConflictMode" value="keep_both">
                <span>Keep both (save numbered copy)</span>
              </label>
            </div>
          </div>
          <div id="craftSaveQuotaAlert" class="craft-cloud-alert craft-cloud-alert--error" role="alert" ${wouldExceed ? "" : "hidden"}>
            <i class="bi bi-exclamation-triangle" aria-hidden="true"></i>
            <span>Cloud quota exceeded (${formatBytes(usedBytes)} used of ${formatBytes(quotaBytes)}). Free space in Cloud Drive or save locally to your device.</span>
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
        (result) => resolve(result || { cancelled: true })
      );

      const nameInput = backdrop.querySelector("#craftSaveFilename");
      const conflictBox = backdrop.querySelector("#craftSaveConflictBox");
      const conflictMsg = backdrop.querySelector("#craftSaveConflictMsg");
      const quotaAlert = backdrop.querySelector("#craftSaveQuotaAlert");
      const alertBox = backdrop.querySelector("#craftSaveAlert");
      const progressWrap = backdrop.querySelector("#craftSaveProgressWrap");
      const progressBar = backdrop.querySelector("#craftSaveProgressBar");
      const progressText = backdrop.querySelector("#craftSaveProgressText");
      const localBtn = backdrop.querySelector("#craftSaveLocalBtn");
      const cloudBtn = backdrop.querySelector("#craftSaveCloudBtn");
      const bothBtn = backdrop.querySelector("#craftSaveBothBtn");
      let isBusy = false;

      const refreshConflictAndQuotaState = () => {
        const currentName = (nameInput.value.trim() || req.filename).toLowerCase();
        const existing = existingMap.get(currentName) || null;
        if (existing) {
          conflictMsg.textContent = `A file named "${existing.filename}" (${formatBytes(existing.sizeBytes)}) already exists in ${APP_LABELS[req.appSlug] || req.appSlug}.`;
          conflictBox.hidden = false;
        } else {
          conflictBox.hidden = true;
        }

        const replaceableBytes = existing && conflictMode === "replace" ? Number(existing.sizeBytes || 0) : 0;
        wouldExceed = usedBytes - replaceableBytes + req.sizeBytes > quotaBytes;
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

      nameInput.addEventListener("input", refreshConflictAndQuotaState);
      backdrop.querySelectorAll("input[name='craftSaveConflictMode']").forEach((radio) => {
        radio.addEventListener("change", () => {
          if (radio.checked) {
            conflictMode = radio.value;
            refreshConflictAndQuotaState();
          }
        });
      });

      apiJson(`/api/cloud/files?app=${encodeURIComponent(req.appSlug || "general")}`, { method: "GET" })
        .then((data) => {
          existingMap.clear();
          for (const f of data.files || []) {
            if (f && f.filename) {
              existingMap.set(f.filename.toLowerCase(), f);
            }
          }
          refreshConflictAndQuotaState();
        })
        .catch(() => {
          // Non-fatal: server enforces conflict handling cleanly on submit.
        });

      localBtn.addEventListener("click", () => {
        const finalName = nameInput.value.trim() || req.filename;
        if (typeof req.onLocal === "function") req.onLocal(finalName);
        closeModal({ source: "local", filename: finalName });
      });

      const handleCloudUpload = async (alsoLocal) => {
        const finalName = nameInput.value.trim() || req.filename;
        alertBox.hidden = true;
        progressWrap.hidden = false;
        setBusy(true);
        try {
          const completed = await uploadBlobToCloud({
            appSlug: req.appSlug,
            filename: finalName,
            mimeType: req.mimeType,
            blob: req.blob,
            kind: "document",
            conflictMode,
            onProgress: ({ part, totalParts, uploadedBytes, totalBytes }) => {
              const pct = Math.round((uploadedBytes / Math.max(1, totalBytes)) * 100);
              progressBar.style.width = `${pct}%`;
              progressText.textContent = `Uploading part ${part} of ${totalParts} (${pct}%)...`;
            },
          });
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
          progressWrap.hidden = true;
          alertBox.textContent = err.message || "Failed uploading to cloud storage";
          alertBox.hidden = false;
          setBusy(false);
        }
      };

      cloudBtn.addEventListener("click", () => handleCloudUpload(false));
      bothBtn.addEventListener("click", () => handleCloudUpload(true));
    });
  }

  function openCloudFileChooserModal(req) {
    return new Promise((resolve) => {
      let currentFilter = req.appSlug && req.appSlug !== "general" ? req.appSlug : "all";
      let searchTerm = "";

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
              <button type="button" role="tab" class="craft-cloud-tab" data-filter-tab="${escapeHtml(req.appSlug || "general")}" aria-selected="${currentFilter !== "all"}">${escapeHtml(APP_LABELS[req.appSlug] || "This App")}</button>
              <button type="button" role="tab" class="craft-cloud-tab" data-filter-tab="all" aria-selected="${currentFilter === "all"}">All Cloud Files</button>
            </div>
          </div>
          <div class="craft-cloud-field">
            <label class="craft-cloud-label" for="craftChooserSearch">Filter Cloud Files</label>
            <input id="craftChooserSearch" type="search" class="craft-cloud-input" placeholder="Search by file name...">
          </div>
          <div id="craftChooserAlert" class="craft-cloud-alert craft-cloud-alert--error" role="alert" hidden></div>
          <div id="craftChooserList" class="craft-cloud-list"></div>
        </div>
        <div class="craft-cloud-dialog__foot">
          <button type="button" class="craft-cloud-btn" data-modal-close>Cancel</button>
        </div>
      `,
        true,
        (result) => resolve(result || { source: "cancelled", files: [] })
      );

      backdrop.querySelector("#craftChooserLocalBtn").addEventListener("click", () => {
        if (typeof req.onChooseLocal === "function") {
          req.onChooseLocal();
        }
        closeModal({ source: "local", files: [] });
      });

      const listEl = backdrop.querySelector("#craftChooserList");
      const alertBox = backdrop.querySelector("#craftChooserAlert");
      const searchInput = backdrop.querySelector("#craftChooserSearch");

      async function loadFiles() {
        listEl.innerHTML = `<div class="craft-cloud-state" role="status"><div class="spinner-border spinner-border-sm text-light" aria-hidden="true"></div><span>Loading cloud files...</span></div>`;
        try {
          const qs = new URLSearchParams();
          if (currentFilter && currentFilter !== "all") qs.set("app", currentFilter);
          if (searchTerm) qs.set("search", searchTerm);
          const data = await apiJson(`/api/cloud/files?${qs.toString()}`, { method: "GET" });
          const files = data.files || [];
          if (files.length === 0) {
            listEl.innerHTML = `<div class="craft-cloud-state"><i class="bi bi-cloud" style="font-size: 24px;" aria-hidden="true"></i><span>No saved cloud files found here yet. Save a file in any app or switch to All Cloud Files.</span></div>`;
            return;
          }
          listEl.innerHTML = "";
          for (const f of files) {
            const row = document.createElement("div");
            row.className = "craft-cloud-file-row";
            row.innerHTML = `
              <div class="craft-cloud-file-row__info">
                <div class="craft-cloud-file-row__name">${escapeHtml(f.filename)}</div>
                <div class="craft-cloud-file-row__meta">${escapeHtml(APP_LABELS[f.appSlug] || f.appSlug)} · ${formatBytes(f.sizeBytes)} · ${escapeHtml(formatDate(f.updatedAt))}</div>
              </div>
              <div class="craft-cloud-file-row__actions">
                <button type="button" class="craft-cloud-btn craft-cloud-btn--primary" data-open-cloud-id="${escapeHtml(f.id)}">Open</button>
              </div>
            `;
            const openBtn = row.querySelector("button");
            openBtn.addEventListener("click", async () => {
              alertBox.hidden = true;
              openBtn.disabled = true;
              openBtn.textContent = "Downloading...";
              try {
                const fileObj = await fetchCloudFileAsFile(f);
                closeModal({ source: "cloud", files: [fileObj] });
              } catch (err) {
                alertBox.textContent = (err && err.message) || "Failed downloading file from cloud storage";
                alertBox.hidden = false;
                openBtn.disabled = false;
                openBtn.textContent = "Retry Open";
              }
            });
            listEl.appendChild(row);
          }
        } catch (err) {
          listEl.innerHTML = `<div class="craft-cloud-state"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i><span>${escapeHtml(err.message || "Failed to load cloud files")}</span><button type="button" class="craft-cloud-btn" id="craftChooserRetryBtn">Retry</button></div>`;
          const retry = listEl.querySelector("#craftChooserRetryBtn");
          if (retry) retry.addEventListener("click", loadFiles);
        }
      }

      backdrop.querySelectorAll("[data-filter-tab]").forEach((tab) => {
        tab.addEventListener("click", () => {
          currentFilter = tab.getAttribute("data-filter-tab");
          backdrop.querySelectorAll("[data-filter-tab]").forEach((t) => {
            t.setAttribute("aria-selected", String(t === tab));
          });
          loadFiles();
        });
      });

      searchInput.addEventListener("input", () => {
        searchTerm = searchInput.value.trim();
        loadFiles();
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
          <label class="craft-cloud-btn craft-cloud-btn--primary" style="margin: 0;">
            <i class="bi bi-upload" aria-hidden="true"></i>
            <span>Upload to Cloud</span>
            <input id="craftDriveUploadInput" type="file" hidden>
          </label>
        </div>
        <div id="craftDriveAlert" class="craft-cloud-alert craft-cloud-alert--error" role="alert" hidden></div>
        <div id="craftDriveProgressWrap" hidden>
          <div class="craft-cloud-progress"><div id="craftDriveProgressBar" class="craft-cloud-progress__bar"></div></div>
          <p id="craftDriveProgressText" class="craft-cloud-bar__sub mt-1">Uploading...</p>
        </div>
        <div class="craft-cloud-toolbar">
          <div class="craft-cloud-tabs" role="tablist" aria-label="Cloud storage filter">
            <button type="button" role="tab" class="craft-cloud-tab" data-drive-tab="all" aria-selected="${currentFilter === "all"}">All Apps</button>
            ${
              initialApp && initialApp !== "all" && initialApp !== "general"
                ? `<button type="button" role="tab" class="craft-cloud-tab" data-drive-tab="${escapeHtml(initialApp)}" aria-selected="${currentFilter === initialApp}">${escapeHtml(APP_LABELS[initialApp] || initialApp)}</button>`
                : ""
            }
          </div>
          <input id="craftDriveSearch" type="search" class="craft-cloud-input" style="max-width: 240px;" placeholder="Search files..." aria-label="Search cloud files">
        </div>
        <div id="craftDriveList" class="craft-cloud-list"></div>
      </div>
      <div class="craft-cloud-dialog__foot">
        <button type="button" class="craft-cloud-btn" data-modal-close>Close</button>
      </div>
    `,
      true
    );

    const listEl = backdrop.querySelector("#craftDriveList");
    const quotaHost = backdrop.querySelector("#craftDriveQuotaHost");
    const alertBox = backdrop.querySelector("#craftDriveAlert");
    const uploadInput = backdrop.querySelector("#craftDriveUploadInput");
    const progressWrap = backdrop.querySelector("#craftDriveProgressWrap");
    const progressBar = backdrop.querySelector("#craftDriveProgressBar");
    const progressText = backdrop.querySelector("#craftDriveProgressText");
    const searchInput = backdrop.querySelector("#craftDriveSearch");

    async function loadDrive() {
      listEl.innerHTML = `<div class="craft-cloud-state" role="status"><div class="spinner-border spinner-border-sm text-light" aria-hidden="true"></div><span>Loading cloud files...</span></div>`;
      try {
        const qs = new URLSearchParams();
        if (currentFilter && currentFilter !== "all") qs.set("app", currentFilter);
        if (searchTerm) qs.set("search", searchTerm);
        const data = await apiJson(`/api/cloud/files?${qs.toString()}`, { method: "GET" });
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
          row.querySelector("[data-rename-id]").addEventListener("click", () => {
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
            infoEl.querySelector("[data-rename-cancel]").addEventListener("click", () => loadDrive());
            form.addEventListener("submit", async (e) => {
              e.preventDefault();
              const nextName = input.value.trim();
              if (!nextName || nextName === f.filename) {
                await loadDrive();
                return;
              }
              alertBox.hidden = true;
              try {
                await apiJson(`/api/cloud/files/${encodeURIComponent(f.id)}`, {
                  method: "PATCH",
                  body: JSON.stringify({ filename: nextName }),
                });
                await loadDrive();
              } catch (err) {
                alertBox.textContent = err.message || "Failed renaming file";
                alertBox.hidden = false;
                await loadDrive();
              }
            });
          });
          row.querySelector("[data-delete-id]").addEventListener("click", async () => {
            alertBox.hidden = true;
            try {
              await apiJson(`/api/cloud/files/${encodeURIComponent(f.id)}`, { method: "DELETE" });
              await loadDrive();
            } catch (err) {
              alertBox.textContent = err.message || "Failed deleting file";
              alertBox.hidden = false;
            }
          });
          listEl.appendChild(row);
        }
      } catch (err) {
        listEl.innerHTML = `<div class="craft-cloud-state"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i><span>${escapeHtml(err.message || "Unable to load cloud storage")}</span><button type="button" class="craft-cloud-btn" id="craftDriveRetryBtn">Retry</button></div>`;
        const retry = listEl.querySelector("#craftDriveRetryBtn");
        if (retry) retry.addEventListener("click", loadDrive);
      }
    }

    uploadInput.addEventListener("change", async () => {
      const file = uploadInput.files && uploadInput.files[0];
      uploadInput.value = "";
      if (!file) return;
      alertBox.hidden = true;
      progressWrap.hidden = false;
      try {
        await uploadBlobToCloud({
          appSlug: getCurrentAppSlug(),
          filename: file.name,
          mimeType: file.type,
          blob: file,
          kind: "asset",
          onProgress: ({ part, totalParts, uploadedBytes, totalBytes }) => {
            const pct = Math.round((uploadedBytes / Math.max(1, totalBytes)) * 100);
            progressBar.style.width = `${pct}%`;
            progressText.textContent = `Uploading part ${part} of ${totalParts} (${pct}%)...`;
          },
        });
        progressWrap.hidden = true;
        await loadDrive();
      } catch (err) {
        progressWrap.hidden = true;
        alertBox.textContent = err.message || "Upload failed";
        alertBox.hidden = false;
      }
    });

    backdrop.querySelectorAll("[data-drive-tab]").forEach((tab) => {
      tab.addEventListener("click", () => {
        currentFilter = tab.getAttribute("data-drive-tab");
        backdrop.querySelectorAll("[data-drive-tab]").forEach((t) => {
          t.setAttribute("aria-selected", String(t === tab));
        });
        loadDrive();
      });
    });

    searchInput.addEventListener("input", () => {
      searchTerm = searchInput.value.trim();
      loadDrive();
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
      return await openSaveChooserModal(req);
    }
    if (req.action === "open") {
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

  window.__CRAFT_CLOUD_READY__ = refreshSession();
})();
