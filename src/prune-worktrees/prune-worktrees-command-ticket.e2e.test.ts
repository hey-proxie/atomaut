/**
 * HEY-84 through the command: it reads the ticket settings of this machine and turns the hold on. The hold itself is `src/packaging/prune-worktrees/prune-worktrees-ticket-hold.test.ts`.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the tree's name carries no row number, so no claim is read from GitHub.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { ageTree, buildPrimary, git, runCliAs } from "./prune-worktrees-e2e-fixture.ts";

test("the command turns the hold on: its listing keeps an unsettled ticket's idle tree", () => {
  const { root: primary } = buildPrimary();
  const worktrees = join(primary, "worktrees");
  const tree = join(worktrees, "HEY-1", "repo-a");
  git(primary, "worktree", "add", "--quiet", "-b", "ticket-branch", tree, "main");
  writeQueue(join(primary, "state", "tickets"));
  ageTree(tree, ["app.txt", ".gitignore"]);
  const { status, stdout: out, stderr } = runCliAs({ ...sandboxGitEnvironment(), ATOMAUT_HOST: hostFileIn(primary, worktrees) }, primary);
  assert.equal(status, 0, stderr);
  assert.match(out, /is kept: ticket HEY-1 is on the board's queue/);
});

/**
 * A queue in `directory` whose one ticket, HEY-1, is queued.
 * @param directory the directory the queue file is written in
 */
function writeQueue(directory: string) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "queue.json"), JSON.stringify({ entries: [{ ticket: { key: "HEY-1" }, phase: "queued" }] }));
}

/** The runner's fixture host, with this case's state directory, `primary` clone and `worktreeRoot` laid over it, so the CLI reads this case's queue. */
function hostFileIn(primary: string, worktreeRoot: string) {
  const fixture = JSON.parse(readFileSync(process.env.ATOMAUT_HOST as string, "utf8"));
  const host = join(primary, "host.json");
  writeFileSync(host, JSON.stringify({ ...fixture, stateDir: join(primary, "state"), clones: { "repo-a": primary }, tickets: { worktreeRoot } }));
  return host;
}
