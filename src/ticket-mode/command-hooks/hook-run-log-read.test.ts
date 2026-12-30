/** HEY-613: reading a run log is let through for a worker and a verifier run. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { toolVerdict } from "../hook.ts";

const RUNS = [{ name: "a worker", options: {} }, { name: "a verifier run", options: { writer: true } }] as const;

test("HEY-613: `ticket:run-log` is let through in each of its forms", () => {
  for (const { name, options } of RUNS) {
    for (const command of ["atomaut ticket:run-log HEY-43", "atomaut ticket:run-log HEY-43 --json", "atomaut ticket:run-log --kind=wake --since=2026-12-27T00:00:00Z", "atomaut ticket:run-log --kind=needs-you"]) {
      assert.equal(toolVerdict("Bash", { command }, options).code, 0, `${name}: ${command}`);
    }
  }
});
