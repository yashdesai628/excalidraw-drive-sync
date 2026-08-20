(function (global) {
  const SCENE_TYPE = "excalidraw";
  const SCENE_VERSION = 2;
  const SCENE_SOURCE = "https://excalidraw.com";

  const TRANSIENT_APP_STATE = [
    "collaborators",
    "errorMessage",
    "isLoading",
    "openDialog",
    "showStats",
    "currentItemFocused",
    "isLibraryMenuOpen",
    "isResizing",
    "isRotating",
    "isPanning",
    "cursorButton",
    "currentTool",
  ];

  function cleanAppState(appState) {
    const copy = {};
    for (const key of Object.keys(appState || {})) {
      if (!TRANSIENT_APP_STATE.includes(key)) {
        copy[key] = appState[key];
      }
    }
    return copy;
  }

  function composeSceneFile({ elements, appState, files }) {
    return JSON.stringify(
      {
        type: SCENE_TYPE,
        version: SCENE_VERSION,
        source: SCENE_SOURCE,
        elements: elements || [],
        appState: cleanAppState(appState || {}),
        files: files || {},
      },
      null,
      2,
    );
  }

  function parseSceneFile(content) {
    let data;
    try {
      data = typeof content === "string" ? JSON.parse(content) : content;
    } catch (err) {
      throw new Error("The file is not valid JSON.");
    }
    if (!data || typeof data !== "object") {
      throw new Error("Not a valid Excalidraw file.");
    }
    if (data.type && data.type !== SCENE_TYPE) {
      throw new Error("Not an Excalidraw scene file.");
    }
    if (data.elements !== undefined && !Array.isArray(data.elements)) {
      throw new Error("Invalid scene: elements must be an array.");
    }
    if (data.appState !== undefined && typeof data.appState !== "object") {
      throw new Error("Invalid scene: appState must be an object.");
    }
    return {
      elements: Array.isArray(data.elements) ? data.elements : [],
      appState:
        data.appState && typeof data.appState === "object" ? data.appState : {},
      files: data.files && typeof data.files === "object" ? data.files : {},
    };
  }

  function hashString(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16);
  }

  function sceneHash(elementsStr, appStateStr) {
    return hashString((elementsStr || "") + "\u0001" + (appStateStr || ""));
  }

  const DEFAULT_SCENE = composeSceneFile({
    elements: [],
    appState: { name: "Untitled" },
    files: {},
  });

  global.EDSLib = {
    cleanAppState,
    composeSceneFile,
    parseSceneFile,
    hashString,
    sceneHash,
    DEFAULT_SCENE,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = global.EDSLib;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
