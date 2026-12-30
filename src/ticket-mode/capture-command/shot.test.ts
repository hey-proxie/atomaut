import assert from "node:assert/strict";
import { test } from "node:test";

import { captureFile } from "./shot.ts";

/** Whether `path` is the folder the capture tests call existing. */
const isDirectory = (path: string) => path === "/shots";

test("captureFile names a file inside a folder, and keeps a file's own name", () => {
  assert.equal(captureFile("/shots", "settings-1280x800.png", isDirectory), "/shots/settings-1280x800.png");
  assert.equal(captureFile("/new/", "settings-1280x800.png", () => false), "/new/settings-1280x800.png", "a trailing slash names a folder that is yet to be made");
  assert.equal(captureFile("/shots/a.png", "settings-1280x800.png", isDirectory), "/shots/a.png");
});
