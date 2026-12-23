import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { strandedWork, formatStranded, trackedChanges } from "../../prune-worktrees.ts";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { withRemoved, buildStrandedFixture, statusError } from "./prune-worktrees-fixture.ts";

afterEach(() => forgetActivation());

test("#933: the report names worktrees with MODIFIED TRACKED files and no others", () => {
  const root = buildStrandedFixture();
  withRemoved([root], () => {
    const { examined, stranded } = strandedWork(root);
    assert.equal(examined, 3,
      `expected the three linked worktrees and NOT the primary, examined ${examined}`);
    const named = stranded.map((w) => w.branch).sort();
    assert.deepEqual(named, ["agent/live", "dispatcher/retired"],
      "the untracked-only worktree must NOT appear — it is the 31-of-58 noise this report exists to drop");
  });
});

test("#933 MUTATION TARGET: dropping the tracked-file filter floods the noise back in", () => {
  const root = buildStrandedFixture();
  withRemoved([root], () => {
    const tracked = strandedWork(root).stranded.map((w) => w.branch).sort();
    const anyUncommitted = ["agent/live", "agent/noise", "dispatcher/retired"];
    assert.deepEqual(tracked, ["agent/live", "dispatcher/retired"]);
    assert.notDeepEqual(tracked, anyUncommitted,
      "if these ever match, the predicate is counting untracked files and the narrowing is gone");
  });
});

test("#933: each entry carries the branch, the line counts, the commits ahead, and the retired mark", () => {
  const root = buildStrandedFixture();
  withRemoved([root], () => {
    const byBranch = new Map(strandedWork(root).stranded.map((w) => [w.branch, w]));

    const live = byBranch.get("agent/live");
    assert.ok(live);
    assert.equal(live.files, 1);
    assert.equal(live.insertions, 1, "the line counts, so a reader can tell 1 line from 45");
    assert.equal(live.commitsAhead, 0,
      "a branch at main's tip: the uncommitted change is ALL the work there is");
    assert.equal(live.retiredSession, false, "`agent/` is the live prefix and must not be marked");

    const retired = byBranch.get("dispatcher/retired");
    assert.ok(retired);
    assert.equal(retired.commitsAhead, 1,
      "COMMITS AHEAD, not merely `merged` — a branch cut from main minutes ago reads `merged` identically "
      + "to one whose commits landed a week ago, and calling the first a leftover tells a reader to "
      + "discard a live working directory. The count separates them and the boolean cannot");
    assert.equal(retired.retiredSession, true, "`dispatcher/` no longer runs — nobody to ask");
  });
});

test("#933: the report states its EXAMINED COUNT, so a zero means something", () => {
  const root = buildStrandedFixture();
  withRemoved([root], () => {
    const text = formatStranded(strandedWork(root));
    assert.match(text, /^\d+ worktree\(s\) examined, \d+ carry uncommitted TRACKED changes/);
    assert.match(text, /NOTHING HAS BEEN REMOVED/, "and says so, because the prune beside it does remove");
    assert.match(text, /BRANCH PREFIX NAMES A RETIRED SESSION/, "the case with nobody to ask is called out");
    const empty = formatStranded({ examined: 12, stranded: [], unreadable: [] });
    assert.match(empty, /12 worktree\(s\) examined, 0 carry/,
      "and a clean host still reports what it walked — otherwise 'nothing found' and 'nothing looked at' "
      + "are the same line");
  });
});

test("#933: the report NEVER removes — asserted on the injected runner's argv", () => {
  const root = buildStrandedFixture();
  const spawned: string[][] = [];
  withRemoved([root], () => {
    const run = (cmd: string, args: string[], opts?: { cwd?: string }) => {
      spawned.push([cmd, ...args]);
      return execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" });
    };
    strandedWork(root, { run });
    assert.ok(spawned.length > 0, "this must not pass by having spawned nothing at all");
    const destructive = spawned.filter(([, ...a]) =>
      a.includes("remove") || a.includes("prune") || a.includes("clean") || a.includes("checkout"));
    assert.deepEqual(destructive, [],
      "a read-only report may run `worktree list`, `status`, `diff` and `rev-list` and nothing else");
  });
});

test("#933: a worktree that CANNOT BE READ is counted and named, never dropped as clean", () => {
  const root = buildStrandedFixture();
  const gone = join(root, "wt-does-not-exist");
  withRemoved([root], () => {
    assert.equal(trackedChanges(gone), "unknown",
      "a path that is not a readable worktree is `unknown`, never `{ files: 0 }`");
    const read = strandedWork(root, {
      run: (cmd: string, args: string[], opts?: { cwd?: string }) => (args[0] === "worktree"
        ? `${execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" })}\nworktree ${gone}\n`
        : execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" })),
    });
    assert.deepEqual(read.unreadable, [gone], "named, so somebody can go and look at it");
    assert.ok(!read.stranded.some((w) => w.path === gone), "and not counted among the stranded");
    assert.match(formatStranded(read), /COULD NOT BE READ/,
      "and the head line says so, because 'M carry changes' out of N is false if one of the N was skipped");
  });
});

test("#1058: a merge status nobody could read is NOT rendered as 'not an ancestor'", () => {
  const root = buildStrandedFixture();
  withRemoved([root], () => {
    const run = (cmd: string, args: string[], opts?: { cwd?: string }) => {
      if (args[0] === "merge-base") { throw statusError("cannot ask"); }
      return execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" });
    };
    const read = strandedWork(root, { run });
    assert.ok(read.stranded.length > 0, "this must not pass by having found nothing to report on");
    for (const worktree of read.stranded.filter((x) => x.branch !== null)) {
      assert.equal(worktree.onMain, "unknown",
        "an unreadable merge status is `unknown`, never `false` — `=== \"merged\"` is the collapse");
    }
    assert.doesNotMatch(formatStranded(read), /is not an ancestor of it/,
      "and the line must not make a positive claim about ancestry it could not establish");
  });
});
