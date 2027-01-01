/** HEY-642: a live attempt that ran no trial is known again by its candidate, so the same patch on the same base must be the same commit. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { CRITERION_PASS, repository } from "./candidate.test.support.ts";
import { makeCandidate } from "./candidate.ts";

test("the same patch on the same base is the same candidate", () => {
  const { source } = repository();
  const directory = temporaryDirectory("improve-candidate-");
  const patch = join(directory, "example.patch");
  writeFileSync(patch, CRITERION_PASS);
  const [first, second] = ["first", "second"].map((name) => makeCandidate({ source, patch, work: join(directory, name) }).candidate);
  assert.equal(second, first);
});
