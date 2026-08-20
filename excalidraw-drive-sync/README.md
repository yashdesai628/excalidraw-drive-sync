# Excalidraw Drive Sync

A Chrome extension that adds **Google Drive sync** to [Excalidraw](https://excalidraw.com).

It lets you sign in with your Google account, save `.excalidraw` files directly to Google Drive, **autosave every minute**, and automatically **resume the file** you were working on whenever you open excalidraw.com.

## Features

- **Google sign-in** — Sign in with your Google account from the extension (via `chrome.identity`).
- **Save to Google Drive** — `.excalidraw` files are stored in a dedicated **“Excalidraw Sync”** folder in your Drive root.
- **Open / pick a file** — Browse all your synced files from the on-page widget or the popup, search them, and switch instantly.
- **Autosave every minute** — Any change you make is pushed to Drive every 60 seconds, and again when you switch away from the tab.
- **Resume on open** — Opening excalidraw.com shows a banner with the file it is about to load, then restores the latest version from Drive.
- **Multi-tab aware** — Choosing a different file in one window updates the other windows.
- **Works with images** — Embedded images are read from Excalidraw's IndexedDB and included in the saved `.excalidraw` file, then restored on load.

## How it works

Excalidraw keeps its current scene in the browser, split across two places:

- `localStorage["excalidraw"]` — the scene elements
- `localStorage["excalidraw-state"]` — the app state
- IndexedDB `files-db` / `files-store` — binary assets (images)

The extension reads all three, composes the standard `.excalidraw` JSON
(`{ type, version, source, elements, appState, files }`), and uploads it to
Google Drive. On load, it does the reverse: fetches the Drive file, writes it
back into localStorage + IndexedDB, and reloads the page so Excalidraw hydrates
the scene natively.

## Project structure

```
excalidraw-drive-sync/
├── manifest.json        # Extension manifest (MV3) + OAuth client ID
├── background.js        # Service worker: chrome.identity + Google Drive API
├── content.js           # Injected into excalidraw.com (load/save/autosave/UI)
├── content.css          # Styles for the on-page widget, overlay, banner, toast
├── lib/scene.js         # Pure helpers for the .excalidraw file format
├── popup/               # Extension popup (sign in, file list, autosave toggle)
│   ├── popup.html
│   ├── popup.css
│   └── popup.js
├── icons/               # Extension icons
└── test/scene.test.js   # Node tests for lib/scene.js
```

## Setup (one-time, ~10 minutes)

The extension uses Google Drive through a personal OAuth client. You need to
create one in the Google Cloud console and paste its client ID into
`manifest.json`.

### 1. Create a Google Cloud project

1. Go to the [Google Cloud Console](https://console.cloud.google.com/).
2. Create a project (or reuse one).
3. **Enable the Google Drive API**:
   - APIs & Services → Library → search for **Google Drive API** → Enable.

### 2. Configure the OAuth consent screen

1. APIs & Services → **OAuth consent screen**.
2. Choose **External** (or Internal, if you have Google Workspace), fill in the
   required app name and support email.
3. Add the scope: **Google Drive API → `.../auth/drive.file`**
   (See, edit, create, and delete only the specific Google Drive files you use
   with this app).
4. Add yourself as a **test user** if the app is in “Testing” mode.

### 3. Create the OAuth client ID for a Chrome extension

1. Load the unpacked extension first (steps in the next section) so you can
   copy its **extension ID** from `chrome://extensions` → **Details**.
2. APIs & Services → **Credentials** → **Create credentials** →
   **OAuth client ID**.
3. Application type: **Chrome extension**.
4. Paste your extension ID into the “Item ID” field and create.

### 4. Add the client ID to the manifest

Open `excalidraw-drive-sync/manifest.json` and replace:

```json
"client_id": "YOUR_OAUTH_CLIENT_ID.apps.googleusercontent.com"
```

with your real client ID (format ends in `.apps.googleusercontent.com`).

Then click **Reload** on the extension in `chrome://extensions`.

## Install the extension

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `excalidraw-drive-sync` folder.
4. Pin the extension if you like.

## Usage

1. Open [excalidraw.com](https://excalidraw.com).
2. Click the floating **Excalidraw Drive Sync** widget (bottom-right).
   - If you are not signed in, click **Sign in** and approve the Google prompt.
   - Click **Choose file** to pick an existing `.excalidraw` file from your
     Drive, or type a name and click **Create** to start a new one.
3. The page reloads and the file is loaded. The widget shows the file name and
   sync status (green dot = synced, amber = unsaved changes).
4. Work normally. Your scene is **autosaved to Drive every minute**.
5. Next time you open excalidraw.com, a banner tells you which file is being
   loaded and the latest version from Drive is restored.

You can also do everything from the extension popup (sign in/out, pick a file,
create a new file, toggle autosave, “Save now”).

Files live in the **“Excalidraw Sync”** folder in your Google Drive root, so you
can download/share them like any other `.excalidraw` file.

## Permissions

| Permission              | Why it is needed |
| ----------------------- | ---------------- |
| `identity`              | Sign in with Google and obtain an OAuth token |
| `storage`               | Remember the currently-open file, autosave settings, and a cached copy of the scene |
| `unlimitedStorage`      | Allow caching large scenes (with embedded images) |
| `tabs`                  | Find/refresh open excalidraw.com tabs from the popup |
| `https://excalidraw.com/*` | Inject the sync widget into excalidraw.com |
| `https://www.googleapis.com/*` | Call the Google Drive API |
| OAuth scope `drive.file` | Create/read/update only the files this extension creates |

## Troubleshooting

- **“OAuth is not configured”** → you did not replace `client_id` in
  `manifest.json`, or the extension was not reloaded. Follow the setup steps.
- **Sign-in fails** → make sure the **Google Drive API** is enabled, your
  Google account is listed as a test user, and the extension ID in the OAuth
  client matches the one shown in `chrome://extensions`.
- **“Drive request failed (403)”** → the scopes may not have been granted yet.
  Sign out and sign in again, or check the OAuth consent screen scopes.
- **Images are missing after opening a file** → the file was likely saved from
  an older session before image support. Re-saving it once will include them.
- **The scene does not appear** → hard-refresh excalidraw.com once
  (Ctrl/Cmd+Shift+R).

## Tests

```bash
node test/scene.test.js
```

## Privacy

Scene data is only ever sent to Google Drive (the service you chose to sync
with) and to Google's identity service for sign-in. No third-party servers are
involved. The extension does not collect or transmit any analytics.
