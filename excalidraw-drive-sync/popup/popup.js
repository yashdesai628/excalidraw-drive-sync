"use strict";

const EXCALIDRAW_URL = "https://excalidraw.com/*";

const els = {
  authStatus: document.getElementById("auth-status"),
  authSection: document.getElementById("auth-section"),
  authMessage: document.getElementById("auth-message"),
  signInBtn: document.getElementById("signin-btn"),
  signOutBtn: document.getElementById("signout-btn"),
  setupWarning: document.getElementById("setup-warning"),
  filesSection: document.getElementById("files-section"),
  currentFile: document.getElementById("current-file"),
  saveNowBtn: document.getElementById("save-now-btn"),
  detachBtn: document.getElementById("detach-btn"),
  autosaveToggle: document.getElementById("autosave-toggle"),
  fileSearch: document.getElementById("file-search"),
  fileList: document.getElementById("file-list"),
  fileEmpty: document.getElementById("file-empty"),
  newFileName: document.getElementById("new-file-name"),
  newFileBtn: document.getElementById("new-file-btn"),
};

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

function storageGet(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, (data) => resolve(data || {}));
  });
}

function storageSet(values) {
  return new Promise((resolve) => {
    chrome.storage.local.set(values, () => resolve());
  });
}

async function getExcalidrawTabs() {
  return chrome.tabs.query({ url: EXCALIDRAW_URL });
}

async function notifyTabs(message) {
  const tabs = await getExcalidrawTabs();
  for (const tab of tabs) {
    chrome.tabs.sendMessage(tab.id, message).catch(() => {});
  }
}

function formatDate(iso) {
  if (!iso) {
    return "";
  }
  try {
    const d = new Date(iso);
    return (
      d.toLocaleDateString([], { month: "short", day: "numeric" }) +
      " " +
      d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    );
  } catch (err) {
    return "";
  }
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function refreshAuth() {
  const status = await sendMessage({ type: "GET_AUTH_STATUS" });
  if (status && status.error && !status.signedIn) {
    els.authMessage.textContent = status.error;
    els.setupWarning.hidden = false;
  } else {
    els.setupWarning.hidden = !(status && !status.oauthConfigured);
  }
  const signedIn = !!(status && status.signedIn);
  els.authStatus.textContent = signedIn ? "Signed in" : "Not signed in";
  els.authStatus.classList.toggle("eds-ok", signedIn);
  els.authSection.hidden = false;
  els.signInBtn.hidden = signedIn;
  els.signOutBtn.hidden = !signedIn;
  els.filesSection.hidden = !signedIn;
  if (signedIn && status.email) {
    els.authMessage.textContent = `Signed in as ${status.email}`;
  } else if (signedIn) {
    els.authMessage.textContent = "";
  } else {
    els.authMessage.textContent =
      "Sign in to sync your Excalidraw scenes with Google Drive.";
  }
  return status;
}

async function refreshCurrentFile() {
  const config = await storageGet(["currentFile", "autosave"]);
  const name = config.currentFile ? config.currentFile.name : "None";
  els.currentFile.textContent = name;
  els.currentFile.title = name;
  if (typeof config.autosave === "boolean") {
    els.autosaveToggle.checked = config.autosave;
  }
}

async function renderFileList(query) {
  els.fileList.innerHTML = "";
  els.fileList.hidden = true;
  let files = [];
  try {
    const result = await sendMessage({ type: "LIST_FILES" });
    if (result && result.error) {
      throw new Error(result.error);
    }
    files = (result && result.files) || [];
  } catch (err) {
    els.fileEmpty.textContent = "Could not load files: " + err.message;
    els.fileEmpty.hidden = false;
    return;
  }
  if (query) {
    const q = query.toLowerCase();
    files = files.filter((file) => file.name.toLowerCase().includes(q));
  }
  if (!files.length) {
    els.fileEmpty.textContent = query
      ? "No files match your search."
      : "No files yet. Create one below.";
    els.fileEmpty.hidden = false;
    return;
  }
  els.fileEmpty.hidden = true;
  els.fileList.hidden = false;

  const config = await storageGet(["currentFile"]);
  const currentId = config.currentFile ? config.currentFile.fileId : null;

  files.forEach((file) => {
    const item = document.createElement("li");
    item.className = "eds-file-item";
    if (file.id === currentId) {
      item.classList.add("eds-current");
    }
    item.innerHTML = `
      <span class="eds-file-name">${escapeHtml(file.name)}</span>
      <span class="eds-file-meta">${escapeHtml(formatDate(file.modifiedTime))}</span>
    `;
    item.addEventListener("click", () => openFile(file));
    els.fileList.appendChild(item);
  });
}

async function openFile(file) {
  await storageSet({ currentFile: { fileId: file.id, name: file.name } });
  await notifyTabs({ type: "EDS_RELOAD" });
  const tabs = await getExcalidrawTabs();
  if (!tabs.length) {
    await chrome.tabs.create({ url: "https://excalidraw.com/" });
  }
  window.close();
}

async function createFile() {
  const name = (els.newFileName.value || "").trim();
  if (!name) {
    return;
  }
  els.newFileBtn.disabled = true;
  try {
    const result = await sendMessage({ type: "CREATE_BLANK", name });
    if (result && result.error) {
      throw new Error(result.error);
    }
    await storageSet({
      currentFile: { fileId: result.fileId, name: result.name },
    });
    await notifyTabs({ type: "EDS_RELOAD" });
    const tabs = await getExcalidrawTabs();
    if (!tabs.length) {
      await chrome.tabs.create({ url: "https://excalidraw.com/" });
    }
    window.close();
  } catch (err) {
    els.newFileName.placeholder = "Failed: " + err.message;
  } finally {
    els.newFileBtn.disabled = false;
  }
}

els.signInBtn.addEventListener("click", async () => {
  els.signInBtn.disabled = true;
  const status = await sendMessage({ type: "SIGN_IN" });
  els.signInBtn.disabled = false;
  await refreshAuth();
  if (status && status.signedIn) {
    await renderFileList("");
  }
});

els.signOutBtn.addEventListener("click", async () => {
  await sendMessage({ type: "SIGN_OUT" });
  await refreshAuth();
  els.fileList.innerHTML = "";
  els.fileList.hidden = true;
});

els.saveNowBtn.addEventListener("click", async () => {
  await notifyTabs({ type: "EDS_SAVE_NOW" });
});

els.detachBtn.addEventListener("click", async () => {
  await storageSet({ currentFile: null, cachedScene: null });
  await notifyTabs({ type: "EDS_RELOAD" });
  await refreshCurrentFile();
  await renderFileList("");
});

els.autosaveToggle.addEventListener("change", async () => {
  await storageSet({ autosave: els.autosaveToggle.checked });
});

let searchTimer = null;
els.fileSearch.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => renderFileList(els.fileSearch.value), 250);
});

els.newFileBtn.addEventListener("click", createFile);
els.newFileName.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    createFile();
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") {
    return;
  }
  if (changes.currentFile || changes.autosave) {
    refreshCurrentFile();
    renderFileList(els.fileSearch.value);
  }
});

(async () => {
  await refreshAuth();
  await refreshCurrentFile();
  await renderFileList("");
})();
