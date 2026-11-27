/* Universal Creative Cloud Storage & Local File Runtime Bridge for Craft WASM Apps */
(function initCraftCloudBridge() {
  if (globalThis.__CRAFT_CLOUD_BRIDGE_ACTIVE__) return;
  globalThis.__CRAFT_CLOUD_BRIDGE_ACTIVE__ = true;

  const STATE_STORAGE_KEY = '__craft_cloud_state_v1';

  function detectAppSlug() {
    try {
      const m = String(location.pathname || '').match(/\/apps\/([a-z0-9-]+)\//i);
      if (m && m[1]) return m[1].toLowerCase();
    } catch {}
    return 'general';
  }

  function readParentCloudState() {
    try {
      if (window.parent && window.parent !== window && window.parent.__CRAFT_CLOUD_STATE__) {
        return window.parent.__CRAFT_CLOUD_STATE__;
      }
    } catch {}
    try {
      if (window.__CRAFT_CLOUD_STATE__) return window.__CRAFT_CLOUD_STATE__;
    } catch {}
    try {
      const raw = localStorage.getItem(STATE_STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return null;
  }

  function getNamespace() {
    try {
      const search = typeof location !== 'undefined' && location.search ? location.search : '';
      if (search) {
        const qsNs = new URLSearchParams(search).get('craftNs');
        if (qsNs) {
          const cleanQs = String(qsNs).replace(/[^a-zA-Z0-9_-]/g, '');
          if (cleanQs) return cleanQs;
        }
      }
    } catch {}
    const st = readParentCloudState();
    if (st && st.authenticated && st.user && st.user.id) {
      const cleanId = String(st.user.id).replace(/[^a-zA-Z0-9_-]/g, '');
      if (cleanId) return 'u_' + cleanId;
    }
    return 'guest';
  }

  function isAuthenticated() {
    const st = readParentCloudState();
    return Boolean(st && st.authenticated && st.user && st.user.id);
  }

  function getHostBridgeHandler() {
    try {
      if (window.parent && window.parent !== window && typeof window.parent.__CRAFT_CLOUD_BRIDGE_HANDLER__ === 'function') {
        return window.parent.__CRAFT_CLOUD_BRIDGE_HANDLER__;
      }
    } catch {}
    try {
      if (typeof window.__CRAFT_CLOUD_BRIDGE_HANDLER__ === 'function') {
        return window.__CRAFT_CLOUD_BRIDGE_HANDLER__;
      }
    } catch {}
    return null;
  }

  const APP_SLUG = detectAppSlug();
  const INITIAL_NAMESPACE = getNamespace();
  const INITIAL_OPFS_DIR = INITIAL_NAMESPACE === 'guest' ? 'craft-ws-guest' : 'craft-ws-' + INITIAL_NAMESPACE;

  // ===== 1. Per-account OPFS isolation (sync patch before WASM init) =====
  if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.getDirectory === 'function') {
    const proto = Object.getPrototypeOf(navigator.storage);
    const origGetDirectory = (proto && proto.getDirectory ? proto.getDirectory : navigator.storage.getDirectory).bind(navigator.storage);
    const isolatedGetDirectory = async function getIsolatedDirectory() {
      const root = await origGetDirectory();
      return await root.getDirectoryHandle(INITIAL_OPFS_DIR, { create: true });
    };
    try {
      navigator.storage.getDirectory = isolatedGetDirectory;
    } catch {}
    if (proto && proto !== Object.prototype) {
      try {
        Object.defineProperty(proto, 'getDirectory', {
          value: function () {
            return isolatedGetDirectory();
          },
          configurable: true,
          writable: true,
        });
      } catch {}
    }
  }

  // ===== 2. Per-account IndexedDB isolation =====
  if (typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB) {
    const idb = globalThis.indexedDB;
    const idbProto = Object.getPrototypeOf(idb);
    const prefix = INITIAL_NAMESPACE + '::';
    const wrapDbName = (name) => {
      const s = String(name);
      return s.startsWith(prefix) ? s : prefix + s;
    };

    const origOpen = idb.open.bind(idb);
    const origDelete = idb.deleteDatabase.bind(idb);
    const origDatabases = typeof idb.databases === 'function' ? idb.databases.bind(idb) : null;

    const patchMethod = (key, fn) => {
      try {
        idb[key] = fn;
      } catch {}
      if (idbProto && idbProto !== Object.prototype) {
        try {
          Object.defineProperty(idbProto, key, { value: fn, configurable: true, writable: true });
        } catch {}
      }
    };

    patchMethod('open', function openIsolated(name, version) {
      const target = wrapDbName(name);
      return arguments.length >= 2 ? origOpen(target, version) : origOpen(target);
    });

    patchMethod('deleteDatabase', function deleteIsolated(name) {
      return origDelete(wrapDbName(name));
    });

    if (origDatabases) {
      patchMethod('databases', async function listIsolatedDatabases() {
        const list = await origDatabases();
        return (list || [])
          .filter((entry) => entry && typeof entry.name === 'string' && entry.name.startsWith(prefix))
          .map((entry) => ({ ...entry, name: entry.name.slice(prefix.length) }));
      });
    }
  }

  // Skip DOM file picker hooks if running inside a non-window Worker context.
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return;
  }

  // Propagate active account namespace into same-origin Web Workers so worker OPFS/IDB stay synced with the main thread.
  if (typeof globalThis.Worker === 'function') {
    const OrigWorker = globalThis.Worker;
    globalThis.Worker = function NamespacedWorker(scriptURL, options) {
      let targetUrl = scriptURL;
      try {
        const parsed = new URL(String(scriptURL), location.href);
        if (
          parsed.origin === location.origin &&
          parsed.protocol !== 'blob:' &&
          parsed.protocol !== 'data:' &&
          !parsed.searchParams.has('craftNs')
        ) {
          parsed.searchParams.set('craftNs', INITIAL_NAMESPACE);
          targetUrl = parsed.href;
        }
      } catch {
        // Keep original URL if parsing fails.
      }
      return arguments.length >= 2 ? new OrigWorker(targetUrl, options) : new OrigWorker(targetUrl);
    };
    globalThis.Worker.prototype = OrigWorker.prototype;
  }

  // ===== 3. Blob tracking & local download helper =====
  const blobRegistry = new Map();
  const origCreateObjectURL = URL.createObjectURL.bind(URL);
  const origRevokeObjectURL = URL.revokeObjectURL.bind(URL);
  const origAnchorClick = HTMLAnchorElement.prototype.click;
  const origInputClick = HTMLInputElement.prototype.click;

  URL.createObjectURL = function trackedCreateObjectURL(obj) {
    const url = origCreateObjectURL(obj);
    if (obj instanceof Blob) {
      blobRegistry.set(url, obj);
    }
    return url;
  };

  URL.revokeObjectURL = function trackedRevokeObjectURL(url) {
    if (blobRegistry.has(url)) {
      // Hold briefly so click interceptors can read the Blob safely.
      setTimeout(() => {
        blobRegistry.delete(url);
        try {
          origRevokeObjectURL(url);
        } catch {}
      }, 15000);
      return;
    }
    return origRevokeObjectURL(url);
  };

  function triggerLocalBlobDownload(blob, filename) {
    const cleanName = String(filename || 'export.bin').trim() || 'export.bin';
    const url = origCreateObjectURL(blob);
    const a = document.createElement('a');
    a.__craftBypass = true;
    a.href = url;
    a.download = cleanName;
    a.style.display = 'none';
    const host = document.body || document.documentElement;
    host.appendChild(a);
    try {
      origAnchorClick.call(a);
    } finally {
      a.remove();
      setTimeout(() => {
        try {
          origRevokeObjectURL(url);
        } catch {}
      }, 5000);
    }
  }

  async function resolveBlobFromUrl(href) {
    if (blobRegistry.has(href)) {
      return blobRegistry.get(href);
    }
    const resp = await fetch(href);
    return await resp.blob();
  }

  // ===== 4. Intercept <a download>.click() for Cloud Save Chooser =====
  HTMLAnchorElement.prototype.click = function bridgedAnchorClick() {
    if (this.__craftBypass) {
      return origAnchorClick.apply(this, arguments);
    }
    const hasDownload = this.hasAttribute('download') || Boolean(this.download);
    const href = String(this.href || '');
    if (!hasDownload || !href.startsWith('blob:')) {
      return origAnchorClick.apply(this, arguments);
    }

    const handler = getHostBridgeHandler();
    if (!isAuthenticated() || !handler) {
      return origAnchorClick.apply(this, arguments);
    }

    const suggestedName = String(this.download || 'export.bin').trim() || 'export.bin';
    resolveBlobFromUrl(href)
      .then((blob) =>
        handler({
          action: 'save',
          appSlug: APP_SLUG,
          filename: suggestedName,
          mimeType: blob.type || 'application/octet-stream',
          sizeBytes: blob.size,
          blob,
          onLocal: (finalName) => triggerLocalBlobDownload(blob, finalName || suggestedName),
        })
      )
      .catch((err) => {
        console.warn('[CraftCloudBridge] save fallback to local download:', err);
        origAnchorClick.call(this);
      });
  };

  // ===== 5. Always provide spec-compliant showSaveFilePicker (fixes headless/non-FS browsers + enables Cloud) =====
  function normalizeChunkToUint8Array(data) {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (typeof data === 'string') return new TextEncoder().encode(data);
    return null;
  }

  function applyDomPrototype(instance, ctorName) {
    try {
      const Ctor = window[ctorName];
      if (typeof Ctor === 'function' && Ctor.prototype) {
        Object.setPrototypeOf(instance, Ctor.prototype);
      }
    } catch {
      // Ignore if environment forbids changing prototype.
    }
    return instance;
  }

  function createVirtualSaveHandle(suggestedName, mimeType) {
    let currentName = String(suggestedName || 'untitled.bin').trim() || 'untitled.bin';
    let lastBlob = new Blob([], { type: mimeType || 'application/octet-stream' });

    const handle = {
      kind: 'file',
      get name() {
        return currentName;
      },
      async isSameEntry(other) {
        return other === this;
      },
      async queryPermission() {
        return 'granted';
      },
      async requestPermission() {
        return 'granted';
      },
      async getFile() {
        return new File([lastBlob], currentName, { type: lastBlob.type || mimeType || 'application/octet-stream' });
      },
      async createWritable() {
        let buffer = new Uint8Array(0);
        let cursor = 0;

        const ensureCapacity = (minSize) => {
          if (minSize <= buffer.length) return;
          const next = new Uint8Array(minSize);
          next.set(buffer);
          buffer = next;
        };

        const writeBytesAt = (bytes, pos) => {
          const end = pos + bytes.length;
          ensureCapacity(end);
          buffer.set(bytes, pos);
          cursor = end;
        };

        const writeImpl = async (chunk) => {
          if (chunk === null || chunk === undefined) return;
          if (chunk instanceof Blob) {
            const bytes = new Uint8Array(await chunk.arrayBuffer());
            writeBytesAt(bytes, cursor);
            return;
          }
          const directBytes = normalizeChunkToUint8Array(chunk);
          if (directBytes) {
            writeBytesAt(directBytes, cursor);
            return;
          }
          if (typeof chunk === 'object') {
            if (chunk.type === 'seek' && Number.isFinite(chunk.position)) {
              cursor = Math.max(0, Number(chunk.position));
              return;
            }
            if (chunk.type === 'truncate' && Number.isFinite(chunk.size)) {
              const targetSize = Math.max(0, Number(chunk.size));
              if (targetSize < buffer.length) {
                buffer = buffer.slice(0, targetSize);
              } else if (targetSize > buffer.length) {
                ensureCapacity(targetSize);
              }
              if (cursor > targetSize) cursor = targetSize;
              return;
            }
            if (chunk.type === 'write') {
              if (Number.isFinite(chunk.position)) {
                cursor = Math.max(0, Number(chunk.position));
              }
              await writeImpl(chunk.data);
            }
          }
        };

        const writable = {
          async write(chunk) {
            await writeImpl(chunk);
          },
          async seek(position) {
            cursor = Math.max(0, Number(position) || 0);
          },
          async truncate(size) {
            await writeImpl({ type: 'truncate', size });
          },
          async abort() {
            buffer = new Uint8Array(0);
          },
          async close() {
            const outBlob = new Blob([buffer], { type: mimeType || 'application/octet-stream' });
            lastBlob = outBlob;
            const handler = getHostBridgeHandler();
            if (isAuthenticated() && handler) {
              const result = await handler({
                action: 'save',
                appSlug: APP_SLUG,
                filename: currentName,
                mimeType: outBlob.type,
                sizeBytes: outBlob.size,
                blob: outBlob,
                onLocal: (finalName) => {
                  if (finalName) currentName = finalName;
                  triggerLocalBlobDownload(outBlob, currentName);
                },
              });
              if (result && result.filename) {
                currentName = result.filename;
              }
            } else {
              triggerLocalBlobDownload(outBlob, currentName);
            }
          },
          getWriter() {
            return {
              write: (chunk) => writable.write(chunk),
              close: () => writable.close(),
              abort: (reason) => writable.abort(reason),
              releaseLock() {},
            };
          },
        };
        return applyDomPrototype(writable, 'FileSystemWritableFileStream');
      },
    };
    return applyDomPrototype(handle, 'FileSystemFileHandle');
  }

  window.showSaveFilePicker = async function bridgedShowSaveFilePicker(options) {
    const suggestedName = (options && options.suggestedName) || 'document.bin';
    let mimeType = 'application/octet-stream';
    if (options && Array.isArray(options.types) && options.types[0] && options.types[0].accept) {
      const mimes = Object.keys(options.types[0].accept);
      if (mimes[0]) mimeType = mimes[0];
    }
    return createVirtualSaveHandle(suggestedName, mimeType);
  };

  // ===== 6. Intercept Open / Import (<input type="file"> & showOpenFilePicker) =====
  const origShowOpenFilePicker =
    typeof window.showOpenFilePicker === 'function' ? window.showOpenFilePicker.bind(window) : null;

  function createVirtualOpenHandle(file) {
    return applyDomPrototype(
      {
        kind: 'file',
        name: file.name,
        async isSameEntry(other) {
          return other === this;
        },
        async queryPermission() {
          return 'granted';
        },
        async requestPermission() {
          return 'granted';
        },
        async getFile() {
          return file;
        },
      },
      'FileSystemFileHandle'
    );
  }

  function adoptLocalFile(fileLike) {
    if (!fileLike || typeof fileLike.name !== 'string' || typeof fileLike.slice !== 'function') {
      return null;
    }
    if (fileLike instanceof File) {
      return fileLike;
    }
    // Re-wrap File objects created in the parent frame so same-realm instanceof checks and DataTransfer accept them.
    return new File([fileLike], fileLike.name, {
      type: fileLike.type || 'application/octet-stream',
      lastModified: fileLike.lastModified || Date.now(),
    });
  }

  HTMLInputElement.prototype.click = function bridgedInputClick() {
    if (this.__craftBypass || this.type !== 'file') {
      return origInputClick.apply(this, arguments);
    }

    const handler = getHostBridgeHandler();
    if (!isAuthenticated() || !handler) {
      return origInputClick.apply(this, arguments);
    }

    const inputEl = this;
    handler({
      action: 'open',
      appSlug: APP_SLUG,
      accept: inputEl.accept || '',
      multiple: Boolean(inputEl.multiple),
      onChooseLocal: () => {
        inputEl.__craftBypass = true;
        try {
          origInputClick.call(inputEl);
        } finally {
          setTimeout(() => {
            inputEl.__craftBypass = false;
          }, 0);
        }
      },
    })
      .then((res) => {
        if (res && res.source === 'local') {
          return;
        }
        if (!res || res.source !== 'cloud' || !Array.isArray(res.files) || res.files.length === 0) {
          inputEl.dispatchEvent(new Event('cancel', { bubbles: false }));
          return;
        }
        const dt = new DataTransfer();
        for (const rawFile of res.files) {
          const adopted = adoptLocalFile(rawFile);
          if (adopted) dt.items.add(adopted);
        }
        if (dt.files.length === 0) {
          inputEl.dispatchEvent(new Event('cancel', { bubbles: false }));
          return;
        }
        try {
          inputEl.files = dt.files;
        } catch {
          Object.defineProperty(inputEl, 'files', { value: dt.files, configurable: true });
        }
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        inputEl.dispatchEvent(new Event('change', { bubbles: true }));
      })
      .catch((err) => {
        console.warn('[CraftCloudBridge] open chooser error:', err);
        try {
          inputEl.dispatchEvent(new Event('cancel', { bubbles: false }));
        } catch {}
      });
  };

  if (origShowOpenFilePicker || isAuthenticated()) {
    window.showOpenFilePicker = async function bridgedShowOpenFilePicker(options) {
      const handler = getHostBridgeHandler();
      if (!isAuthenticated() || !handler) {
        if (!origShowOpenFilePicker) {
          throw new DOMException('File picker unavailable', 'NotSupportedError');
        }
        return await origShowOpenFilePicker(options);
      }

      return await new Promise((resolve, reject) => {
        let localHandlesPromise = null;
        handler({
          action: 'open',
          appSlug: APP_SLUG,
          accept: '',
          multiple: Boolean(options && options.multiple),
          onChooseLocal: () => {
            if (origShowOpenFilePicker) {
              localHandlesPromise = origShowOpenFilePicker(options);
            } else {
              const fallbackInput = document.createElement('input');
              fallbackInput.type = 'file';
              fallbackInput.multiple = Boolean(options && options.multiple);
              fallbackInput.__craftBypass = true;
              localHandlesPromise = new Promise((resFiles, rejFiles) => {
                fallbackInput.addEventListener('change', () => {
                  const files = Array.from(fallbackInput.files || []);
                  if (files.length === 0) rejFiles(new DOMException('Aborted', 'AbortError'));
                  else resFiles(files.map(createVirtualOpenHandle));
                });
                fallbackInput.addEventListener('cancel', () => rejFiles(new DOMException('Aborted', 'AbortError')));
                origInputClick.call(fallbackInput);
              });
            }
          },
        })
          .then(async (res) => {
            if (localHandlesPromise) {
              resolve(await localHandlesPromise);
              return;
            }
            if (res && res.source === 'cloud' && Array.isArray(res.files) && res.files.length > 0) {
              const adopted = res.files.map(adoptLocalFile).filter(Boolean);
              if (adopted.length > 0) {
                resolve(adopted.map(createVirtualOpenHandle));
                return;
              }
            }
            reject(new DOMException('User cancelled open dialog', 'AbortError'));
          })
          .catch(reject);
      });
    };
  }

  // ===== 7. App-specific quick actions & standalone host helper =====
  window.__CRAFT_BRIDGE__ = {
    appSlug: APP_SLUG,
    get namespace() {
      return getNamespace();
    },
    triggerLocalBlobDownload,
    async quickExport(format = 'jpeg') {
      if (APP_SLUG === 'lightcraft' && window.lightcraft && typeof window.lightcraft.command === 'function') {
        return await window.lightcraft.command(
          'app.export',
          JSON.stringify({ dir: 'downloads', format })
        );
      }
      if (APP_SLUG === 'filmcraft' && window.filmcraft && typeof window.filmcraft.execute === 'function') {
        return await window.filmcraft.execute('file.exportMedia', { format });
      }
      throw new Error('Quick export not supported for ' + APP_SLUG);
    },
  };
})();
