// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the one program is `sh`, running the Acceptance command in a throwaway project
/** #4451: the filed row's Acceptance command, run for real by a shell. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FAILURE_CLASSES_PATH, groupByClass, guardChangedCommand } from "./class-repeat-program.ts";
import type { CommandFailure } from "./class-repeat-files-row.types.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";

const scratch = (name: string): string => temporaryDirectory(name);
const groupOf = (id: string, guard: string | null) => groupByClass([{ id, name: "n", guard, guardNote: null }], [{ number: 1, closedAt: 1, classes: [id] }, { number: 2, closedAt: 2, classes: [id] }])[0];

test("the row's Acceptance FAILS while the guard is the one that failed and PASSES once it is replaced (both guards: null and set)", () => {
  const project = scratch("class-repeat-files-row-acc-");
  mkdirSync(join(project, ".agent-org"));
  const run = (command: string) => { try { execFileSync("sh", ["-c", command], { cwd: project, stdio: "ignore" }); return 0; } catch (error) { return (error as CommandFailure).status; } };
  const write = (guard: string | null) => writeFileSync(join(project, FAILURE_CLASSES_PATH), JSON.stringify({ classes: [{ id: "x", name: "n", guard, guardNote: null }, { id: "y", name: "n", guard: null, guardNote: "g" }] }));
  const withGuard = guardChangedCommand(groupOf("x", "the old guard (it's \"quoted\")"));
  write("the old guard (it's \"quoted\")");
  assert.equal(run(withGuard), 1, "the guard that failed is not an answer");
  write("a new detector");
  assert.equal(run(withGuard), 0, "a replaced guard is");
  const noGuard = guardChangedCommand(groupOf("y", null));
  write(null);
  assert.equal(run(noGuard), 1, "a null guard is not an answer");
  writeFileSync(join(project, FAILURE_CLASSES_PATH), JSON.stringify({ classes: [{ id: "y", name: "n", guard: "set at last", guardNote: null }] }));
  assert.equal(run(noGuard), 0, "a set guard is");
});
