// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/**
 * #2174: the history-requirement population against the base commit's tree, and `work-gate.ts` loaded by a real node with no `node_modules`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { realpathSync, existsSync, cpSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { TOOL_ROOT, copyToolAndProject, importClosure, toolFile } from "../tool-copy/copied-tool-fixture.ts";
import { judgePin, type Declaration } from "../../lib/test-runs/pin-ratchet.ts";
import { createClosureMemo } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { declaredNameOf, historyChargedTests, carriedFromLiveTree, releaseScanCaches } from "./host-drift-and-history-population.test.support.ts";

/**
 * The test files charged with a `history` requirement, as a ratchet against the base the change merges into (#3232).
 * A file this change adds is declared below with its reason, so two changes that each add one are each judged against their own base.
 */
const DECLARED_HISTORY_POPULATION: Declaration[] = [
  { name: "gh-identity-host-check.e2e.test.ts", reason: "the end-to-end half of `gh-identity-host-check.test.ts`, the same edge" },
  { name: "home-checkout-refusal.e2e.test.ts", reason: "the end-to-end half of `home-checkout-refusal.test.ts`, the same edge" },
  { name: "host-install-atomaut-launcher.e2e.test.ts", reason: "the end-to-end half of `host-install-atomaut-launcher.test.ts`, the same edge" },
  { name: "reviewer-door-install.e2e.test.ts", reason: "the end-to-end half of `reviewer-door-install.test.ts`, the same edge" },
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
  releaseScanCaches(memo);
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

/**
 * The files, each test in a folder counted as the test file it was split from: `host-units/seat-wrappers.test.ts` is part of `host-units.test.ts`, and needs what that file is declared to need.
 * A file that was only moved keeps its whole name, which begins with its folder's: `reviewer/reviewer-door-install.test.ts` is judged as itself, so the rest of its folder is not declared with it.
 * @param files the test files, relative to the packaging directory
 */
function asSplitFrom(files: string[]): string[] {
  return [...new Set(files.map(declaredNameOf))].toSorted(compareCodeUnits);
}
