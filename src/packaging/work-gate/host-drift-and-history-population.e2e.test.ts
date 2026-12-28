/**
 * #2174: the history-requirement population against the base commit's tree.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { type Declaration, judgePin } from "../../lib/test-runs/pin-ratchet.ts";
import { TOOL_ROOT } from "../tool-copy/copied-tool-fixture.ts";
import { carriedFromLiveTree, declaredNameOf, historyChargedTests, scanLiveTree } from "./host-drift-and-history-population.test.support.ts";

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
  { name: "prune-tmp.test.ts", reason: "the tests of `prune-tmp/`, whose `janitor-fixture.ts` imports `host-units.ts`, the same edge `host-units.test.ts` has" },
  { name: "prune-temporary-janitor.e2e.test.ts", reason: "its fixture `prune-tmp/janitor-fixture.ts` imports `host-units.ts`, the same edge `host-units.test.ts` has; the scan reads `src/packaging` only, and this file was in `src/` before" },
  { name: "prune-temporary-janitor.test.ts", reason: "its fixture `prune-tmp/janitor-fixture.ts` imports `host-units.ts`, the same edge `host-units.test.ts` has; the scan reads `src/packaging` only, and this file was in `src/` before" },
  { name: "prune-temporary.test.ts", reason: "its folder holds the tests split from `src/packaging/prune-temporary/prune-temporary-janitor.test.ts`, which import `host-units.ts` for the shipped timer, the same edge `host-units.test.ts` has" },
  { name: "reviewer-door-install.test.ts", reason: "#3316: imports `host-units.ts` for `hostUnitDrift` and the door install, the same edge `host-units.test.ts` has; its pull request declares `History: full`" },
  { name: "seat-orders.test.ts", reason: "its folder holds `persistent-seat-running.test.ts`, which was declared under its own name (above) while it was in `src/packaging`" },
  { name: "work-gate-a11ign-readers.test.ts", reason: "#1602: imports `host-units.ts` for `shippedUnits` (#1941's units test), the same edge `host-units.test.ts` has; its pull request declares `History: full`" },
  { name: "work-gate.test.ts", reason: "work-gate.test.ts: it spawns the gate and reads commit history" },
];

test("#2174: no test file joins the history-requirement population without a declaration", () => {
  const liveDirectory = fileURLToPath(new URL("../", import.meta.url));
  const { current, memo } = scanLiveTree(liveDirectory);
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

/**
 * The files, each test in a folder counted as the test file it was split from: `host-units/seat-wrappers.test.ts` is part of `host-units.test.ts`, and needs what that file is declared to need.
 * A file that was only moved keeps its whole name, which begins with its folder's: `reviewer/reviewer-door-install.test.ts` is judged as itself, so the rest of its folder is not declared with it.
 * @param files the test files, relative to the packaging directory
 */
function asSplitFrom(files: string[]): string[] {
  return [...new Set(files.map(declaredNameOf))].toSorted(compareCodeUnits);
}
