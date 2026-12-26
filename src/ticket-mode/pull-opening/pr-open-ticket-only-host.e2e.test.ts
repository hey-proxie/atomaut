// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the child processes refuse before any `gh` call: the ticket they name cannot be read, so nothing reaches GitHub or the tracker
/**
 * A ticket worker's `pr:open` on a machine that runs only the ticket board. Its host file keeps `clones` and `tickets` and declares no `primary`
 * project, so on 2026-10-19 every worker's `pr:open` died loading the project (`host.json has no primary field`) and no ticket pull request opened.
 * These tests run the command for real; `pr-open-ticket-only-host.test.ts` holds the decisions.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import type { PrOpenRun } from "./pr-open-ticket-only-host.types.ts";

const BIN = fileURLToPath(new URL("../../bin.ts", import.meta.url));
const scratch = temporaryDirectoryForFile("ticket-only-host-");

const hostFile = (name: string, host: object): string => {
  const path = join(scratch, name);
  writeFileSync(path, JSON.stringify(host));
  return path;
};
const TICKET_ONLY = hostFile("ticket-only.json", { clones: { app: "/work/app" }, tickets: { max: 1 } });
const git = (cwd: string, ...arguments_: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...arguments_], { cwd, env: sandboxGitEnvironment() });

/** A linked worktree, which is where a worker runs: `pr:open` refuses to launch from a primary checkout, or from a directory that is no checkout. */
const primary = join(scratch, "primary");
const worktree = join(scratch, "worker-worktree");
mkdirSync(primary);
writeFileSync(join(primary, "a.txt"), "x\n");
git(primary, "init", "-q", "-b", "main");
git(primary, "add", ".");
git(primary, "commit", "-q", "-m", "init");
git(primary, "worktree", "add", "-q", "-b", "agent/x-1", worktree);

/**
 * `pr:open create` in a child process, from the worker's worktree, with the env a test names.
 *
 * @param environment the environment variables the child runs with, beside `PATH` and `HOME`
 */
function prOpen(environment: Record<string, string>): PrOpenRun {
  const run = spawnSync(process.execPath, [BIN, "pr:open", "create", "--draft", "--title", "t", "--body", "b"], {
    cwd: worktree, encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: scratch, ...environment },
  });
  return { status: run.status, stderr: run.stderr };
}

test("pr:open in a ticket run on a ticket-only host loads, and reaches the ticket's own read", () => {
  const { stderr } = prOpen({ ATOMAUT_HOST: TICKET_ONLY, ATOMAUT_TICKET: "NBF-1" });
  assert.match(stderr, /pr-open: REFUSED -- the ticket could not be read/);
  assert.doesNotMatch(stderr, /primary/);
});

test("pr:open outside a ticket run on the same host refuses by name with exit 2, and writes no acceptance file: a ticket-only host has no row, tracker or project CI", () => {
  const { status, stderr } = prOpen({ ATOMAUT_HOST: TICKET_ONLY });
  assert.equal(status, 2, stderr);
  assert.match(stderr, /pr-open: REFUSED -- this is a ticket-only host/);
  assert.doesNotMatch(stderr, /field `primary` REFUSED/);
  assert.equal(git(worktree, "status", "--porcelain").toString(), "");
});

test("the region read in a ticket run on a ticket-only host reads the worker's own tree, there being no project checkout", () => {
  const tree = join(scratch, "worker-tree");
  mkdirSync(join(tree, "packages"), { recursive: true });
  writeFileSync(join(tree, "packages", "a.ts"), "x\n");
  git(tree, "init", "-q", "-b", "main");
  git(tree, "add", ".");
  git(tree, "commit", "-q", "-m", "init");
  const read = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import { trackedTopLevelDirectories } from ${JSON.stringify(new URL("../../specs/region-paths.ts", import.meta.url).href)}; console.log(JSON.stringify(trackedTopLevelDirectories()));`], {
    cwd: tree, encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: scratch, ATOMAUT_HOST: TICKET_ONLY, ATOMAUT_TICKET: "NBF-1" },
  });
  assert.equal(read.status, 0, read.stderr);
  assert.deepEqual(JSON.parse(read.stdout), ["packages"]);
});
