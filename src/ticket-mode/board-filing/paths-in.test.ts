/** HEY-628: the paths a text names, and when two spellings are one path. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { extensionlessPathsIn, isSamePath, pathsIn } from "./paths-in.ts";

test("HEY-324: words that list are no path, and a leading ./ is not part of one", () => {
  assert.deepEqual(pathsIn("found-on-path.json and e.g. and/or Node.js/Next.js i.e./e.g."), []);
  assert.deepEqual(pathsIn("./.github/workflows/ci.yml"), [".github/workflows/ci.yml"]);
});

test("HEY-628: a path with no extension needs two slashes, and loses what stands before and after it", () => {
  assert.deepEqual(extensionlessPathsIn("read ../../packages/control/src. and ./roles/worker/tasks/ here"), ["packages/control/src", "roles/worker/tasks"]);
  assert.deepEqual(extensionlessPathsIn("and/or src/lib on 3/4/2026 at https://x.dev/a/b/c in src/lib/x.ts"), []);
});

test("HEY-628: an address ends the path it is written against", () => {
  assert.deepEqual(extensionlessPathsIn("under src/lib/cache/https://x.dev/y"), ["src/lib/cache"]);
});

test("HEY-628: a shorter path is a longer one only at a folder boundary", () => {
  assert.equal(isSamePath("lib/x.ts", "src/lib/x.ts"), true);
  assert.equal(isSamePath("src/lib/x.ts", "lib/x.ts"), true);
  assert.equal(isSamePath("b/x.ts", "src/lib/x.ts"), false);
});
