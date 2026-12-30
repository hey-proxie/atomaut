/** Two copies of the read observer in one process, as rstest loads it: one preloaded, one in the bundle. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runNode } from "./stand-ins/canary-run-fixture.ts";

const REPOSITORY = fileURLToPath(new URL("../../", import.meta.url));

const TWO_COPIES = `
import fs from "node:fs";
const DECLARATION = ".agent-org/project.json";
const first = await import("./src/lib/walk-scope.ts?copy=first");
const wrapped = fs.readFileSync;
const second = await import("./src/lib/walk-scope.ts?copy=second");
const { REPO_ROOT } = await import("./src/lib/walk-scope/project-tree.ts");
fs.readFileSync(REPO_ROOT + "/" + DECLARATION);
console.log(JSON.stringify({
  areTwoModules: first.readsSoFar !== second.readsSoFar,
  isWrappedOnce: fs.readFileSync === wrapped,
  isKnownToBoth: first.isObserved(wrapped) && second.isObserved(wrapped),
  seen: [first, second].map((copy) => copy.readsSoFar().includes(DECLARATION)),
}));
`;

test("a second copy of the observer takes the first one's state: the built-ins are wrapped once, and both see every read", () => {
  const { status, output } = runNode({ dir: REPOSITORY, env: process.env }, REPOSITORY, ["--input-type=module", "--eval", TWO_COPIES]);
  assert.equal(status, 0, output);
  assert.deepEqual(JSON.parse(output), { areTwoModules: true, isWrappedOnce: true, isKnownToBoth: true, seen: [true, true] });
});
