// @ts-check
/** The release noted at a fix is `null` in the file when it could not be read, and left out before a fix is seen: two facts, both kept. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { isUnreadable } from "../../lib/unreadable.ts";
import { loadWatches, saveWatches } from "./store.ts";

test("an older watches file's `releaseAtFix: null` is a release that could not be read, a missing one is none noted, and both are written back as they were", () => {
  const path = join(temporaryDirectory("reliability-older-"), "reliability-watches.json");
  const older = { watches: { "A-1": { key: "A-1", state: "reopened", releaseAtFix: null }, "A-2": { key: "A-2", state: "open" }, "A-3": { key: "A-3", state: "open", releaseAtFix: "1.0.0" } } };
  writeFileSync(path, JSON.stringify(older));
  const loaded = loadWatches(path);
  const [unread, none, read] = Object.values(loaded.watches).map(({ releaseAtFix }) => releaseAtFix);
  assert.deepEqual([isUnreadable(unread), none, read], [true, undefined, "1.0.0"]);
  saveWatches(path, loaded);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), older);
});
