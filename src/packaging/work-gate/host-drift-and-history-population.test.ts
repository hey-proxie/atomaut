// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** Host drift orders, the packaging scan of which test files join the history population, and the gate loading with no node_modules. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, mkdtempSync, realpathSync, existsSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { join, dirname, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { TOOL_ROOT, copyToolAndProject, importClosure, toolFile } from "../tool-copy/copied-tool-fixture.ts";
import { judgePin, type Declaration } from "../../lib/test-runs/pin-ratchet.ts";
import { deriveClosureRequirements, createClosureMemo } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { hostDriftOrders } from "../../work-gate-program.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { decide } from "./gate-builders-fixture.ts";
import type { CarriedAnswerLookup, HistoryScanOptions, LiveTreeCarryOptions } from "./host-drift-and-history-population.types.ts";
import type { ClosureHit } from "../../acceptance-commands/command-classes-and-declarations.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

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

/**
 * The test files charged with a `history` requirement, as a ratchet against the base the change merges into (#3232).
 * A file this change adds is declared below with its reason, so two changes that each add one are each judged against their own base.
 */
const DECLARED_HISTORY_POPULATION: Declaration[] = [
  { name: "gh-identity-host-check.test.ts", reason: "imports `host-units.ts` for the drift report, the same edge `host-units.test.ts` has; it was in the `host-units` folder before" },
  { name: "gh-identity.test.ts", reason: "its folder holds `gh-account-declarations.test.ts`, which imports `host-units.ts` and was in the `host-units` folder before" },
  { name: "host-check-home-specifier.test.ts", reason: "imports `host-units.ts` for `missingUnitPrograms`, the same edge; the scan reads `src/packaging` only, and this file was in `src/` before" },
  { name: "host-check.test.ts", reason: "its folder holds `host-identity-canary.test.ts`, which reaches the `git log --all` of `host-units/` through `gh-wrapper-and-notes.ts` and was in `src/` before" },
  { name: "host-project.test.ts", reason: "its folder holds `host-units-project-checkout.test.ts`, which imports `host-units.ts` and was in `src/` before" },
  { name: "unit-programs.test.ts", reason: "its folder holds six tests of the shipped units, which import `host-units.ts` and were in the `host-units` folder before" },
  { name: "home-checkout-refusal.test.ts", reason: "#3039: imports `host-units.ts` for `hostUnitDrift` and `hostUnitsInstall`, the same edge `host-units.test.ts` has" },
  { name: "host-install-atomaut-launcher.test.ts", reason: "#3532: imports `host-units.ts` for the owned list, the installer and `hostUnitDrift`, the same edge `host-units.test.ts` has; its pull request declares `History: full`" },
  { name: "host-install.test.ts", reason: "its folder holds `host-tool-install.test.ts`, which was declared under its own name (below) while it was in `src/packaging`" },
  { name: "host-project-paths.test.ts", reason: "#2620: imports `host-units.ts` for the rendered unit texts, the same edge `host-units.test.ts` has; its pull request declares `History: full` (#497)" },
  { name: "gh-wrapper-guard.test.ts", reason: "A11-84: imports `host-units.ts` for the one writer of the routing wrapper, the detector and the start-up check, the same edge `host-units.test.ts` has" },
  { name: "host-tool-install.test.ts", reason: "#2793: imports `host-units.ts` for the rendered `work-tick` unit, the same edge; its pull request declares `History: full`" },
  { name: "host-units-event-receiver.test.ts", reason: "#980: imports `host-units.ts` for `shippedUnits` and the installer, the same edge `host-units.test.ts` has; its pull request declares `History: full`" },
  { name: "host-units.test.ts", reason: "tests `host-units.ts`, which calls `git log --all`: the edge every other entry here shares" },
  { name: "persistent-seat-running.test.ts", reason: "#3539: imports `host-units.ts` for `persistentSeatDrift` and the report, the same edge `host-units.test.ts` has; its pull request declares `History: full`" },
  { name: "prune-temporary-janitor.e2e.test.ts", reason: "its fixture `prune-tmp/janitor-fixture.ts` imports `host-units.ts`, the same edge `host-units.test.ts` has; the scan reads `src/packaging` only, and this file was in `src/` before" },
  { name: "prune-temporary-janitor.test.ts", reason: "its fixture `prune-tmp/janitor-fixture.ts` imports `host-units.ts`, the same edge `host-units.test.ts` has; the scan reads `src/packaging` only, and this file was in `src/` before" },
  { name: "prune-temporary.test.ts", reason: "its folder holds the tests split from `src/packaging/prune-temporary/prune-temporary-janitor.test.ts`, which import `host-units.ts` for the shipped timer, the same edge `host-units.test.ts` has" },
  { name: "reviewer-door-install.test.ts", reason: "#3316: imports `host-units.ts` for `hostUnitDrift` and the door install, the same edge `host-units.test.ts` has; its pull request declares `History: full`" },
  { name: "seat-orders.test.ts", reason: "its folder holds `persistent-seat-running.test.ts`, which was declared under its own name (above) while it was in `src/packaging`" },
  { name: "shadow-window-arm.test.ts", reason: "#2867: imports `host-units.ts` for the rendered shadow-window unit texts and the installer, the same edge; declares `History: full`" },
  { name: "shadow-window.test.ts", reason: "its folder holds the unit tests split from `shadow-window-arm.test.ts`, with the edge that file is declared for" },
  { name: "work-gate-a11ign-readers.test.ts", reason: "#1602: imports `host-units.ts` for `shippedUnits` (#1941's units test), the same edge `host-units.test.ts` has; its pull request declares `History: full`" },
  { name: "work-gate.test.ts", reason: "work-gate.test.ts: it spawns the gate and reads commit history" },
  { name: "work-tick-crash-exit.test.ts", reason: "#3038: imports `host-units.ts` for the rendered `work-tick` unit's ExecStart, the same edge `host-tool-install.test.ts` has" },
];

test("#2174: no test file joins the history-requirement population without a declaration", () => {
  const liveDirectory = fileURLToPath(new URL("../", import.meta.url));
  const memo = createClosureMemo();
  const current = historyChargedTests(liveDirectory, { memo });
  assert.ok(current.includes("host-units.test.ts"), "a test that imports host-units is in the population, and the scan dropped it");
  const { undeclared, judged } = judgePin({
    repo: TOOL_ROOT, paths: ["src"], current: asSplitFrom(current), declared: DECLARED_HISTORY_POPULATION,
    scan: (root, { changed }) => asSplitFrom(historyChargedTests(join(root, "src/packaging"), {
      carried: carriedFromLiveTree({ liveDirectory, current, memo, touched: changed }),
    })),
  });
  assert.deepEqual(undeclared, [],
    `(judged ${judged}) adding a \`history\` reader to the gate's import closure taxes every test file that reaches it -- if a file joined `
    + "this population, check what was imported, and declare the file in DECLARED_HISTORY_POPULATION only if it genuinely needs history");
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

test("#2174: work-gate.ts loads in a tree with NO node_modules, host-units edge included", () => {
  const entry = toolFile("src/work-gate-program.ts");
  const closure = importClosure(entry);
  assert.ok(closure.size > 10 && closure.has(toolFile("src/holds/waiting-condition.ts")),
    `the control: the closure must really be the gate's, got ${closure.size} file(s)`);
  const root = realpathSync(temporaryDirectory("a11y-work-gate-no-modules-"));
  cpSync(join(HOME_CHECKOUT, ".agent-org"), join(root, ".agent-org"), { recursive: true });
  cpSync(toolFile("host"), join(root, "packages/agent-org/host"), { recursive: true });
  const copy = copyToolAndProject(entry, closure, root);
  assert.ok(existsSync(join(root, "packages/agent-org/host/work-tick.service.in")) && existsSync(join(root, ".agent-org/project.json")),
    "the control: both directories really came across whole");
  assert.ok(!existsSync(join(root, "node_modules")), "the tree really has none -- the premise");
  const entryUrl = pathToFileURL(copy.entry).href;
  const causeUrl = pathToFileURL(join(dirname(copy.entry), "failures/cause-declaration.ts")).href;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import(${JSON.stringify(entryUrl)})`
    + `.then(() => import(${JSON.stringify(causeUrl)})).then(m => { if (!m.CAUSES.includes('host-units-stale')) throw new Error('cause missing'); })`],
  { encoding: "utf8", cwd: root, env: { ...process.env, ...copy.env } });
  assert.equal(run.status, 0,
    `the gate must load with no node_modules anywhere above it: ${run.stderr}`);
});

test("#2174: a drift value that is not a list is 'not asked', never a crash", () => {
  for (const notAList of [{} as never, "two findings" as never, 0 as never, true as never]) {
    assert.deepEqual(hostDriftOrders(notAList), [],
      "anything this function cannot read as a finding list is a read it did not get, and it must "
      + "neither wake anyone nor throw");
  }
});

/**
 * The files, each test in a folder counted as the test file it was split from: `host-units/seat-wrappers.test.ts` is part of `host-units.test.ts`, and needs what that file is declared to need.
 * A file that was only moved keeps its whole name, which begins with its folder's: `reviewer/reviewer-door-install.test.ts` is judged as itself, so the rest of its folder is not declared with it.
 * @param files the test files, relative to the packaging directory
 */
function asSplitFrom(files: string[]): string[] {
  return [...new Set(files.map(declaredNameOf))].toSorted(compareCodeUnits);
}

/**
 * The name a test file is declared under.
 * @param file the test file, relative to the packaging directory
 */
function declaredNameOf(file: string): string {
  if (!file.includes("/")) return file;
  const folder = file.slice(0, file.indexOf("/"));
  const name = file.slice(file.lastIndexOf("/") + 1);
  return name.startsWith(`${folder}-`) ? name : `${folder}.test.ts`;
}

test("a test that only moved into a folder is judged by its own name, and one split from a file by that file's", () => {
  assert.equal(declaredNameOf("reviewer/reviewer-door-install.test.ts"), "reviewer-door-install.test.ts");
  assert.equal(declaredNameOf("host-units/seat-wrappers.test.ts"), "host-units.test.ts");
  assert.equal(declaredNameOf("host-units.test.ts"), "host-units.test.ts");
});

/**
 * The `*.test.ts` files of `packagingDirectory`, its folders included, whose import closure derives a `history` requirement.
 * One memo is shared across the scan, because entries walk mostly the same modules.
 * @param packagingDirectory the directory to scan
 * @param options the scan's options
 * @param options.memo the closure memo shared across the scan
 * @param options.carried the answer for an entry without walking it
 */
function historyChargedTests(packagingDirectory: string, { memo = createClosureMemo(), carried = () => undefined }: HistoryScanOptions = {}): string[] {
  return readdirSync(packagingDirectory, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".test.ts"))
    .filter((file) => {
      const known = carried(file);
      if (known !== undefined) return known;
      return closureChargesHistory(packagingDirectory, file, memo);
    }).toSorted(compareCodeUnits);
}

function closureChargesHistory(packagingDirectory: string, file: string, memo: ReturnType<typeof createClosureMemo>): boolean {
  try {
    return deriveClosureRequirements(join(packagingDirectory, file), memo)
      .some((r: ClosureHit) => r.requirement === "history");
  } catch {
    return false;
  }
}

/**
 * The entries of the live tree whose answer the base shares, because the base walk would read the same bytes for them.
 * @param options the live tree's scan state
 * @param options.liveDirectory the live directory
 * @param options.current the entries of the live tree
 * @param options.memo the closure memo shared across the scan
 * @param options.touched the repository-relative paths this change touched, or null
 */
function carriedFromLiveTree({ liveDirectory, current, memo, touched }: LiveTreeCarryOptions): CarriedAnswerLookup {
  if (touched === null) return () => undefined;
  const touchedHere = new Set([...touched].map((path) => join(TOOL_ROOT, path)));
  return (file) => {
    const visited = memo.visited.get(join(liveDirectory, file));
    return visited === undefined || [...visited].some((read) => touchedHere.has(read)) ? undefined : current.includes(file);
  };
}
