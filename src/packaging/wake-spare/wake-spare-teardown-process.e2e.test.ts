// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` here is a stub on PATH; nothing imported reaches the real one
/**
 * #2323, THE TWO THINGS ONLY REAL PROCESSES SHOW: the `wake` entry registers what it spawns, and a spare's worktrees are read from git.
 * The teardown's decisions are unit-tested in `wake-spare-teardown.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { spareWorktrees } from "../../wake/ci-class-and-spares.ts";
import { sparePathsFrom } from "../../wake/session-endings.ts";
import { PRIMARY_CHECKOUT } from "../../wake/fyi-queue.ts";
import { STUB_STARTED_PANE } from "../started-programs/started-pane.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import type { TemporaryDirectoryBody } from "../index.types.ts";

/**
 * Runs `body` in a new temporary folder, which is removed after it, even when `body` throws.
 * @param prefix the start of the folder's name
 * @param body what runs in the folder
 * @param body.directory the folder's path
 */
function inTemporaryDirectory(prefix: string, body: TemporaryDirectoryBody): void {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  try {
    body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}


/**
 * The `wake` entry, run as a process, because it must register what it spawns, which no injected seam reaches.
 * A spawn claims its row before it opens a pane, so the test stubs `git` and `node` under `--worktrees-dir`, which keeps the run from creating `role-worker-4` beside the real checkout.
 * The claim's `git fetch` runs in the primary checkout, which a CI runner does not have, so the test creates it rather than pass on a host that has one; the pane opens in the worktree the claim made.
 */
const WAKE_ENTRY = fileURLToPath(new URL("../../commands/wake-cli.ts", import.meta.url));
/** The mode of the stub commands: the entry invokes `herdr` and `gh` as commands, so the stubs have to be runnable. */
const STUB_MODE = 0o755;

const ROW_ORDER = {
  session: "engineers",
  cause: "ready-row-unclaimed",
  causeKey: "engineers/ready-row-unclaimed/2131",
  prompt: "Ready row #2131 is unclaimed. Claim it with `--session=<you>`.",
};
test("#2323 THE WAKE ENTRY: a spawn is REGISTERED, so the teardown can tell a first turn from a finished one", () => {
  inTemporaryDirectory("wake-spawn-reg-", (directory) => {
    const ledger = join(directory, "wake-ledger");
    mkdirSync(join(directory, "repos", basename(PRIMARY_CHECKOUT)), { recursive: true });
    const herdrLog = join(directory, "herdr-calls");
    writeFileSync(join(directory, "herdr"), "#!/bin/sh\necho \"$*\" >> " + herdrLog + "\ncase \"$*\" in\n  *'workspace list') printf '%s' '{\"result\":{\"workspaces\":[]}}' ;;\n"
      + "  *'workspace create'*) printf '%s' '{\"result\":{\"root_pane\":{\"pane_id\":\"wB:p1\"},\"workspace\":{\"workspace_id\":\"wB\"}}}' ;;\n"
      + STUB_STARTED_PANE
      + "  *) : ;;\nesac\n");
    chmodSync(join(directory, "herdr"), STUB_MODE);
    writeFileSync(join(directory, "gh"), "#!/bin/sh\nprintf '%s' '[]'\n");
    chmodSync(join(directory, "gh"), STUB_MODE);
    const fetchedIn = join(directory, "git-fetch-cwd");
    writeFileSync(join(directory, "git"), "#!/bin/sh\ncase \"$1\" in\n  fetch) pwd >> " + fetchedIn + " ;;\n  worktree) mkdir -p \"$4\" ;;\n  *) : ;;\nesac\n");
    writeFileSync(join(directory, "node"), "#!/bin/sh\nmkdir -p ../wt-2131\necho 'STARTED -- #2131 fixture'\n");
    chmodSync(join(directory, "git"), STUB_MODE);
    chmodSync(join(directory, "node"), STUB_MODE);
    const ran = spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${ledger}`, "--roster=worker-4",
      `--worktrees-dir=${join(directory, "repos")}`], {
      input: `${JSON.stringify(ROW_ORDER)}\n`, encoding: "utf8",
      env: { ...process.env, HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: `${directory}:${process.env.PATH ?? ""}`, A11Y_HOST_LOAD: "0", GH_CONFIG_DIR: "" } });
    assert.match(ran.stdout, /WOKE worker-4 <- engineers\/ready-row-unclaimed\/2131 \(STARTED sonnet\/high\)/, ran.stderr);
    assert.equal(readFileSync(fetchedIn, "utf8").trim(), join(directory, "repos", basename(PRIMARY_CHECKOUT)));
    assert.match(readFileSync(herdrLog, "utf8"), new RegExp(`workspace create .*--cwd ${join(directory, "repos", "wt-2131")}( |$)`, "m"));
    const registry = JSON.parse(readFileSync(sparePathsFrom(ledger).registry, "utf8"));
    assert.deepEqual(Object.keys(registry), ["worker-4"]);
    assert.deepEqual(registry["worker-4"].rows, []);
  });
});

/**
 * Runs git with the sandboxed environment in `cwd`, and returns what it produced.
 * @param cwd the folder git runs in
 * @param arguments_ the arguments git is given
 */
const git = (cwd: string, ...arguments_: string[]) => spawnSync("git", arguments_, { cwd, encoding: "utf8", env: sandboxGitEnvironment() });

test("#2323: spareWorktrees reads the tree the ROLE made for the ROW from git -- stamped, named, merged and clean", () => {
  inTemporaryDirectory("wake-trees-", (directory) => {
    const repository = join(directory, "repo");
    git(directory, "init", "-q", repository);
    writeFileSync(join(repository, ".gitignore"), ".a11y-owner\n");
    git(repository, "add", ".");
    git(repository, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "one");
    git(repository, "update-ref", "refs/remotes/origin/main", "HEAD");
    const make = (row: number, owner: string) => {
      const path = join(directory, `wt-${row}`);
      git(repository, "worktree", "add", "-q", "-b", `agent/thing-${row}`, path);
      writeFileSync(join(path, ".a11y-owner"), `${owner}\n`);
      return path;
    };
    const mine = make(7001, "worker-4");
    make(7002, "worker-5");
    make(7003, "worker-4");

    const found = spareWorktrees({ role: "worker-4", rows: [7001], repoRoot: repository });
    assert.deepEqual(found.map((t) => [t.path.replace(/^\/private/, ""), t.clean, t.merge]),
      [[mine.replace(/^\/private/, ""), true, "merged"]], "only this role's tree for this row, and never the primary");

    writeFileSync(join(mine, "scratch.txt"), "uncommitted\n");
    assert.equal(spareWorktrees({ role: "worker-4", rows: [7001], repoRoot: repository })[0].clean, false);
    git(mine, "add", "scratch.txt");
    git(mine, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "ahead");
    assert.equal(spareWorktrees({ role: "worker-4", rows: [7001], repoRoot: repository })[0].merge, "not-merged",
      "a commit origin/main lacks is work left behind, not a clean cycle");
    assert.deepEqual(spareWorktrees({ role: "worker-4", rows: [9999], repoRoot: repository }), [],
      "no row of this instance's names a tree: nothing was left");
  });
});
