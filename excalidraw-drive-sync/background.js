"use strict";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3/files";
const EXCALIDRAW_MIME = "application/vnd.excalidraw+json";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const FOLDER_NAME = "Excalidraw Sync";

const manifest = chrome.runtime.getManifest();
const oauthConfigured =
  !!manifest.oauth2 &&
  !!manifest.oauth2.client_id &&
  !manifest.oauth2.client_id.startsWith("YOUR_");

function getAuthToken(interactive) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (token) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message || "Unknown error"));
        return;
      }
      resolve(token);
    });
  });
}

async function revokeToken() {
  try {
    const token = await getAuthToken(false);
    await new Promise((resolve) => {
      chrome.identity.removeCachedAuthToken({ token }, () => resolve());
    });
    await fetch(`https://oauth2.googleapis.com/revoke?token=${token}`, {
      method: "POST",
    }).catch(() => {});
  } catch (err) {
    /* not signed in, nothing to revoke */
  }
}

async function drive(url, options, token, retried = false) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });

  if (res.status === 401 && !retried) {
    await new Promise((resolve) => {
      chrome.identity.removeCachedAuthToken({ token }, () => resolve());
    });
    const fresh = await getAuthToken(false);
    return drive(url, options, fresh, true);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const err = new Error(
      `Google Drive request failed (${res.status})${text ? ": " + text.slice(0, 300) : ""}`,
    );
    err.status = res.status;
    throw err;
  }
  return res;
}

async function withToken(interactive, fn) {
  const token = await getAuthToken(interactive);
  return fn(token);
}

async function ensureFolder(token) {
  const q = encodeURIComponent(
    `name='${FOLDER_NAME}' and mimeType='${FOLDER_MIME}' and trashed=false and 'root' in parents`,
  );
  const res = await drive(
    `${DRIVE_API}/files?q=${q}&fields=files(id,name)&pageSize=10`,
    {},
    token,
  );
  const data = await res.json();
  if (data.files && data.files.length) {
    return data.files[0].id;
  }
  const create = await drive(
    `${DRIVE_API}/files`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME }),
    },
    token,
  );
  const created = await create.json();
  return created.id;
}

async function listDriveFiles() {
  return withToken(true, async (token) => {
    const folderId = await ensureFolder(token);
    const q = encodeURIComponent(
      `'${folderId}' in parents and trashed=false and mimeType='${EXCALIDRAW_MIME}'`,
    );
    const res = await drive(
      `${DRIVE_API}/files?q=${q}&fields=files(id,name,modifiedTime,size)&orderBy=modifiedTime%20desc&pageSize=100`,
      {},
      token,
    );
    const data = await res.json();
    return (data.files || []).map((file) => ({
      id: file.id,
      name: file.name.replace(/\.excalidraw$/i, ""),
      modifiedTime: file.modifiedTime,
      size: file.size,
    }));
  });
}

async function readDriveFile(fileId) {
  return withToken(true, async (token) => {
    const res = await drive(
      `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`,
      {},
      token,
    );
    return res.text();
  });
}

async function uploadScene({ fileId, name, content }) {
  return withToken(true, async (token) => {
    const folderId = await ensureFolder(token);
    const metadata = {
      name: `${name || "Untitled"}.excalidraw`,
      mimeType: EXCALIDRAW_MIME,
    };
    const isUpdate = !!fileId;
    if (!isUpdate) {
      metadata.parents = [folderId];
    }

    const init = fileId
      ? await drive(
          `${UPLOAD_API}/${encodeURIComponent(fileId)}?uploadType=resumable`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json; charset=UTF-8" },
            body: JSON.stringify(metadata),
          },
          token,
        )
      : await drive(
          `${UPLOAD_API}?uploadType=resumable`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json; charset=UTF-8" },
            body: JSON.stringify(metadata),
          },
          token,
        );

    const location = init.headers.get("Location");
    if (!location) {
      throw new Error("Drive upload did not return an upload URL");
    }

    const put = await fetch(location, {
      method: "PUT",
      headers: { "Content-Type": EXCALIDRAW_MIME },
      body: content,
    });
    if (!put.ok) {
      const text = await put.text().catch(() => "");
      throw new Error(`Drive upload failed (${put.status}): ${text.slice(0, 300)}`);
    }
    const result = await put.json();
    return {
      fileId: result.id,
      name: (result.name || metadata.name).replace(/\.excalidraw$/i, ""),
      modifiedTime: result.modifiedTime,
    };
  });
}

async function deleteDriveFile(fileId) {
  return withToken(true, async (token) => {
    await drive(
      `${DRIVE_API}/files/${encodeURIComponent(fileId)}`,
      { method: "DELETE" },
      token,
    );
    return { deleted: true };
  });
}

async function getAuthStatus() {
  let signedIn = false;
  let email = null;
  try {
    await getAuthToken(false);
    signedIn = true;
  } catch (err) {
    /* not signed in */
  }
  if (signedIn) {
    try {
      const info = await chrome.identity.getProfileUserInfo();
      email = info.email || null;
    } catch (err) {
      /* email unavailable */
    }
  }
  return { signedIn, email, oauthConfigured };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handle = async () => {
    switch (msg && msg.type) {
      case "GET_AUTH_STATUS":
        return getAuthStatus();
      case "SIGN_IN":
        await getAuthToken(true);
        return getAuthStatus();
      case "SIGN_OUT":
        await revokeToken();
        return { signedIn: false, email: null, oauthConfigured };
      case "LIST_FILES":
        return { files: await listDriveFiles() };
      case "READ_FILE":
        return { content: await readDriveFile(msg.fileId) };
      case "SAVE_SCENE":
        return uploadScene(msg);
      case "CREATE_BLANK":
        return uploadScene({
          fileId: null,
          name: msg.name,
          content: JSON.stringify(
            {
              type: "excalidraw",
              version: 2,
              source: "https://excalidraw.com",
              elements: [],
              appState: { name: msg.name || "Untitled" },
              files: {},
            },
            null,
            2,
          ),
        });
      case "DELETE_FILE":
        return deleteDriveFile(msg.fileId);
      default:
        throw new Error(`Unknown message type: ${msg && msg.type}`);
    }
  };

  handle().then(sendResponse, (err) => {
    sendResponse({ error: err.message || String(err) });
  });
  return true;
});
