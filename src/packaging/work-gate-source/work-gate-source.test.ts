/**
 * (agent-org#1066) THE GATE'S TESTS READ ITS SOURCE THROUGH ONE HELPER, AND THE HELPER READS THE MODULE SET AND NOTHING ELSE.
 *
 * `workGateSource` returns `src/work-gate.ts` followed by every non-test file under `src/work-gate/`, sorted. It is the text 32 pinning tests read, so a
 * split of the gate (a11ign#5152) moves code between files without moving it out of what they pin. The controls below are each paired with the mutation
 * that turns it red (named in the case), because a helper that returned the entry alone, or every `.ts` beside it, would pass every pin it was written for.
 * The last two cases are the row's open-check as a test: no test reads `src/work-gate.ts` itself, so a reader added later is named here and not found by a split.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { ModuleTextReader } from "./work-gate-source.types.ts";

const SRC = fileURLToPath(new URL("../..", import.meta.url));

/** The guard's own file, excluded in code: it reads `src/work-gate.ts` on purpose (above), to prove the helper returns it, and a guard that listed itself would be writing its own exemption. */
const SELF = fileURLToPath(import.meta.url);

/** A `readFileSync` whose first argument names `work-gate.ts` or a file under `work-gate/`, on one line or across several (`[^)]*` crosses a newline). */
const DIRECT_READ = /readFileSync\([^)]*work-gate(?:-program|\/[^"'`)]*)?\.ts["'`]/;

/**
 * The test files under `src/` (recursive) whose text reads the gate's source directly, as paths relative to `src/`.
 *
 * @param text the text of a file, given its full path; by default it is read from disk
 */
function directReaders(text: ModuleTextReader = (path) => readFileSync(path, "utf8")): string[] {
  return readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((entry) => entry.endsWith(".test.ts") && join(SRC, entry) !== SELF)
    .filter((entry) => DIRECT_READ.test(text(join(SRC, entry))))
    .toSorted(compareCodeUnits);
}

test("POSITIVE CONTROL: the pattern notices each shape the 32 readers had, and passes a call to the helper (mutation: loosen it to `/(?!)/`, and this goes red)", () => {
  for (const line of [
    `const gate = readFileSync(new URL("../../work-gate.ts", import.meta.url), "utf8");`,
    `const gate = readFileSync(fileURLToPath(new URL("./work-gate.ts", import.meta.url)), "utf8");`,
    `const gate = readFileSync(join(SRC, "work-gate.ts"), "utf8");`,
    `const gate = readFileSync(join(SRC, "work-gate-program.ts"), "utf8");`,
    `const gate = readFileSync(join(import.meta.dirname, "..", "work-gate.ts"), "utf8");`,
    `const health = readFileSync(new URL("../../work-gate/org-health.ts", import.meta.url), "utf8");`,
    `const gate = readFileSync(fileURLToPath(new URL("../../work-gate.ts", import.meta.url)),\n  "utf8");`,
  ]) assert.match(line, DIRECT_READ, line);
  for (const line of [
    `const gate = workGateSource();`,
    `const lane = readFileSync(join(SRC, "work-gate-lane-reads.ts"), "utf8");`,
    `import { workGate } from "../../work-gate-program.ts";`,
  ]) assert.doesNotMatch(line, DIRECT_READ, line);
});

test("no test reads `src/work-gate.ts` or a file under `src/work-gate/` directly: each reads the module set through `src/lib/source-reading/work-gate-source.ts`", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((entry) => entry.endsWith(".test.ts"));
  assert.ok(files.includes("packaging/work-gate-orders/work-gate.test.ts") && files.length > 100, "the walk sees the suite: an empty walk would pass for the wrong reason");
  assert.deepEqual(directReaders(), []);
  const text = (path: string) => (path === join(SRC, "packaging", "work-gate-orders", "work-gate.test.ts") ? `const gate = readFileSync(new URL("../../work-gate.ts", import.meta.url), "utf8");` : "");
  assert.deepEqual(directReaders(text), ["packaging/work-gate-orders/work-gate.test.ts"]);
});
