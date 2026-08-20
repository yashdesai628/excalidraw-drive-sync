"use strict";

const assert = require("assert");
const {
  cleanAppState,
  composeSceneFile,
  parseSceneFile,
  hashString,
  sceneHash,
  DEFAULT_SCENE,
} = require("../lib/scene.js");

function run(name, fn) {
  fn();
  console.log("ok - " + name);
}

run("cleanAppState strips transient fields", () => {
  const out = cleanAppState({
    name: "Board",
    theme: "dark",
    collaborators: [{ username: "x" }],
    errorMessage: "boom",
    isLoading: true,
    openDialog: "help",
    currentTool: "rectangle",
    viewBackgroundColor: "#fff",
  });
  assert.strictEqual(out.name, "Board");
  assert.strictEqual(out.theme, "dark");
  assert.strictEqual(out.viewBackgroundColor, "#fff");
  assert.ok(!("collaborators" in out));
  assert.ok(!("errorMessage" in out));
  assert.ok(!("isLoading" in out));
  assert.ok(!("openDialog" in out));
  assert.ok(!("currentTool" in out));
});

run("composeSceneFile produces valid excalidraw wrapper", () => {
  const elements = [{ id: "a", type: "rectangle", x: 0, y: 0 }];
  const appState = { name: "My board" };
  const files = { f1: { mimeType: "image/png", dataURL: "data:image/png;base64,AA==" } };
  const json = composeSceneFile({ elements, appState, files });
  const parsed = JSON.parse(json);
  assert.strictEqual(parsed.type, "excalidraw");
  assert.strictEqual(parsed.version, 2);
  assert.strictEqual(parsed.source, "https://excalidraw.com");
  assert.strictEqual(parsed.elements.length, 1);
  assert.strictEqual(parsed.appState.name, "My board");
  assert.deepStrictEqual(parsed.files, files);
});

run("composeSceneFile defaults empty values", () => {
  const json = composeSceneFile({});
  const parsed = JSON.parse(json);
  assert.deepStrictEqual(parsed.elements, []);
  assert.deepStrictEqual(parsed.files, {});
});

run("parseSceneFile round-trips a valid file", () => {
  const original = {
    type: "excalidraw",
    version: 2,
    source: "https://excalidraw.com",
    elements: [{ id: "b", type: "ellipse" }],
    appState: { name: "N" },
    files: {},
  };
  const out = parseSceneFile(JSON.stringify(original));
  assert.strictEqual(out.elements.length, 1);
  assert.strictEqual(out.elements[0].id, "b");
  assert.strictEqual(out.appState.name, "N");
});

run("parseSceneFile tolerates missing wrapper fields", () => {
  const out = parseSceneFile(JSON.stringify({ elements: [], appState: {} }));
  assert.deepStrictEqual(out.elements, []);
  assert.deepStrictEqual(out.files, {});
});

run("parseSceneFile rejects non-excalidraw types", () => {
  assert.throws(() => parseSceneFile(JSON.stringify({ type: "image/svg+xml" })));
});

run("parseSceneFile rejects invalid elements", () => {
  assert.throws(() => parseSceneFile(JSON.stringify({ elements: "nope" })));
});

run("parseSceneFile rejects invalid JSON", () => {
  assert.throws(() => parseSceneFile("{not json"));
});

run("hashString is stable and differs for different input", () => {
  const a = hashString("hello");
  const b = hashString("hello");
  const c = hashString("hello!");
  assert.strictEqual(a, b);
  assert.notStrictEqual(a, c);
});

run("sceneHash distinguishes scenes", () => {
  const a = sceneHash('[{"id":1}]', '{"name":"x"}');
  const b = sceneHash('[{"id":2}]', '{"name":"x"}');
  assert.notStrictEqual(a, b);
});

run("DEFAULT_SCENE parses to an empty scene", () => {
  const parsed = parseSceneFile(DEFAULT_SCENE);
  assert.deepStrictEqual(parsed.elements, []);
  assert.deepStrictEqual(parsed.files, {});
});

console.log("\nAll scene tests passed.");
