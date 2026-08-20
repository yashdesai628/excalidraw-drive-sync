# Excalidraw Drive Sync

A Chrome extension that syncs [Excalidraw](https://excalidraw.com) whiteboards
with Google Drive: sign in with Google, save `.excalidraw` files directly to
Drive, autosave every minute, and resume the exact file you were working on.

The extension source lives in `excalidraw-drive-sync/`. See
`excalidraw-drive-sync/README.md` for full setup and usage instructions.

## Quick start

1. Open `chrome://extensions`, enable **Developer mode**.
2. Click **Load unpacked** and select the `excalidraw-drive-sync` folder.
3. Follow the Google Cloud OAuth setup (create an OAuth client ID for your
   extension ID, enable the Drive API, paste the client ID into
   `manifest.json`), then reload the extension.
4. Open excalidraw.com, sign in, and choose or create a file.
