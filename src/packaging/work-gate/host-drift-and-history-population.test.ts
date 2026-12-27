/** Host drift orders, the packaging scan of which test files join the history population, and the gate loading with no node_modules. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { TOOL_ROOT } from "../tool-copy/copied-tool-fixture.ts";
import { createClosureMemo } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { declaredNameOf, historyChargedTests, carriedFromLiveTree, scanLiveTree } from "./host-drift-and-history-population.test.support.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

test("#2174: it is an ACTION cause -- in CAUSES, NOT in JUDGMENT_CAUSES, and routed by worker-profile", () => {
  assert.ok(CAUSES.includes("host-units-stale"),
    "it must be in CAUSES or worker-profile refuses it at run time");
  assert.ok(!JUDGMENT_CAUSES.includes("host-units-stale"),
    "a judgment cause is never re-offered; a stale host must be");
  assert.ok(!START_CAUSES.includes("host-units-stale"),
    "FINISH: the tick that emits this is itself one of the units that can go stale, and a drain window "
    + "ends in a force-push to the very checkout a unit's WorkingDirectory names");
});

test("#3549: the memoised scan flags a file that joins the history population, and one it shares a module with stays clean", () => {
  const scratch = join(tmpdir(), "history-scan-");
  const directory = realpathSync(mkdtempSync(scratch));
  try {
    writeHistoryScanTree(directory);
    assertHistoryScanAnswers(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("HEY-459: the live tree's scan holds on to nothing but what each closure visited, and carries the same answers", () => {
  const scratch = join(tmpdir(), "history-scan-");
  const directory = realpathSync(mkdtempSync(scratch));
  try {
    writeHistoryScanTree(directory);
    assertLiveScanIsReleased(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertLiveScanIsReleased(directory: string) {
  const { current, memo } = scanLiveTree(directory);
  assert.deepEqual(current, historyChargedTests(directory));
  const stillHeld = Object.entries(memo).filter(([, cache]) => cache instanceof Map && cache.size > 0).map(([name]) => name);
  assert.deepEqual(stillHeld, ["visited"], "the base's scan builds its own caches, and the live tree's are over 1 GB");
  const entries = ["bystander.test.ts", "joiner.test.ts", "second.test.ts"].map((file) => join(directory, file));
  assert.deepEqual(memo.visited.keys().toArray().toSorted(compareCodeUnits), entries, "what each closure visited is all the carried answers read");
  assertCarriedAnswers(directory, memo);
}

function writeHistoryScanTree(directory: string) {
  const SHALLOW_CHECK = ["--is-shallow-repo", "sitory"].join("");
  writeFileSync(join(directory, "reader.mjs"), `export const isShallow = () => "git rev-parse ${SHALLOW_CHECK}";\n`);
  writeFileSync(join(directory, "clean.mjs"), "export const answer = () => 42;\n");
  writeFileSync(join(directory, "joiner.test.ts"), `import { isShallow } from "./reader.mjs";\nisShallow();\n`);
  writeFileSync(join(directory, "second.test.ts"), `import { isShallow } from "./reader.mjs";\nisShallow();\n`);
  writeFileSync(join(directory, "bystander.test.ts"), `import { answer } from "./clean.mjs";\nanswer();\n`);
}

function assertHistoryScanAnswers(directory: string) {
  const memo = createClosureMemo();
  assertSharedMemoChargesEachJoiner(directory, memo);
  assertCarriedAnswers(directory, memo);
}

function assertSharedMemoChargesEachJoiner(directory: string, memo: ReturnType<typeof createClosureMemo>) {
  assert.deepEqual(historyChargedTests(directory, { memo }), ["joiner.test.ts", "second.test.ts"],
    "the shared memo must still charge BOTH tests that reach the reader, and not the one that does not");
  assert.deepEqual(historyChargedTests(directory), historyChargedTests(directory, { memo }), "a shared memo and a fresh one must agree");
}

function assertCarriedAnswers(directory: string, memo: ReturnType<typeof createClosureMemo>) {
  const readerFile = join(directory, "reader.mjs");
  const carried = carriedFromLiveTree({ liveDirectory: directory, current: ["joiner.test.ts", "second.test.ts"], memo,
    touched: new Set([relative(TOOL_ROOT, readerFile)]) });
  assert.equal(carried("joiner.test.ts"), undefined, "an entry that read a touched file is re-walked, not carried");
  assert.equal(carried("bystander.test.ts"), false, "an entry whose walk touched nothing changed carries its answer");
  const deletion = carriedFromLiveTree({ liveDirectory: directory, current: [], memo, touched: null });
  assert.equal(deletion("bystander.test.ts"), undefined,
    "a deletion (touched === null) carries nothing: the whole base is scanned");
}

test("a test that only moved into a folder is judged by its own name, and one split from a file by that file's", () => {
  assert.equal(declaredNameOf("reviewer/reviewer-door-install.test.ts"), "reviewer-door-install.test.ts");
  assert.equal(declaredNameOf("host-units/seat-wrappers.test.ts"), "host-units.test.ts");
  assert.equal(declaredNameOf("host-units.test.ts"), "host-units.test.ts");
});
