/**
 * module: the contract of the pool tests' git stand-in. ONE list of commands, asked of real git in one built repository and of the stand-in holding the same
 * repository as data, so the stand-in cannot drift from git.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";
import { gitStandIn, type Repository } from "./git-stand-in.test.support.ts";
import { gitIn } from "./real-git.test.support.ts";

const IDENTITY = ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"];
/** A commit id the repository does not have. */
const NO_COMMIT = "f".repeat(40);

/**
 * One command: its arguments, what the data says of the checkout beyond the built repository, and what has to be done to the real one first.
 * `outside` asks in a folder that is no repository.
 */
type Case = Readonly<{ ask: string; data?: Partial<Repository>; outside?: true; first?: (built: Built) => void }>;

const CONFLICT = { conflicts: ["a.txt"] } as const;
const UNMERGED = { merge: { unmerged: ["a.txt"] } } as const;

/** Every answer of the stand-in, and each way it fails. They are asked in this order: the merge leaves the checkout in conflict until it is aborted. */
const CASES: readonly Case[] = [
  { ask: "rev-parse HEAD", outside: true },
  { ask: "ls-remote origin refs/heads/main", outside: true },
  { ask: "rev-parse HEAD" },
  { ask: "rev-parse --abbrev-ref HEAD" },
  { ask: "rev-parse --verify --quiet origin/main" },
  { ask: "rev-parse --verify --quiet origin/HEAD" },
  { ask: "rev-parse origin/gone" },
  { ask: "ls-remote origin refs/heads/main" },
  { ask: "ls-remote origin refs/heads/gone" },
  { ask: "ls-remote --symref origin HEAD" },
  { ask: "fetch --quiet origin main" },
  { ask: "diff --name-only -z origin/main...HEAD", data: { committed: ["a.txt"] } },
  { ask: "diff --name-only -z origin/gone...HEAD" },
  { ask: "status --porcelain=v1 -uall -z", data: { status: ["?? néw file.txt"] }, first: ({ clone }) => writeFileSync(join(clone, "néw file.txt"), "new\n") },
  { ask: "ls-tree --name-only origin/main -- a.txt" },
  { ask: "ls-tree --name-only origin/main -- gone.txt" },
  { ask: "show origin/main:a.txt" },
  { ask: "show origin/main:gone.txt" },
  { ask: "log -1 --format=%cn%n%ce HEAD" },
  { ask: "merge-tree --write-tree --name-only --no-messages origin/main origin/main" },
  { ask: "merge-tree --write-tree --name-only --no-messages origin/main HEAD", data: CONFLICT },
  { ask: `merge-tree --write-tree --name-only --no-messages origin/main ${NO_COMMIT}`, data: CONFLICT },
  { ask: "merge --no-edit origin/gone" },
  { ask: "merge --no-edit origin/main", data: UNMERGED },
  { ask: "diff --name-only --diff-filter=U", data: UNMERGED },
  { ask: "merge --abort", data: UNMERGED },
  { ask: "push origin HEAD:ticket" },
  { ask: "push origin HEAD:other", data: { pushRefused: "refused by the test" }, first: ({ origin }) => refusePushes(origin) },
];

/** The built repository: its bare origin, the clone on branch `ticket`, a folder that is neither, and the same as data. */
type Built = Readonly<{ origin: string; clone: string; outside: string; data: Repository }>;

test("the git stand-in answers each command the pool asks as real git does in the same repository", async () => {
  const built = build(tmpDir("git-stand-in-contract-"));
  for (const each of CASES) await assertAgrees(built, each);
});

/**
 * Asks `each` of real git and of the stand-in, and fails when a caller would read them differently.
 * @param built the built repository
 * @param each the command and what it needs
 */
async function assertAgrees(built: Built, each: Case): Promise<void> {
  each.first?.(built);
  const cwd = each.outside ? built.outside : built.clone;
  const standIn = gitStandIn(() => (each.outside ? undefined : { ...built.data, ...each.data }));
  const where = each.outside ? " outside a repository" : "";
  assert.deepEqual(await answerOf(standIn, cwd, each.ask), await answerOf(defaultGit, cwd, each.ask), `git ${each.ask}${where}`);
}

/**
 * What a caller reads of a command: its output, or its exit status with the output a failed dry merge carries. The id of a merged tree is git's to choose.
 * @param git the git asked
 * @param cwd the folder it is asked in
 * @param ask the arguments, with a space between each
 */
async function answerOf(git: Git, cwd: string, ask: string) {
  const args = [...IDENTITY, ...ask.split(" ")];
  const treeless = (out: string) => (ask.startsWith("merge-tree") ? out.replace(/^[0-9a-f]{40}\n/, "TREE\n") : out);
  try {
    const out = await git(cwd, args);
    return { out: treeless(ask.startsWith("push") || ask.startsWith("merge --") ? "" : out) };
  } catch (err) {
    const { code, stdout } = err as { code: number; stdout: string };
    return { code, out: ask.startsWith("merge-tree") ? treeless(stdout) : "" };
  }
}

/**
 * The repository under `root`: `main` and `ticket` both change `a.txt` after a shared commit, and both are pushed.
 * @param root the folder it is built in
 */
function build(root: string): Built {
  const origin = join(root, "origin.git");
  const clone = join(root, "clone");
  const outside = join(root, "outside");
  mkdirSync(outside);
  gitIn(root, ["init", "-q", "--bare", "-b", "main", origin]);
  gitIn(root, ["clone", "-q", origin, clone]);
  branchesIn(clone);
  const [head, main] = gitIn(clone, ["rev-parse", "HEAD", "origin/main"]).split("\n");
  const refs = { "origin/main": main, "refs/heads/main": main };
  return { origin, clone, outside, data: { head, branch: "ticket", base: "main", refs, files: { "a.txt": "theirs\n" } } };
}

/**
 * The commits of {@link build}, made in `clone`, which is left on `ticket`.
 * @param clone the clone of the empty origin
 */
function branchesIn(clone: string): void {
  writeFileSync(join(clone, "a.txt"), "base\n");
  gitIn(clone, ["add", "a.txt"]);
  gitIn(clone, [...IDENTITY, "commit", "-q", "-m", "base"]);
  gitIn(clone, ["push", "-q", "origin", "HEAD:main"]);
  changeAndPush(clone, { branch: "ticket", text: "ours\n", make: ["checkout", "-q", "-b", "ticket"] });
  changeAndPush(clone, { branch: "main", text: "theirs\n", make: ["checkout", "-q", "main"] });
  gitIn(clone, ["checkout", "-q", "ticket"]);
}

/**
 * `a.txt` changed to `text` on `branch`, which `make` checks out, and pushed.
 * @param clone the clone it is done in
 * @param change the branch, the file's new text and the checkout that reaches the branch
 * @param change.branch the branch changed
 * @param change.text what `a.txt` holds after
 * @param change.make the arguments that check the branch out
 */
function changeAndPush(clone: string, { branch, text, make }: Readonly<{ branch: string; text: string; make: string[] }>): void {
  gitIn(clone, make);
  writeFileSync(join(clone, "a.txt"), text);
  gitIn(clone, [...IDENTITY, "commit", "-q", "-a", "-m", branch]);
  gitIn(clone, ["push", "-q", "origin", `HEAD:${branch}`]);
}

/**
 * Makes `origin` refuse every push.
 * @param origin the bare repository
 */
function refusePushes(origin: string): void {
  mkdirSync(join(origin, "hooks"), { recursive: true });
  writeFileSync(join(origin, "hooks", "pre-receive"), "#!/bin/sh\necho refused by the test >&2\nexit 1\n", { mode: 0o755 });
}
