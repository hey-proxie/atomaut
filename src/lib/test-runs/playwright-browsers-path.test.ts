/** no-token: none -- pure */
import { test } from "node:test";
import assert from "node:assert/strict";
import { browsersPath } from "./playwright-browsers-path.ts";

const CORE = "/repo/node_modules/.pnpm/playwright-core@1.65/node_modules/playwright-core";

test("a folder PLAYWRIGHT_BROWSERS_PATH names is the one used", () => {
  assert.equal(browsersPath({ PLAYWRIGHT_BROWSERS_PATH: "/opt/pw" }, { home: "/home/me", platform: "linux", playwrightCore: CORE }), "/opt/pw");
});

test("PLAYWRIGHT_BROWSERS_PATH=0 is .local-browsers inside the playwright-core package", () => {
  assert.equal(browsersPath({ PLAYWRIGHT_BROWSERS_PATH: "0" }, { home: "/home/me", platform: "linux", playwrightCore: CORE }), `${CORE}/.local-browsers`);
});

test("with nothing named, the default is per platform", () => {
  assert.equal(browsersPath({}, { home: "/home/me", platform: "linux", playwrightCore: CORE }), "/home/me/.cache/ms-playwright");
  assert.equal(browsersPath({}, { home: "/Users/me", platform: "darwin", playwrightCore: CORE }), "/Users/me/Library/Caches/ms-playwright");
});

test("on Linux XDG_CACHE_HOME is the cache root, and an empty one is not", () => {
  assert.equal(browsersPath({ XDG_CACHE_HOME: "/x" }, { home: "/home/me", platform: "linux", playwrightCore: CORE }), "/x/ms-playwright");
  assert.equal(browsersPath({ XDG_CACHE_HOME: "" }, { home: "/home/me", platform: "linux", playwrightCore: CORE }), "/home/me/.cache/ms-playwright");
});

test("darwin ignores XDG_CACHE_HOME", () => {
  assert.equal(browsersPath({ XDG_CACHE_HOME: "/x" }, { home: "/Users/me", platform: "darwin", playwrightCore: CORE }), "/Users/me/Library/Caches/ms-playwright");
});

test("win32 uses LOCALAPPDATA, else AppData/Local under home", () => {
  assert.equal(browsersPath({ LOCALAPPDATA: "/L" }, { home: "/h", platform: "win32", playwrightCore: CORE }), "/L/ms-playwright");
  assert.equal(browsersPath({}, { home: "/h", platform: "win32", playwrightCore: CORE }), "/h/AppData/Local/ms-playwright");
});

test("the npm config spellings name the folder, in order, only when the ones before are undefined", () => {
  const both = { npm_config_playwright_browsers_path: "/cfg", npm_package_config_playwright_browsers_path: "/pkg" };
  assert.equal(browsersPath(both, { home: "/h", platform: "linux", playwrightCore: CORE }), "/cfg");
  assert.equal(browsersPath({ npm_package_config_playwright_browsers_path: "/pkg" }, { home: "/h", platform: "linux", playwrightCore: CORE }), "/pkg");
  assert.equal(browsersPath({ ...both, PLAYWRIGHT_BROWSERS_PATH: "/env" }, { home: "/h", platform: "linux", playwrightCore: CORE }), "/env");
});

test("an empty PLAYWRIGHT_BROWSERS_PATH stops the chain and gives the default, as getFromENV does", () => {
  assert.equal(browsersPath({ PLAYWRIGHT_BROWSERS_PATH: "", npm_config_playwright_browsers_path: "/cfg" }, { home: "/h", platform: "linux", playwrightCore: CORE }), "/h/.cache/ms-playwright");
});

test("0 from an npm config spelling is also the package's .local-browsers", () => {
  assert.equal(browsersPath({ npm_config_playwright_browsers_path: "0" }, { home: "/h", platform: "linux", playwrightCore: CORE }), `${CORE}/.local-browsers`);
});
