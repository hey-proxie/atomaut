/** HEY-616: the shell's `budget` reads `--own-jobs`, which the suites and break check pass to it */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("HEY-616: atomaut budget takes --own-jobs from a shell and names it in its usage", () => {
  const bin = fileURLToPath(new URL("../../bin.ts", import.meta.url));
  assert.match(execFileSync(process.execPath, [bin, "budget", "--own-jobs", "--help"], { encoding: "utf8" }), /^--own-jobs is what atomaut's own suites and break check pass/m);
});
