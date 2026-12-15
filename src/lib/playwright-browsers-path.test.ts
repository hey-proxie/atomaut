/** no-token: none -- pure */
import { test } from "node:test";
import assert from "node:assert/strict";
import { browsersPath } from "./playwright-browsers-path.ts";

test("Playwright's browser folder is the one it names, else its default for the platform", () => {
  assert.equal(browsersPath({ PLAYWRIGHT_BROWSERS_PATH: "/opt/pw" }, "/home/me", "linux"), "/opt/pw");
  assert.equal(browsersPath({ PLAYWRIGHT_BROWSERS_PATH: "0" }, "/home/me", "linux"), "/home/me/.cache/ms-playwright", "`0` is read as unset here, as before; Playwright itself reads it as its folder inside its own package");
  assert.equal(browsersPath({}, "/home/me", "linux"), "/home/me/.cache/ms-playwright");
  assert.equal(browsersPath({}, "/Users/me", "darwin"), "/Users/me/Library/Caches/ms-playwright");
});
