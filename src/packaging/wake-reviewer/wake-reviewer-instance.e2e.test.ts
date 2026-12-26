// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh`, `herdr` and the entry's `git` are stubs on PATH, and the real git works in a temporary repository made here
/**
 * The cases of `wake-reviewer-instance.test.ts` (which says what is pinned) that are about programs: the review checkout with real git, and the wake entry as the tick starts it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, writeFileSync, chmodSync, existsSync, mkdirSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { prepareReviewCheckout, removeReviewCheckout, reviewerPathsFrom } from "../../wake/reviewer-tokens-and-checkouts.ts";
import { sparePathsFrom } from "../../wake/session-endings.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { STUB_STARTED_PANE } from "../started-programs/started-pane.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import { STUB_MODE, TICK_ENTRY, reviewOrder, writeGitStub } from "../../wake-reviewer-instance/reviewer-instance-fixture.ts";
import type { RefusalReading } from "./wake-reviewer-instance.types.ts";

test("#2401 (7e): the checkout is REAL git, not only a fake -- fetched from `refs/pull/<n>/head`, re-pointed on a push, "
  + "removed with its ref", () => {
  assertRealGitCheckout(temporaryDirectory("wake-rv-real-git-"));
});

function assertRealGitCheckout(directory: string) {
  const git = (cwd: string, ...arguments_: string[]) => {
    const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...arguments_],
      { cwd, encoding: "utf8", env: sandboxGitEnvironment() });
    assert.equal(result.status, 0, `git ${arguments_.join(" ")}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const origin = join(directory, "origin");
  mkdirSync(origin);
  git(origin, "init", "-q", "-b", "main");
  writeFileSync(join(origin, "a.txt"), "one\n");
  mkdirSync(join(origin, "packages", "a"), { recursive: true });
  writeFileSync(join(origin, "packages", "a", "index.js"), "// package a\n");
  writeFileSync(join(origin, "packages", "a", "package.json"), JSON.stringify({ name: "@a11ign/a" }));
  git(origin, "add", "."); git(origin, "commit", "-q", "-m", "one");
  const first = git(origin, "rev-parse", "HEAD");
  git(origin, "update-ref", "refs/pull/7/head", first);
  const primary = join(directory, "primary");
  git(directory, "clone", "-q", origin, primary);
  mkdirSync(join(primary, "node_modules", "left-pad"), { recursive: true });
  const root = join(directory, "reviews");

  const one = prepareReviewCheckout({ pr: 7, session: "reviewer-7", root, repoRoot: primary });
  assert.deepEqual(one, { path: join(root, "reviewer-7"), head: first }, JSON.stringify(one));
  assert.equal(readFileSync(join(root, "reviewer-7", "a.txt"), "utf8"), "one\n");
  const modules = join(root, "reviewer-7", "node_modules");
  assert.equal(realpathSync(join(modules, "left-pad")), realpathSync(join(primary, "node_modules", "left-pad")),
    "a third-party package resolves to the tick's checkout, with no install");
  assert.equal(realpathSync(join(modules, "@a11ign", "a")), realpathSync(join(root, "reviewer-7", "packages", "a")),
    "and an `@a11ign/*` one to THIS tree, never to the primary's source");

  writeFileSync(join(origin, "a.txt"), "two\n");
  git(origin, "commit", "-aq", "-m", "two");
  const second = git(origin, "rev-parse", "HEAD");
  git(origin, "update-ref", "refs/pull/7/head", second);
  const two = prepareReviewCheckout({ pr: 7, session: "reviewer-7", root, repoRoot: primary });
  assert.deepEqual(two, { path: join(root, "reviewer-7"), head: second }, "the SAME path, at the new head");
  assert.equal(readFileSync(join(root, "reviewer-7", "a.txt"), "utf8"), "two\n");

  git(primary, "update-ref", "refs/review/pr-7-base", second);
  assert.equal(removeReviewCheckout({ pr: 7, session: "reviewer-7", root, repoRoot: primary }), null);
  assert.equal(existsSync(join(root, "reviewer-7")), false, "the tree is gone");
  assert.equal(git(primary, "worktree", "list", "--porcelain").includes("reviewer-7"), false, "and so is its metadata");
  assert.equal(spawnSync("git", ["-C", primary, "rev-parse", "--verify", "-q", "refs/review/pr-7"], { env: sandboxGitEnvironment() }).status, 1, "and its ref");
  assert.equal(spawnSync("git", ["-C", primary, "rev-parse", "--verify", "-q", "refs/review/pr-7-base"], { env: sandboxGitEnvironment() }).status, 1, "and its base's ref (A11-375)");
  const gone = prepareReviewCheckout({ pr: 404, session: "reviewer-404", root, repoRoot: primary });
  assert.match(String((gone as RefusalReading).refusal), /no review checkout for PR #404/, "a pull request with no head is refused");
}

/** The real tick links the review tree's dependencies from ITS checkout's `node_modules`, so this subtest needs a checkout that has them installed. The acceptance fixture is a project tree with none, and its checkout is what the spawned tick reads, so it skips there. */
const SKIP_NO_INSTALLED_DEPENDENCIES = existsSync(join(HOME_CHECKOUT, "node_modules")) ? false
  : "the tick's checkout (the fixture project in the acceptance run) has no node_modules, so the review tree has no dependencies to link from it";

test("#2401 THE WAKE ENTRY: a started reviewer instance is REGISTERED with its start time, in a file of its own", { skip: SKIP_NO_INSTALLED_DEPENDENCIES }, () => {
  assertStartRegistersInOwnFile(temporaryDirectory("wake-rv-reg-"));
});

function assertStartRegistersInOwnFile(directory: string) {
  const ledger = join(directory, "wake-ledger");
  writeFileSync(join(directory, "herdr"), "#!/bin/sh\necho \"$*\" >> " + join(directory, "herdr-calls")
    + "\ncase \"$*\" in\n  *'workspace list') printf '%s' '{\"result\":{\"workspaces\":[]}}' ;;\n"
    + "  *'workspace create'*) printf '%s' '{\"result\":{\"root_pane\":{\"pane_id\":\"wB:p1\"},\"workspace\":{\"workspace_id\":\"wB\"}}}' ;;\n"
    + STUB_STARTED_PANE
    + "  *) : ;;\nesac\n");
  chmodSync(join(directory, "herdr"), STUB_MODE);
  writeFileSync(join(directory, "gh"), "#!/bin/sh\nprintf '%s' '[]'\n");
  chmodSync(join(directory, "gh"), STUB_MODE);
  writeGitStub(directory);
  const before = Date.now();
  const ran = spawnSync(process.execPath, [TICK_ENTRY.replace("work-tick.ts", "commands/wake-cli.ts"), `--ledger=${ledger}`,
    "--roster=worker-4"], { input: `${JSON.stringify(reviewOrder(2398))}\n`, encoding: "utf8",
    env: { ...process.env, HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: `${directory}:${process.env.PATH ?? ""}`, A11Y_MEMINFO_PATH: idleMeminfo(directory) } });
  assert.match(ran.stdout, /WOKE reviewer-2398 <- reviewer-2398\/draft-awaiting-verdict\/pr-2398\/abc12345 \(STARTED gpt-5\.6-luna\/medium\)/, ran.stderr);
  const registry = JSON.parse(readFileSync(reviewerPathsFrom(ledger).registry, "utf8"));
  assert.deepEqual(Object.keys(registry), ["reviewer-2398"]);
  assert.ok(registry["reviewer-2398"].spawnedAt >= before, "stamped at the start, which the detector compares to `last_refresh`");
  assert.equal(existsSync(sparePathsFrom(ledger).registry), false, "the engineer registry is untouched");
  const tree = join(directory, "reviews", "reviewer-2398");
  assert.equal(existsSync(tree), true, "the checkout the order names exists");
  assert.match(readFileSync(join(directory, "herdr-calls"), "utf8"), new RegExp(`workspace create .*--cwd ${tree}`),
    "and the workspace was opened in it");
  assert.match(readFileSync(join(directory, "herdr-calls"), "utf8"), new RegExp(String.raw`--env A11Y_REVIEWER_SESSION=reviewer-2398 --env npm_config_cache=${tree}/node_modules/\.cache/npm`),
    "with its own name and a cache it can write, from the real entry");
  assert.equal(realpathSync(join(tree, "node_modules", "@a11ign", "a")), realpathSync(join(tree, "packages", "a")),
    "and the tree's dependencies were linked in BEFORE the pane opened, by the real entry");
  assert.match(readFileSync(join(directory, "git-calls"), "utf8"), /fetch --quiet origin \+refs\/pull\/2398\/head:refs\/review\/pr-2398/);
}

/**
 * A `/proc/meminfo` for an idle host, for a test that drives the wake ENTRY and is not about memory.
 * The memory gate reads the host unless it is told a file, so a test that is not about memory is handed this one.
 * @param directory the directory the file is written into
 */
function idleMeminfo(directory: string) {
  const path = join(directory, "meminfo");
  writeFileSync(path, "MemTotal:       31594708 kB\nMemAvailable:   23830268 kB\n");
  return path;
}
