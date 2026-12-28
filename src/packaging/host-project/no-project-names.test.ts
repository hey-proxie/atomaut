/**
 * The two pure controls of the `no-project-names` guard: the scans can see what they refuse. The guard reads the committed tree, so it is
 * `no-project-names.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { codeRepositoryLines, namingLines } from "./no-project-names.test.support.ts";

test("#1607 POSITIVE CONTROL: a code line naming a11ign/a11ign is refused, and a comment line naming it is not", () => {
  const fixture = "const HOME = \"a11ign/a11ign#4679\";\n// the row a11ign/a11ign#4679 says so";
  assert.deepEqual(codeRepositoryLines(fixture), ["1: const HOME = \"a11ign/a11ign#4679\";"]);
});

test("#1591 POSITIVE CONTROL: a fixture string that names the project is refused by the same scan", () => {
  const fixture = "const HOST_REPOS = \"/home/agent/repos/a11y-witness\";\n// a comment that names it: a11y-witness";
  assert.equal(namingLines(fixture).length, 2);
});
