/** Host drift orders, the packaging scan of which test files join the history population, and the gate loading with no node_modules. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { TOOL_ROOT, importClosure } from "../tool-copy/copied-tool-fixture.ts";
import { createClosureMemo } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { hostDriftOrders } from "../../work-gate-program.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { decide } from "./gate-builders-fixture.ts";
import { declaredNameOf, historyChargedTests, carriedFromLiveTree, scanLiveTree } from "./host-drift-and-history-population.test.support.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/**
 * #2174: THE HOST GOES STALE ON A MERGE AND NOTHING IN THIS ORG FINDS OUT.
 *
 * The shipped units are COPIES, so a merge touching `packages/agent-org/host/` changes the tree and
 * leaves the host as it was. Measured three times in 24 hours; the third had a consequence -- #2144
 * (#1998) merged at 14:04:06Z changing the board unit's `ExecStart`, and eight hours later the service
 * manager still loaded the pre-#1998 program, due to dispatch the 06:10Z board edition from the 31 lines
 * of untracked bash whose whole removal was that PR's deliverable (#2173).
 *
 * THE POSITIVE CONTROL FOR EVERY EMPTINESS ASSERTION BELOW is the first test here -- the same reader over
 * a populated drift list, asserted to produce an order that NAMES the unit. Delete it and the silence
 * tests all pass against a `hostDriftOrders` that returns `[]` for every input, which is the shape this
 * repository keeps re-finding.
 */
const DRIFT_STALE = { unit: "a11ign-board-report.service", problem: "STALE",
  detail: "the installed copy differs from the one in the repository." };

const DRIFT_MISSING = { unit: "a11ign-work-tick.service", problem: "PROGRAM MISSING",
  missingProgram: "/home/agent/repos/a11y-witness/packages/agent-org/src/work-tick.ts",
  detail: "the program it starts is not there." };

test("#2174 POSITIVE CONTROL: a host with drift produces an order that NAMES the unit and its problem", () => {
  const orders = hostDriftOrders([DRIFT_STALE]);
  assert.equal(orders.length, 1, "one order for the whole drift set, not one per finding");
  const [order] = orders;
  assert.equal(order.cause, "host-units-stale");
  assert.ok(order.session, "it is addressed to a session -- an order nobody is named on wakes nobody");
  for (const [pattern, why] of [
    [/a11ign-board-report\.service/, "the prompt names the drifting unit"],
    [/STALE/, "and its problem"],
    [/the installed copy differs/, "and the detail, so nothing has to be re-read"],
  ] as const) assert.match(order.prompt, pattern, why);
});

test("#2174: a CLEAN host produces no order", () => {
  assert.deepEqual(hostDriftOrders([]), [],
    "an empty finding list is a host that is correct, and waking somebody to say so is the burn "
    + "`work-gate.ts` exists to remove");
});

test("#2174: an UNASKABLE machine produces no order either -- a different claim, asserted apart", () => {
  assert.deepEqual(hostDriftOrders(undefined), [],
    "`undefined` (the caller's refused read, passed as omitted) is a read that was refused or threw: it must never wake anyone, and must never be read as "
    + "a clean host either");
  assert.deepEqual(hostDriftOrders(), [], "calling with nothing is the same claim as undefined");
  assert.deepEqual(hostDriftOrders([]), [], "and so does a machine that is simply not an agent host");
});

test("#2174: the causeKey is keyed on the DRIFT SET -- stable while it persists, new when it changes", () => {
  const once = hostDriftOrders([DRIFT_STALE])[0].causeKey;
  assert.equal(hostDriftOrders([DRIFT_STALE])[0].causeKey, once,
    "a host stale in the same way on the next tick mints the identical key and the ledger drops it");
  assert.notEqual(hostDriftOrders([DRIFT_STALE, DRIFT_MISSING])[0].causeKey, once,
    "a second drifting unit is a second question and must reach the owner");
  assert.equal(hostDriftOrders([DRIFT_MISSING, DRIFT_STALE])[0].causeKey,
    hostDriftOrders([DRIFT_STALE, DRIFT_MISSING])[0].causeKey,
    "sorted: the reader's order is not a new question");
  assert.notEqual(hostDriftOrders([{ ...DRIFT_STALE, problem: "NOT INSTALLED" }])[0].causeKey, once,
    "the same unit with a different problem is a different state and must not be deduped away");
});

test("#2174: it is an ACTION cause -- in CAUSES, NOT in JUDGMENT_CAUSES, and routed by worker-profile", () => {
  assert.ok(CAUSES.includes("host-units-stale"),
    "it must be in CAUSES or worker-profile refuses it at run time");
  assert.ok(!JUDGMENT_CAUSES.includes("host-units-stale"),
    "a judgment cause is never re-offered; a stale host must be");
  assert.ok(!START_CAUSES.includes("host-units-stale"),
    "FINISH: the tick that emits this is itself one of the units that can go stale, and a drain window "
    + "ends in a force-push to the very checkout a unit's WorkingDirectory names");
});

test("#2174: decide() routes it, and only when it is handed drift", () => {
  const withDrift = decide({ prs: [], readyRows: [], hostDrift: [DRIFT_STALE] });
  const order = withDrift.find((o) => o.cause === "host-units-stale");
  assert.ok(order, "the gate could see the host had drifted and, before this, had nobody to tell");
  assert.match(order.prompt, /a11ign-board-report\.service/);
  assert.deepEqual(decide({ prs: [], readyRows: [] }).filter((o) => o.cause === "host-units-stale"), [],
    "a caller that cannot read the host must produce no order at all");
});

test("#2174: the gate does NOT import host-units.ts -- the spawn is the fence, not a preference", () => {
  const SRC = fileURLToPath(new URL("../../", import.meta.url));
  assert.ok(!importClosure(join(SRC, "work-gate.ts")).has(join(SRC, "host-units.ts")),
    "importing it drags `git log --all` into the gate's capability closure and taxes 24 unrelated test "
    + "files with `History: full`; the gate runs `host-units.ts --json` as a child process instead");
  assert.ok([...importClosure(join(SRC, "host-units.ts"))].some((file) => file.startsWith(join(SRC, "acceptance-commands")) || file.startsWith(join(SRC, "specs", "acceptance-commands"))),
    "the same walker DOES find host-units.ts's own edges (into acceptance-commands, which it was split into)");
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

test("#2174: a drift value that is not a list is 'not asked', never a crash", () => {
  for (const notAList of [{} as never, "two findings" as never, 0 as never, true as never]) {
    assert.deepEqual(hostDriftOrders(notAList), [],
      "anything this function cannot read as a finding list is a read it did not get, and it must "
      + "neither wake anyone nor throw");
  }
});

test("a test that only moved into a folder is judged by its own name, and one split from a file by that file's", () => {
  assert.equal(declaredNameOf("reviewer/reviewer-door-install.test.ts"), "reviewer-door-install.test.ts");
  assert.equal(declaredNameOf("host-units/seat-wrappers.test.ts"), "host-units.test.ts");
  assert.equal(declaredNameOf("host-units.test.ts"), "host-units.test.ts");
});
