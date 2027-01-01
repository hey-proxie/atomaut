/** HEY-639: two of the five planted faults, each in a copy, and the working tree as it was. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runFaults } from "../../../scripts/trials/instruction-faults-program.ts";
import { fixtureGit } from "../../lib/git/git-fixture.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

test("HEY-639: a planted lint error and a spelled state directory are caught, and the working tree is not written", { skip: process.env.INSTRUCTION_FAULT_COPY === "1" }, async () => {
  const before = fixtureGit(ROOT, "status", "--porcelain");
  const outcomes = await runFaults(ROOT, { names: ["lint error", "state directory spelled in source"] });
  assert.deepEqual(outcomes.map(({ fault, result }) => [fault, result]), [["lint error", "caught"], ["state directory spelled in source", "caught"]], JSON.stringify(outcomes));
  assert.equal(fixtureGit(ROOT, "status", "--porcelain"), before);
});
