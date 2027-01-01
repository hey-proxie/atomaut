/**
 * `atomaut eval` as a person runs it: through `bin.ts`, in a process of its own.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runNode } from "../lib/stand-ins/canary-run-fixture.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const atomaut = (...words: string[]) => runNode({ dir: ROOT, env: process.env }, ROOT, ["src/bin.ts", "eval", ...words]);

test("atomaut eval demo prints its simulated report and exits 0, and an unknown word exits 2", () => {
  const demo = atomaut("demo");
  assert.equal(demo.status, 0);
  assert.match(demo.output, /^\[simulated\] === improvement:/);
  assert.equal(atomaut("capture").status, 2);
});
