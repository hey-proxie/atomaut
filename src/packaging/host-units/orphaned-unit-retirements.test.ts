/**
 * Nothing here spawns a program or reaches the network: every reader is injected, and a unit's history is the stand-in that `orphaned-unit-retirements.e2e.test.ts` holds to git.
 */

import "../host-units-project.ts";

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { driftReport } from "../../host-units/host-check/host-check-report.ts";
import type { Finding } from "../../host-units/host-drift-findings-and-notes/index.types.ts";
import { addedOnSomeRef, orphanOrigin, retiredHere } from "../../host-units/host-drift-findings-and-notes/orphan-origin-git.ts";
import { orphanedUnits } from "../../host-units/host-drift-findings-and-notes/orphaned-units-findings.ts";
import { hostUnitsInstall } from "../../host-units/unit-install/unit-install-passes.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { directories, NEVER_SHIPPED_HERE, RETIRED_HERE } from "./host-units-fixture.ts";
import { memoryUnitHistory } from "./unit-history-memory.test.support.ts";

testEach("#1951: a unit the repository RETIRED is ORPHANED, and the message says why it matters", [
  { name: "the unit", check: (f: Finding) => assert.equal(f.unit, "a11ign-fleet-gated-nightly.timer") },
  { name: "the problem", check: (f: Finding) => assert.equal(f.problem, "ORPHANED -- RETIRED HERE") },
  { name: "deleting the file is not enough", check: (f: Finding) => assert.match(f.detail, /does not\s+uninstall it/,
    "the reader must learn that deleting the file was not enough -- that is the whole misconception") },
  { name: "the consequence", check: (f: Finding) => assert.match(f.detail, /both are now firing/,
    "and the consequence, which is worse than an idle leftover: a replacement running beside it") },
  { name: "the remedy", check: (f: Finding) => assert.match(f.detail, /pnpm run host:install` removes it/,
    "and for a unit a commit deliberately deleted, the remedy IS the remedy") },
  { name: "the deletion is the intent", check: (f: Finding) => assert.notEqual(f.removesUnit, true, "this is the branch where deleting it is the intent") },
], (testCase) => {
  const [finding] = orphanedUnits(directories(["a11ign-work-tick.timer"],
    ["a11ign-work-tick.timer", "a11ign-fleet-gated-nightly.timer"], RETIRED_HERE));
  testCase.check(finding);
});

testEach("#1993: a unit NO COMMIT HERE EVER SHIPPED is not a retirement, and must not be offered for deletion", [
  { name: "the problem", check: (f: Finding) => assert.equal(f.problem, "ORPHANED -- NEVER SHIPPED HERE") },
  { name: "the deletion is on the remedy line", check: (f: Finding) => assert.equal(f.removesUnit, true, "which is what puts the DELETION on the remedy line") },
  { name: "the wrong remedy", check: (f: Finding) => assert.match(f.detail, /DO NOT reach for `pnpm run host:install`/,
    "the one remedy this report has is the wrong one here, and saying so is the whole fix") },
  { name: "both exits", check: (f: Finding) => assert.match(f.detail, /ship it under packages\/agent-org\/host\/ or\s+confirm it is dead/,
    "a refusal nobody can follow is a refusal nobody acts on: both exits are named") },
], (testCase) => {
  const [finding] = orphanedUnits(directories([], ["a11ign-board-report.timer"], NEVER_SHIPPED_HERE));
  testCase.check(finding);
});

test("#1993: a history it CANNOT read is UNKNOWN, and falls to the careful branch rather than the tidy one", () => {
  const [finding] = orphanedUnits(directories([], ["a11ign-board-report.timer"],
    (() => { throw new Error("fatal: not a git repository"); }) as never));
  assert.equal(finding.problem, "ORPHANED -- HISTORY UNREADABLE");
  assert.equal(finding.removesUnit, true);
  assert.match(finding.detail, /whether it was ever ours is UNKNOWN/,
    "NOT ASKED and ALL CLEAR must not read the same, which is this repository's most-repeated defect");
});

test("#1993: a SHALLOW clone cannot say `never`, and must not answer as though it could", () => {
  assert.equal(retiredHere("a11ign-gone.timer", { git: shallowHistory }), null,
    "UNKNOWN, not `false` -- NOT ASKED and ANSWERED NO are the substitution this repository keeps "
    + "re-learning");
  assert.equal(retiredHere("a11ign-gone.timer", { git: wholeHistory }), false,
    "POSITIVE CONTROL: on a complete history the same empty log IS evidence, or this branch would make "
    + "the answer `null` for everything and the RETIRED finding unreachable");
});

/**
 * A history that is shallow: asked whether it is whole it says it is not, so an empty log is not evidence.
 *
 * @param commandArguments the git arguments the stub is asked with
 */
const shallowHistory = (commandArguments: string[]) => (commandArguments[0] === "rev-parse" ? "true\n" : "");

/**
 * A complete history: asked whether it is whole it says so, so an empty log is evidence.
 *
 * @param commandArguments the git arguments the stub is asked with
 */
const wholeHistory = (commandArguments: string[]) => (commandArguments[0] === "rev-parse" ? "false\n" : "");

/** The commit that adds the unit on the unmerged ref. */
const SHIPPED_SHA = "d77e47a29d77e47a29d77e47a29d77e47a29d77e";

/**
 * A stub for a whole history with no deletion but an addition on some ref.
 *
 * @param commandArguments the git arguments the stub is asked with
 */
const SHIPPED_ON_A_REF = (commandArguments: string[]) => {
  if (commandArguments[0] === "rev-parse") return "false\n";
  return commandArguments.includes("--all") ? `${SHIPPED_SHA}\n` : "";
};

test("#2013: a unit added by a commit on an unmerged ref is SHIPPED, not a hand-installed mystery", () => {
  const [finding] = orphanedUnits(directories([], ["a11ign-worktree-prune.service"], SHIPPED_ON_A_REF));
  assert.equal(finding.problem, "ORPHANED -- SHIPPED ON AN UNMERGED REF d77e47a29d77",
    "the sha is IN the one-line problem: a reader with three findings needs to know which ref to go to "
    + "without reading three details");
  assert.doesNotMatch(finding.detail, /NO COMMIT ON ANY REF HERE EVER SHIPPED IT/);
  assert.doesNotMatch(finding.detail, /nobody here knows about/,
    "THE DONE-WHEN: the finding must stop telling the reader the remedy would delete something the "
    + "repository has never seen, when the repository has a commit that ships it");
  assert.match(finding.detail, /it is\s+about to be ours/);
  assert.match(finding.detail, /The remedy here is to MERGE/,
    "the remedy is INVERTED, not reworded -- merge the ref, rather than read a journal and decide "
    + "whether it is dead");
  assert.match(finding.detail, /git branch -a --contains d77e47a29d77/,
    "and names the command that turns a sha into the ref carrying it, or `merge that` has no object");
  assert.notEqual(finding.removesUnit, true,
    "`removesUnit` prints `this repository has no record of ever shipping it` on the REMEDY LINE, which "
    + "is the same overstatement one seam out -- sharing the flag would have moved it, not fixed it");
});

test("#2013: it still says DO NOT RUN THE REMEDY -- `host:install` would delete a unit mid-flight", () => {
  const report = driftReport(orphanedUnits(directories([], ["a11ign-worktree-prune.service"], SHIPPED_ON_A_REF)));
  assert.match(report, /DO NOT RUN THE REMEDY YET/);
  assert.match(report, /a11ign-worktree-prune\.service would be DELETED, and commit d77e47a29d77 ships it/);
  assert.match(report, /Merge that ref first/);
  assert.doesNotMatch(report, /no record of ever\n\s+shipping it/,
    "the remedy line is where the careless reader ends up, so it is where the wrong claim did the "
    + "damage -- #1993 put it there deliberately and #2013 is why it needed a third paragraph");
  assert.ok(report.indexOf("DO NOT RUN") < report.indexOf("pnpm run host:install\n"),
    "ABOVE the command, as #1993's own is");
});

test("#2013: a SHALLOW clone cannot say `no ref adds it` either, and `orphanOrigin` keeps the UNKNOWN", () => {
  assert.equal(addedOnSomeRef("a11ign-pending.timer", { git: shallowHistory }), null);
  assert.deepEqual(orphanOrigin("a11ign-pending.timer", { git: shallowHistory }), { state: "unreadable" },
    "and it surfaces as HISTORY UNREADABLE rather than NEVER SHIPPED -- NOT ASKED and ANSWERED NO are "
    + "the substitution this file exists to stop");
  assert.deepEqual(orphanOrigin("a11ign-pending.timer", { git: wholeHistory }), { state: "never" },
    "POSITIVE CONTROL: on a complete history the same empty log IS evidence, or `never` would be "
    + "unreachable and the #1993 finding dead");
});

test("#2013 POSITIVE CONTROL: the two #1993 states are unchanged, and were not weakened to fit", () => {
  const [never] = orphanedUnits(directories([], ["a11ign-board-report.timer"], NEVER_SHIPPED_HERE));
  assert.equal(never.problem, "ORPHANED -- NEVER SHIPPED HERE");
  assert.equal(never.removesUnit, true);
  assert.equal(never.shippedOnRef, undefined);
  const [retired] = orphanedUnits(directories([], ["a11ign-fleet-gated-nightly.timer"], RETIRED_HERE));
  assert.equal(retired.problem, "ORPHANED -- RETIRED HERE");
  assert.equal(retired.shippedOnRef, undefined);
  assert.notEqual(retired.removesUnit, true);
});

test("#1951: ONLY this org's units -- the host runs others and they are not ours to judge", () => {
  assert.deepEqual(orphanedUnits(directories([], ["launchpadlib-cache-clean.timer", "systemd-tmpfiles.service"])), []);
  assert.deepEqual(orphanedUnits(directories([], ["a11ign-gone.timer"])).map((o) => o.unit), ["a11ign-gone.timer"],
    "POSITIVE CONTROL: an a11ign unit in the same position IS reported, so the filter is not just silent");
});

test("#1951: non-unit files in the install directory are not orphans", () => {
  assert.deepEqual(orphanedUnits(directories([], ["a11ign-notes.md", "a11ign-backup.timer.bak"])), [],
    "only .service and .timer are units; a stray file is not something to disable");
});

test("#1951 POSITIVE CONTROL: a host matching the repository has no orphans", () => {
  const units = ["a11ign-work-tick.service", "a11ign-work-tick.timer"];
  assert.deepEqual(orphanedUnits(directories(units, units)), [],
    "this check must be capable of finding nothing, or every run is noise");
});

test("#1951: a missing install directory is not a pile of orphans", () => {
  assert.deepEqual(orphanedUnits({
    shippedDir: "/shipped", installedDir: "/nope",
    readDir: ((d: string) => { if (d === "/nope") throw new Error("ENOENT"); return ["a11ign-x.timer"]; }) as never,
  }), [], "nothing installed means nothing orphaned -- the missing-unit half already reports the absence");
});

test("#1951: the installer REMOVES an orphan, disabling the timer before deleting the file", () => {
  const calls: string[][] = [];
  const removed: string[] = [];
  hostUnitsInstall({
    shippedDir: "/shipped",
    installedDir: "/installed",
    readDir: ((d: string) => (d === "/shipped"
      ? ["a11ign-work-tick.timer"]
      : ["a11ign-work-tick.timer", "a11ign-fleet-gated-nightly.timer", "a11ign-old.service"])) as never,
    systemctl: ((a: string[]) => { calls.push(a); return ""; }) as never,
    git: RETIRED_HERE,
    read: (() => "[Unit]\n") as never,
    write: (() => undefined) as never,
    mkdir: (() => undefined) as never,
    rm: ((path: string) => { removed.push(path); }) as never,
    out: () => undefined,
  });

  assert.deepEqual(removed,
    ["/installed/a11ign-fleet-gated-nightly.timer", "/installed/a11ign-old.service"],
    "both orphans are deleted, and the still-shipped unit is NOT");
  assert.deepEqual(calls.filter((c) => c[0] === "disable"),
    [["disable", "--now", "a11ign-fleet-gated-nightly.timer"]],
    "the orphaned TIMER is disabled --now; the orphaned .service has no timer to disable");

  const reloadAt = calls.findIndex((c) => c[0] === "daemon-reload");
  const disableAt = calls.findIndex((c) => c[0] === "disable");
  assert.ok(disableAt !== -1 && disableAt < reloadAt,
    "removal happens BEFORE daemon-reload, so systemd never re-reads a unit on its way out");
  assert.deepEqual(calls.filter((c) => c[0] === "enable"),
    [["enable", "--now", "a11ign-work-tick.timer"]],
    "and the shipped timer is still enabled afterwards -- removal must not skip the install");
});

const historyDependencies = (history: Parameters<typeof memoryUnitHistory>[0]) => ({ shippedDir: join(temporaryDirectory("host-units-history-"), "packages/agent-org/host"), git: memoryUnitHistory(history) });

test("a deletion decides over an addition: a retired unit that a commit also added is retired, not pending", () => {
  const dependencies = historyDependencies({ deleted: ["a11ign-gone.timer"], added: { "a11ign-gone.timer": "a".repeat(40) } });
  assert.deepEqual(orphanOrigin("a11ign-gone.timer", dependencies), { state: "retired" });
});

test("a unit added only on another ref is found by asking every ref, and a name no commit carried is never shipped", () => {
  const dependencies = historyDependencies({ added: { "a11ign-pending.timer": "b".repeat(40) } });
  assert.deepEqual(orphanOrigin("a11ign-pending.timer", dependencies), { state: "unmerged", sha: "b".repeat(40) });
  assert.deepEqual(orphanOrigin("a11ign-never-existed.timer", dependencies), { state: "never" });
});
