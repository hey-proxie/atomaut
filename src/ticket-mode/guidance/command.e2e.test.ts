import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { put } from "./guidance-checkout.test.support.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

const atomaut = (...words: string[]) => runNode({ dir: ROOT, env: process.env }, ROOT, ["src/bin.ts", "guidance", ...words]);

test("HEY-638: atomaut guidance check runs from the command line, exits 1 for a file it would not use, and the interview refuses without a terminal", () => {
  const root = temporaryDirectory("guidance-command-");
  mkdirSync(join(root, ".git"));
  put(root, ".atomaut/decisions/a.md", "nothing");
  const checked = atomaut("check", "--repo", root);
  assert.equal(checked.status, 1, checked.output);
  assert.match(checked.output, /Not used: \.atomaut\/decisions\/a\.md/);
  const asked = atomaut("interview", "--repo", root);
  assert.equal(asked.status, 2, asked.output);
  assert.match(asked.output, /atomaut guidance: the interview needs a terminal/);
});
