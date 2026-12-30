import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { readStackBase, writeStackBase } from "./stack-base-file.ts";

test("A11-116: the record of a stacked branch is written by ticket:worktree and read back, and anything else reads as none", async () => {
  const directory = temporaryDirectory("stack-base-file-");
  const path = join(directory, "tickets", "NBF-1", "stack-base.json");
  assert.equal(await readStackBase(path), null, "no file, no base");
  writeStackBase(path, { repo: "agent-org", branch: "nbf-1-fit", sha: "b".repeat(40) });
  assert.deepEqual(await readStackBase(path), { repo: "agent-org", branch: "nbf-1-fit", sha: "b".repeat(40) });
  writeFileSync(path, "{\"repo\": 3}");
  assert.equal(await readStackBase(path), null, "a record of the wrong shape is none");
  writeFileSync(path, "not json");
  assert.equal(await readStackBase(path), null, "a file that is not JSON is none");
});
