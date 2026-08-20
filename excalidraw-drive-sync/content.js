"use strict";

(() => {
  const EXCALIDRAW_KEY = "excalidraw";
  const APP_STATE_KEY = "excalidraw-state";
  const VERSION_STATE_KEY = "version-dataState";
  const VERSION_FILES_KEY = "version-files";
  const FILES_DB = "files-db";
  const FILES_STORE = "files-store";
  const RELOAD_FLAG = "excalidraw-sync-reload";

  const AUTOSAVE_INTERVAL = 60 * 1000;
  const POLL_INTERVAL = 2000;

  const state = {
    signedIn: false,
    currentFile: null,
    cachedScene: null,
    dirty: false,
    saving: false,
    autosaveEnabled: true,
    lastVersionState: null,
    lastSyncAt: null,
    overlayOpen: false,
    ready: false,
  };

  function storageGet(keys) {
    return new Promise((resolve) => {
      chrome.storage.local.get(keys, (data) => {
        resolve(data || {});
      });
    });
  }

  function storageSet(values) {
    return new Promise((resolve) => {
      chrome.storage.local.set(values, () => resolve());
    });
  }

  function sendMessage(message) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ error: chrome.runtime.lastError.message });
          return;
        }
        resolve(response);
      });
    });
  }

  function getElementsString() {
    try {
      return localStorage.getItem(EXCALIDRAW_KEY);
    } catch (err) {
      return null;
    }
  }

  function getAppStateString() {
    try {
      return localStorage.getItem(APP_STATE_KEY);
    } catch (err) {
      return null;
    }
  }

  function getVersionState() {
    try {
      return localStorage.getItem(VERSION_STATE_KEY);
    } catch (err) {
      return null;
    }
  }

  function setVersionState(value) {
    try {
      localStorage.setItem(VERSION_STATE_KEY, JSON.stringify(value));
    } catch (err) {
      /* ignore */
    }
  }

  function setVersionFiles(value) {
    try {
      localStorage.setItem(VERSION_FILES_KEY, JSON.stringify(value));
    } catch (err) {
      /* ignore */
    }
  }

  function currentSceneHash() {
    return EDSLib.sceneHash(getElementsString(), getAppStateString());
  }

  function cachedSceneHash() {
    if (!state.cachedScene) {
      return null;
    }
    return EDSLib.sceneHash(
      state.cachedScene.elementsStr,
      state.cachedScene.appStateStr,
    );
  }

  function openFilesDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(FILES_DB);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(FILES_STORE)) {
          db.createObjectStore(FILES_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("Could not open files-db"));
    });
  }

  function idbTransaction(mode, run) {
    return openFilesDB().then(
      (db) =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(FILES_STORE, mode);
          const store = tx.objectStore(FILES_STORE);
          tx.oncomplete = () => resolve(runResult);
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
          let runResult = run(store);
        }),
    );
  }

  async function readFilesFromIDB(fileIds) {
    const unique = [...new Set(fileIds.filter(Boolean))];
    if (!unique.length) {
      return {};
    }
    const out = {};
    await idbTransaction("readonly", (store) => {
      for (const id of unique) {
        const req = store.get(id);
        req.onsuccess = () => {
          if (req.result) {
            out[id] = req.result;
          }
        };
      }
    });
    return out;
  }

  async function writeFilesToIDB(files) {
    const entries = Object.entries(files || {}).filter(
      ([id, file]) => id && file && file.dataURL,
    );
    if (!entries.length) {
      return;
    }
    await idbTransaction("readwrite", (store) => {
      for (const [id, file] of entries) {
        store.put(
          { ...file, id, lastRetrieved: Date.now() },
          id,
        );
      }
    });
  }

  async function buildSceneContent() {
    let elements = [];
    let appState = {};
    const elementsStr = getElementsString();
    const appStateStr = getAppStateString();
    try {
      elements = elementsStr ? JSON.parse(elementsStr) : [];
    } catch (err) {
      elements = [];
    }
    try {
      appState = appStateStr ? JSON.parse(appStateStr) : {};
    } catch (err) {
      appState = {};
    }
    const fileIds = elements
      .filter((el) => el && el.fileId && !el.isDeleted)
      .map((el) => el.fileId);
    const files = await readFilesFromIDB(fileIds);
    return EDSLib.composeSceneFile({ elements, appState, files });
  }

  async function applySceneContent(content) {
    const parsed = EDSLib.parseSceneFile(content);
    localStorage.setItem(EXCALIDRAW_KEY, JSON.stringify(parsed.elements));
    localStorage.setItem(APP_STATE_KEY, JSON.stringify(parsed.appState));
    await writeFilesToIDB(parsed.files);
    const now = Date.now();
    setVersionState(now);
    setVersionFiles(now);
    return parsed;
  }

  function applyCachedSceneToLocalStorage() {
    if (!state.currentFile || !state.cachedScene) {
      return;
    }
    try {
      localStorage.setItem(EXCALIDRAW_KEY, state.cachedScene.elementsStr);
      localStorage.setItem(APP_STATE_KEY, state.cachedScene.appStateStr);
      setVersionState(state.cachedScene.savedAt || Date.now());
      if (state.cachedScene.files) {
        writeFilesToIDB(state.cachedScene.files).catch(() => {});
      }
    } catch (err) {
      console.warn("[Excalidraw Drive Sync] could not apply cached scene", err);
    }
  }

  function reloadOnce(reason) {
    try {
      sessionStorage.setItem(
        RELOAD_FLAG,
        JSON.stringify({ at: Date.now(), reason }),
      );
    } catch (err) {
      /* ignore */
    }
    window.location.reload();
  }

  async function persistConfig() {
    await storageSet({
      currentFile: state.currentFile,
      cachedScene: state.cachedScene,
      autosave: state.autosaveEnabled,
    });
  }

  async function saveToDrive(manual) {
    if (!state.signedIn || !state.currentFile) {
      return;
    }
    if (state.saving) {
      return;
    }
    state.saving = true;
    updateWidget();
    try {
      const content = await buildSceneContent();
      const result = await sendMessage({
        type: "SAVE_SCENE",
        fileId: state.currentFile.fileId,
        name: state.currentFile.name,
        content,
      });
      if (result && result.error) {
        throw new Error(result.error);
      }
      state.cachedScene = {
        content,
        elementsStr: getElementsString(),
        appStateStr: getAppStateString(),
        files: EDSLib.parseSceneFile(content).files,
        savedAt: Date.now(),
      };
      state.dirty = false;
      state.lastSyncAt = Date.now();
      if (result.fileId) {
        state.currentFile.fileId = result.fileId;
      }
      if (result.name) {
        state.currentFile.name = result.name;
      }
      await persistConfig();
      showToast(manual ? "Saved to Google Drive" : "Autosaved to Google Drive");
    } catch (err) {
      console.error("[Excalidraw Drive Sync] save failed:", err);
      showToast("Save failed: " + err.message, true);
    } finally {
      state.saving = false;
      updateWidget();
    }
  }

  async function refreshFromDrive() {
    if (!state.signedIn || !state.currentFile) {
      return;
    }
    if (state.cachedScene) {
      const localHash = currentSceneHash();
      const cacheHash = cachedSceneHash();
      if (localHash !== cacheHash) {
        return;
      }
    }
    const result = await sendMessage({
      type: "READ_FILE",
      fileId: state.currentFile.fileId,
    });
    if (result && result.error) {
      throw new Error(result.error);
    }
    if (state.cachedScene && result.content === state.cachedScene.content) {
      return;
    }
    const parsed = await applySceneContent(result.content);
    state.cachedScene = {
      content: result.content,
      elementsStr: JSON.stringify(parsed.elements),
      appStateStr: JSON.stringify(parsed.appState),
      files: parsed.files,
      savedAt: Date.now(),
    };
    state.dirty = false;
    state.lastSyncAt = Date.now();
    await persistConfig();
    reloadOnce("apply latest version from Drive");
  }

  async function loadFileFromDrive(file) {
    const result = await sendMessage({
      type: "READ_FILE",
      fileId: file.id,
    });
    if (result && result.error) {
      throw new Error(result.error);
    }
    const parsed = await applySceneContent(result.content);
    state.currentFile = { fileId: file.id, name: file.name };
    state.cachedScene = {
      content: result.content,
      elementsStr: JSON.stringify(parsed.elements),
      appStateStr: JSON.stringify(parsed.appState),
      files: parsed.files,
      savedAt: Date.now(),
    };
    state.dirty = false;
    state.lastSyncAt = Date.now();
    await persistConfig();
    showToast(`Opened ${file.name}`);
    closeOverlay();
    reloadOnce(`open file ${file.name}`);
  }

  async function createBlankFile(name) {
    const result = await sendMessage({
      type: "CREATE_BLANK",
      name: name || "Untitled",
    });
    if (result && result.error) {
      throw new Error(result.error);
    }
    await loadFileFromDrive(result);
  }

  async function detachFile() {
    state.currentFile = null;
    state.cachedScene = null;
    state.dirty = false;
    await persistConfig();
    showToast("Sync detached. This tab keeps its current scene.");
    updateWidget();
  }

  function ensureCachedSceneApplied() {
    if (!state.currentFile || !state.cachedScene) {
      return;
    }
    const elems = getElementsString();
    const appSt = getAppStateString();
    if (elems === state.cachedScene.elementsStr && appSt === state.cachedScene.appStateStr) {
      return;
    }
    const vs = getVersionState();
    const savedAt = state.cachedScene.savedAt;
    if (vs === null || Number(vs) <= savedAt) {
      applyCachedSceneToLocalStorage();
      reloadOnce("apply cached scene after app ready");
    }
  }

  function startPolling() {
    setInterval(() => {
      const vs = getVersionState();
      if (vs !== null && vs !== state.lastVersionState) {
        state.lastVersionState = vs;
        state.dirty = true;
        updateWidget();
      }
    }, POLL_INTERVAL);
  }

  function startAutosave() {
    setInterval(async () => {
      if (!state.autosaveEnabled || !state.dirty) {
        return;
      }
      await saveToDrive(false);
    }, AUTOSAVE_INTERVAL);
  }

  function waitForApp() {
    return new Promise((resolve) => {
      const check = () => {
        if (
          document.querySelector(".layer-ui__wrapper") ||
          document.querySelector(".App-menu") ||
          document.querySelector("canvas")
        ) {
          resolve();
          return;
        }
        setTimeout(check, 300);
      };
      setTimeout(() => resolve(), 15000);
      check();
    });
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) {
      return;
    }
    if (msg.type === "EDS_RELOAD") {
      window.location.reload();
    } else if (msg.type === "EDS_SAVE_NOW") {
      saveToDrive(true).then(() => sendResponse({ ok: true }));
      return true;
    } else if (msg.type === "EDS_DETACH") {
      detachFile().then(() => sendResponse({ ok: true }));
      return true;
    }
    return undefined;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !state.ready) {
      return;
    }
    if (changes.autosave) {
      state.autosaveEnabled = !!changes.autosave.newValue;
    }
    if (changes.currentFile) {
      const next = changes.currentFile.newValue;
      const prev = changes.currentFile.oldValue;
      const same =
        (next && prev && next.fileId === prev.fileId) ||
        (!next && !prev);
      if (same) {
        return;
      }
      if (next) {
        if (state.cachedScene) {
          const localHash = currentSceneHash();
          const cacheHash = cachedSceneHash();
          if (localHash !== cacheHash) {
            return;
          }
        }
      }
      reloadOnce("file changed in another window");
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && state.dirty) {
      saveToDrive(false);
    }
  });

  window.addEventListener("beforeunload", () => {
    if (state.dirty) {
      saveToDrive(false);
    }
  });

  document.addEventListener("DOMContentLoaded", () => {
    initPage();
  });

  let authReady = Promise.resolve();

  async function initPage() {
    await waitForApp();
    await authReady;
    ensureCachedSceneApplied();
    state.lastVersionState = getVersionState();
    try {
      await refreshFromDrive();
    } catch (err) {
      console.warn("[Excalidraw Drive Sync] refresh failed:", err);
      showToast("Could not fetch the latest version: " + err.message, true);
    }
    state.ready = true;
    startPolling();
    startAutosave();
    renderWidget();
    showResumeBanner();
  }

  chrome.storage.local.get(["currentFile", "cachedScene", "autosave"], (config) => {
    state.currentFile = (config && config.currentFile) || null;
    state.cachedScene = (config && config.cachedScene) || null;
    if (config && typeof config.autosave === "boolean") {
      state.autosaveEnabled = config.autosave;
    }
    applyCachedSceneToLocalStorage();
    authReady = sendMessage({ type: "GET_AUTH_STATUS" }).then((status) => {
      state.signedIn = !!(status && status.signedIn);
    });
  });

  function getStatusLabel() {
    if (!state.signedIn) {
      return { label: "Not signed in", kind: "idle" };
    }
    if (!state.currentFile) {
      return { label: "No file selected", kind: "idle" };
    }
    if (state.saving) {
      return { label: "Saving…", kind: "saving" };
    }
    if (state.dirty) {
      return { label: "Unsaved changes", kind: "dirty" };
    }
    const file = state.currentFile.name;
    if (state.lastSyncAt) {
      const time = new Date(state.lastSyncAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });
      return { label: `${file} · synced ${time}`, kind: "synced" };
    }
    return { label: file, kind: "synced" };
  }

  function updateWidget() {
    const widget = document.getElementById("excalidraw-drive-sync-widget");
    if (!widget) {
      return;
    }
    const status = getStatusLabel();
    const dot = widget.querySelector(".eds-status-dot");
    const text = widget.querySelector(".eds-pill-text");
    const saveBtn = widget.querySelector(".eds-save-now");
    const filesBtn = widget.querySelector(".eds-files-btn");
    const signInBtn = widget.querySelector(".eds-signin-btn");

    dot.className = "eds-status-dot";
    if (status.kind === "synced") {
      dot.classList.add("eds-synced");
    } else if (status.kind === "dirty") {
      dot.classList.add("eds-dirty");
    } else if (status.kind === "saving") {
      dot.classList.add("eds-saving");
    } else if (status.kind === "error") {
      dot.classList.add("eds-error");
    }
    text.textContent = status.label;
    text.title = status.label;

    if (signInBtn) {
      signInBtn.hidden = state.signedIn;
    }
    if (saveBtn) {
      saveBtn.hidden = !state.signedIn || !state.currentFile;
    }
    if (filesBtn) {
      filesBtn.hidden = !state.signedIn;
      filesBtn.textContent = state.currentFile ? "Files" : "Choose file";
    }
  }

  function renderWidget() {
    const existing = document.getElementById("excalidraw-drive-sync-widget");
    if (existing) {
      existing.remove();
    }
    const widget = document.createElement("div");
    widget.id = "excalidraw-drive-sync-widget";
    widget.innerHTML = `
      <div class="eds-pill" title="Excalidraw Drive Sync">
        <span class="eds-status-dot"></span>
        <span class="eds-pill-text"></span>
        <button class="eds-btn eds-btn-sm eds-signin-btn">Sign in</button>
        <button class="eds-btn eds-btn-sm eds-save-now">Save</button>
        <button class="eds-btn eds-btn-sm eds-files-btn">Choose file</button>
      </div>
    `;
    document.body.appendChild(widget);

    widget.querySelector(".eds-signin-btn").addEventListener("click", async () => {
      const status = await sendMessage({ type: "SIGN_IN" });
      if (status && status.error) {
        showToast("Sign-in failed: " + status.error, true);
        return;
      }
      state.signedIn = true;
      updateWidget();
      openOverlay();
    });

    widget.querySelector(".eds-save-now").addEventListener("click", () => {
      saveToDrive(true);
    });

    widget.querySelector(".eds-files-btn").addEventListener("click", () => {
      openOverlay();
    });

    updateWidget();
  }

  function showResumeBanner() {
    const text = state.currentFile
      ? `Excalidraw Drive Sync is opening "${state.currentFile.name}"`
      : "Excalidraw Drive Sync: no file selected. Use the widget to choose a file.";
    const banner = document.createElement("div");
    banner.id = "eds-banner";
    banner.textContent = text;
    document.body.appendChild(banner);
    setTimeout(() => {
      banner.classList.add("eds-hidden");
    }, 5000);
    setTimeout(() => {
      banner.remove();
    }, 5600);
  }

  let toastTimer = null;
  function showToast(message, isError) {
    let toast = document.getElementById("eds-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "eds-toast";
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.toggle("eds-error", !!isError);
    toast.classList.add("eds-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove("eds-show");
    }, 3200);
  }

  function formatDate(iso) {
    if (!iso) {
      return "";
    }
    try {
      const d = new Date(iso);
      return d.toLocaleDateString([], { month: "short", day: "numeric" }) +
        " " +
        d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    } catch (err) {
      return "";
    }
  }

  async function renderFileList(overlay, query) {
    const list = overlay.querySelector(".eds-file-list");
    const empty = overlay.querySelector(".eds-empty");
    list.innerHTML = "";
    list.hidden = true;
    let files = [];
    try {
      const result = await sendMessage({ type: "LIST_FILES" });
      if (result && result.error) {
        throw new Error(result.error);
      }
      files = (result && result.files) || [];
    } catch (err) {
      empty.textContent = "Could not load files: " + err.message;
      empty.hidden = false;
      return;
    }
    if (query) {
      const q = query.toLowerCase();
      files = files.filter((file) => file.name.toLowerCase().includes(q));
    }
    if (!files.length) {
      empty.textContent = query
        ? "No files match your search."
        : "No files yet. Create one below.";
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    list.hidden = false;
    files.forEach((file) => {
      const item = document.createElement("li");
      item.className = "eds-file-item";
      if (state.currentFile && state.currentFile.fileId === file.id) {
        item.classList.add("eds-current");
      }
      item.innerHTML = `
        <span class="eds-file-name">${escapeHtml(file.name)}</span>
        <span class="eds-file-meta">${escapeHtml(formatDate(file.modifiedTime))}</span>
      `;
      item.addEventListener("click", async () => {
        try {
          await loadFileFromDrive(file);
        } catch (err) {
          showToast("Open failed: " + err.message, true);
        }
      });
      list.appendChild(item);
    });
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function openOverlay() {
    if (state.overlayOpen) {
      return;
    }
    state.overlayOpen = true;
    const overlay = document.createElement("div");
    overlay.id = "eds-overlay";
    overlay.className = "eds-overlay";
    overlay.innerHTML = `
      <div class="eds-modal">
        <header class="eds-modal-header">
          <strong>Google Drive · Excalidraw</strong>
          <button class="eds-btn eds-btn-sm eds-overlay-close">Close</button>
        </header>
        <input class="eds-search" type="search" placeholder="Search files…" />
        <div class="eds-new-row">
          <input class="eds-new-name" type="text" placeholder="New file name" value="Untitled" />
          <button class="eds-btn eds-new-create">Create</button>
        </div>
        <ul class="eds-file-list"></ul>
        <p class="eds-empty" hidden></p>
        <footer class="eds-modal-footer">Autosaves every minute · Files live in the “Excalidraw Sync” folder on Drive</footer>
      </div>
    `;
    document.body.appendChild(overlay);

    const search = overlay.querySelector(".eds-search");
    const newName = overlay.querySelector(".eds-new-name");
    const createBtn = overlay.querySelector(".eds-new-create");

    overlay.querySelector(".eds-overlay-close").addEventListener("click", () => {
      closeOverlay();
    });
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) {
        closeOverlay();
      }
    });

    let searchTimer = null;
    search.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        renderFileList(overlay, search.value);
      }, 250);
    });

    createBtn.addEventListener("click", async () => {
      const name = (newName.value || "").trim();
      if (!name) {
        showToast("Enter a file name first.", true);
        return;
      }
      createBtn.disabled = true;
      try {
        await createBlankFile(name);
      } catch (err) {
        showToast("Create failed: " + err.message, true);
        createBtn.disabled = false;
      }
    });

    renderFileList(overlay, "");
  }

  function closeOverlay() {
    const overlay = document.getElementById("eds-overlay");
    if (overlay) {
      overlay.remove();
    }
    state.overlayOpen = false;
  }
})();
