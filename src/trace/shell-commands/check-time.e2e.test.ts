/** `check-time.ts` starts as a program and fails as one; what it prints is `check-time.test.ts`'s. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const SCRIPT = fileURLToPath(new URL("./check-time.ts", import.meta.url));

test("run as a program it reads its own flags, and a store that is not there ends it non-zero", () => {
  const missing = spawnSync(process.execPath, [SCRIPT, "--store", join(temporaryDirectory("check-time-"), "none.ndjson")], { encoding: "utf8" });
  assert.match(missing.stderr, /no trace store at/);
  assert.notEqual(missing.status, 0);
});
