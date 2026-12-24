// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import "../host-units-project.ts";
import { dirs, RETIRED_HERE, NEVER_SHIPPED_HERE } from "./host-units-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { type Finding, orphanedUnits, retiredHere, addedOnSomeRef, orphanOrigin } from "../../host-units/host-drift-findings-and-notes.ts";
import { driftReport, hostUnitsInstall } from "../../host-units.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";

/**
 * A real repository built in a temp directory: one commit ships two units and the next deletes one, plus a branch `main` has not merged that adds a third. It is built here because a history's depth is whoever cloned it, so only commits made here are a fixture. The unmerged branch sits on the same history as the retirement on purpose, so the precedence between "deleted" and "added on a ref" is exercised, and the unmerged unit must be absent from `main`'s tree or it is not an orphan.
 */
const repoWithARetirement = () => {
  const dir = tmpDir("host-units-retirement-");
  const git = (args: string[]) =>
    String(execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: sandboxGitEnv() }));
  const host = join(dir, "packages/agent-org/host");
  mkdirSync(host, { recursive: true });
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "fixture@example.invalid"]);
  git(["config", "user.name", "fixture"]);
  writeFileSync(join(host, "a11ign-gone.timer"), "[Timer]\nOnCalendar=daily\n");
  writeFileSync(join(host, "a11ign-stays.timer"), "[Timer]\nOnCalendar=daily\n");
  git(["add", "-A"]);
  git(["commit", "-qm", "ship both units"]);
  rmSync(join(host, "a11ign-gone.timer"));
  git(["add", "-A"]);
  git(["commit", "-qm", "retire one of them"]);
  git(["switch", "-qc", "pending"]);
  writeFileSync(join(host, "a11ign-pending.timer"), "[Timer]\nOnCalendar=daily\n");
  git(["add", "-A"]);
  git(["commit", "-qm", "ship a unit on a branch"]);
  const pendingSha = git(["rev-parse", "HEAD"]).trim();
  git(["switch", "-q", "main"]);
  return { dir, git, pendingSha };
};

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
  const [finding] = orphanedUnits(dirs(["a11ign-work-tick.timer"],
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
  const [finding] = orphanedUnits(dirs([], ["a11ign-board-report.timer"], NEVER_SHIPPED_HERE));
  testCase.check(finding);
});

test("#1993: a history it CANNOT read is UNKNOWN, and falls to the careful branch rather than the tidy one", () => {
  const [finding] = orphanedUnits(dirs([], ["a11ign-board-report.timer"],
    (() => { throw new Error("fatal: not a git repository"); }) as never));
  assert.equal(finding.problem, "ORPHANED -- HISTORY UNREADABLE");
  assert.equal(finding.removesUnit, true);
  assert.match(finding.detail, /whether it was ever ours is UNKNOWN/,
    "NOT ASKED and ALL CLEAR must not read the same, which is this repository's most-repeated defect");
});

const inRetirementRepo = (body: (repo: ReturnType<typeof repoWithARetirement>) => void): void => {
  const repo = repoWithARetirement();
  try {
    body(repo);
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
};

test("#1993: `retiredHere` reads a real deletion out of a real history, through the real argv", () => {
  inRetirementRepo(({ dir, git }) => {
    const deps = { shippedDir: join(dir, "packages/agent-org/host"), git };
    assert.equal(retiredHere("a11ign-gone.timer", deps), true,
      "a commit deleted it, so `--diff-filter=D` finds that commit -- and a stub could not have caught a "
      + "wrong flag or a path form git rejects, which is why this one runs the real thing");
    assert.equal(retiredHere("a11ign-stays.timer", deps), false,
      "POSITIVE CONTROL: a file still in the tree answers false, not true -- the filter is not matching "
      + "every commit that touched the path");
    assert.equal(retiredHere("a11ign-never-existed.timer", deps), false,
      "and a name no commit ever carried answers false, not null: the question was asked and answered, "
      + "which is a different thing from being unanswerable");
  });
});

test("#1993: a SHALLOW clone cannot say `never`, and must not answer as though it could", () => {
  const shallow = (args: string[]) => (args[0] === "rev-parse" ? "true\n" : "");
  assert.equal(retiredHere("a11ign-gone.timer", { git: shallow }), null,
    "UNKNOWN, not `false` -- NOT ASKED and ANSWERED NO are the substitution this repository keeps "
    + "re-learning");
  const whole = (args: string[]) => (args[0] === "rev-parse" ? "false\n" : "");
  assert.equal(retiredHere("a11ign-gone.timer", { git: whole }), false,
    "POSITIVE CONTROL: on a complete history the same empty log IS evidence, or this branch would make "
    + "the answer `null` for everything and the RETIRED finding unreachable");
});

/**
 * A stub for a whole history with no deletion but an addition on some ref.
 *
 * @param sha the commit that adds the unit on the unmerged ref
 */
const SHIPPED_ON_A_REF = (sha = "d77e47a29d77e47a29d77e47a29d77e47a29d77e") => (args: string[]) => {
  if (args[0] === "rev-parse") return "false\n";
  return args.includes("--all") ? `${sha}\n` : "";
};

test("#2013: a unit added by a commit on an unmerged ref is SHIPPED, not a hand-installed mystery", () => {
  const [finding] = orphanedUnits(dirs([], ["a11ign-worktree-prune.service"], SHIPPED_ON_A_REF()));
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
  const report = driftReport(orphanedUnits(dirs([], ["a11ign-worktree-prune.service"], SHIPPED_ON_A_REF())));
  assert.match(report, /DO NOT RUN THE REMEDY YET/);
  assert.match(report, /a11ign-worktree-prune\.service would be DELETED, and commit d77e47a29d77 ships it/);
  assert.match(report, /Merge that ref first/);
  assert.doesNotMatch(report, /no record of ever\n\s+shipping it/,
    "the remedy line is where the careless reader ends up, so it is where the wrong claim did the "
    + "damage -- #1993 put it there deliberately and #2013 is why it needed a third paragraph");
  assert.ok(report.indexOf("DO NOT RUN") < report.indexOf("pnpm run host:install\n"),
    "ABOVE the command, as #1993's own is");
});

test("#2013: `addedOnSomeRef` reads a real unmerged branch out of a real history, through the real argv", () => {
  inRetirementRepo(({ dir, git, pendingSha }) => {
    const deps = { shippedDir: join(dir, "packages/agent-org/host"), git };
    assert.equal(addedOnSomeRef("a11ign-pending.timer", deps), pendingSha,
      "the unit is absent from main's tree and added by a commit only `pending` reaches -- so HEAD's own "
      + "log, which is what `retiredHere` asks, is the one history that CANNOT answer this");
    assert.equal(addedOnSomeRef("a11ign-never-existed.timer", deps), "",
      "POSITIVE CONTROL: a name no commit ever carried answers `` and not a sha, so `--all` is not "
      + "matching every commit in the repository");
    assert.equal(addedOnSomeRef("a11ign-stays.timer", deps), git(["rev-list", "--max-parents=0", "HEAD"]).trim(),
      "and a unit still in the tree names the commit that ADDED it, not the tip -- `--diff-filter=A` is "
      + "doing the work rather than the pathspec alone");
  });
});

test("#2013: DELETION DECIDES -- a retired unit was also ADDED once, and must not read as pending", () => {
  inRetirementRepo(({ dir, git, pendingSha }) => {
    const deps = { shippedDir: join(dir, "packages/agent-org/host"), git };
    assert.notEqual(addedOnSomeRef("a11ign-gone.timer", deps), "",
      "THE CONFOUND ITSELF, asserted rather than assumed: some commit DOES add the retired unit, so the "
      + "two questions really are both true here and the precedence really is being exercised");
    assert.deepEqual(orphanOrigin("a11ign-gone.timer", deps), { state: "retired" });
    assert.deepEqual(orphanOrigin("a11ign-pending.timer", deps), { state: "unmerged", sha: pendingSha });
    assert.deepEqual(orphanOrigin("a11ign-never-existed.timer", deps), { state: "never" });
  });
});

test("#2013: a SHALLOW clone cannot say `no ref adds it` either, and `orphanOrigin` keeps the UNKNOWN", () => {
  const shallow = (args: string[]) => (args[0] === "rev-parse" ? "true\n" : "");
  assert.equal(addedOnSomeRef("a11ign-pending.timer", { git: shallow }), null);
  assert.deepEqual(orphanOrigin("a11ign-pending.timer", { git: shallow }), { state: "unreadable" },
    "and it surfaces as HISTORY UNREADABLE rather than NEVER SHIPPED -- NOT ASKED and ANSWERED NO are "
    + "the substitution this file exists to stop");
  const whole = (args: string[]) => (args[0] === "rev-parse" ? "false\n" : "");
  assert.deepEqual(orphanOrigin("a11ign-pending.timer", { git: whole }), { state: "never" },
    "POSITIVE CONTROL: on a complete history the same empty log IS evidence, or `never` would be "
    + "unreachable and the #1993 finding dead");
});

test("#2013 POSITIVE CONTROL: the two #1993 states are unchanged, and were not weakened to fit", () => {
  const [never] = orphanedUnits(dirs([], ["a11ign-board-report.timer"], NEVER_SHIPPED_HERE));
  assert.equal(never.problem, "ORPHANED -- NEVER SHIPPED HERE");
  assert.equal(never.removesUnit, true);
  assert.equal(never.shippedOnRef, undefined);
  const [retired] = orphanedUnits(dirs([], ["a11ign-fleet-gated-nightly.timer"], RETIRED_HERE));
  assert.equal(retired.problem, "ORPHANED -- RETIRED HERE");
  assert.equal(retired.shippedOnRef, undefined);
  assert.notEqual(retired.removesUnit, true);
});

test("#1951: ONLY this org's units -- the host runs others and they are not ours to judge", () => {
  assert.deepEqual(orphanedUnits(dirs([], ["launchpadlib-cache-clean.timer", "systemd-tmpfiles.service"])), []);
  assert.deepEqual(orphanedUnits(dirs([], ["a11ign-gone.timer"])).map((o) => o.unit), ["a11ign-gone.timer"],
    "POSITIVE CONTROL: an a11ign unit in the same position IS reported, so the filter is not just silent");
});

test("#1951: non-unit files in the install directory are not orphans", () => {
  assert.deepEqual(orphanedUnits(dirs([], ["a11ign-notes.md", "a11ign-backup.timer.bak"])), [],
    "only .service and .timer are units; a stray file is not something to disable");
});

test("#1951 POSITIVE CONTROL: a host matching the repository has no orphans", () => {
  const units = ["a11ign-work-tick.service", "a11ign-work-tick.timer"];
  assert.deepEqual(orphanedUnits(dirs(units, units)), [],
    "this check must be capable of finding nothing, or every run is noise");
});

test("#1951: a missing install directory is not a pile of orphans", () => {
  assert.deepEqual(orphanedUnits({
    shippedDir: "/shipped", installedDir: "/nope",
    readDir: ((d: string) => { if (String(d) === "/nope") throw new Error("ENOENT"); return ["a11ign-x.timer"]; }) as never,
  }), [], "nothing installed means nothing orphaned -- the missing-unit half already reports the absence");
});

test("#1951: the installer REMOVES an orphan, disabling the timer before deleting the file", () => {
  const calls: string[][] = [];
  const removed: string[] = [];
  hostUnitsInstall({
    shippedDir: "/shipped",
    installedDir: "/installed",
    readDir: ((d: string) => (String(d) === "/shipped"
      ? ["a11ign-work-tick.timer"]
      : ["a11ign-work-tick.timer", "a11ign-fleet-gated-nightly.timer", "a11ign-old.service"])) as never,
    systemctl: ((a: string[]) => { calls.push(a); return ""; }) as never,
    git: RETIRED_HERE,
    read: (() => "[Unit]\n") as never,
    write: (() => undefined) as never,
    mkdir: (() => undefined) as never,
    rm: ((path: string) => { removed.push(String(path)); }) as never,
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
  assert.ok(disableAt >= 0 && disableAt < reloadAt,
    "removal happens BEFORE daemon-reload, so systemd never re-reads a unit on its way out");
  assert.deepEqual(calls.filter((c) => c[0] === "enable"),
    [["enable", "--now", "a11ign-work-tick.timer"]],
    "and the shipped timer is still enabled afterwards -- removal must not skip the install");
});
