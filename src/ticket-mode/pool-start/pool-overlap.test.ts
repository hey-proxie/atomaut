// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount
// @ts-check
/** module: what the board records of a run at work: the files its worktree has changed (HEY-376) and the branch it has pushed (A11-374). The git is a stand-in in both, so no program is started. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { overlapWait } from "../board-view/overlap-hold.ts";
import { parsePaths } from "../plan-claims/overlap.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { gitStandIn } from "../pool/fixtures/git-stand-in.test.support.ts";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import { markRunning, markStarting, resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import type { Ticket } from "../ticket-source/source.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import { readCommittedFiles, readPushedHeads } from "./pool-overlap.ts";
import type { TemporaryBody } from "./pool-overlap.types.ts";

const REPO = "agent-org";
const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;

/**
 * `git` as it answers for a worktree with odd file names: NUL-separated when its `args` hold `-z`, else quoted and escaped by line.
 * @param _cwd the folder git runs in
 * @param arguments_ the git arguments
 */
const fakeGit: Git = async (_cwd, arguments_) => {
  const nul = arguments_.includes("-z");
  if (arguments_[0] === "rev-parse") return "sha\n";
  if (arguments_[0] === "diff") return nul ? "done/café.ts\0" : '"done/caf\\303\\251.ts"\n';
  return nul
    ? " M a file.ts\0?? café.ts\0?? x -> y.ts\0R  new name.ts\0old name.ts\0"
    : ' M "a file.ts"\n?? "caf\\303\\251.ts"\n?? "x -> y.ts"\nR  "old name.ts" -> "new name.ts"\n';
};

/** The queue once the files of a running run's worktree, made under `root`, are read, with a second run queued. */
async function readQueue(root: string) {
  const choice = { model: "opus", effort: "high" };
  let held = resumeQueue(enqueue(emptyQueue(2), [ticket("A11-1"), ticket("A11-2")], { choice, now: 1 }));
  held = markRunning(markStarting(held, "A11-1", { now: 2 }), "A11-1", { workspace: "w1", pane: "w1:p1" });
  held = { ...held, entries: held.entries.map((entry) => ({ ...entry, projectRepo: REPO })) };
  mkdirSync(join(root, "A11-1", REPO, ".git"), { recursive: true });
  const context = {
    store: { get: () => held, set: (next: typeof held) => { held = next; } },
    settings: { worktreeRoot: root, stateDir: join(root, "state"), clones: { [REPO]: join(root, "clone") }, planner: null },
    git: fakeGit, readMs: 10_000, now: () => 1_000_000, recordSaid: new Set<string>(),
  } as unknown as PoolContext;
  await readCommittedFiles(context, [held.entries[0]]);
  return held.entries;
}

/**
 * A plain text order for sorting: the comparison of `<` and `>`, so both sides of a check sort alike.
 * @param left the text on the left
 * @param right the text on the right
 */
const byText = (left: string, right: string): number => (left < right ? -1 : Number(left > right));

const inTemporary = (body: TemporaryBody) => async () => {
  const root = mkdtempSync(join(tmpdir(), "hey-376-"));
  try { await body(root); } finally { rmSync(root, { recursive: true, force: true }); }
};

test("HEY-376: a changed file with a space, an accent, an arrow or a new name is recorded under its real name", inTemporary(async (root) => {
  const [holder] = await readQueue(root);
  const expected = ["a file.ts", "café.ts", "done/café.ts", "new name.ts", "x -> y.ts"].map((file) => `${REPO}:${file}`);
  assert.deepEqual([...(holder.committedFiles ?? [])].toSorted(byText), expected.toSorted(byText));
}));

test("HEY-376: a queued run whose plan claims such a file is held by the run that changed it", inTemporary(async (root) => {
  const [holder, queued] = await readQueue(root);
  for (const file of ["a file.ts", "café.ts"]) {
    const paths = parsePaths(`## Paths\n- \`${REPO}:${file}\`\n`);
    assert.equal(overlapWait({ ...queued, paths }, [holder])?.path, file, file);
  }
}));

test("A11-374: a branch the remote does not have records nothing as pushed", async () => {
  const queued = enqueue(emptyQueue(1), [ticket("A11-1")], { choice: { model: "opus", effort: "high" }, now: 1 });
  const running = markRunning(markStarting(resumeQueue(queued), "A11-1", { now: 2 }), "A11-1", { workspace: "w1", pane: "w1:p1" });
  let held = { ...running, entries: running.entries.map((entry) => ({ ...entry, projectRepo: REPO })) };
  const git = gitStandIn(() => ({ head: "a".repeat(40), branch: "main" }));
  const context = { store: { get: () => held, set: (next: typeof held) => { held = next; } }, settings: { clones: { [REPO]: "/repos/agent-org" } }, git, readMs: 10_000, recordSaid: new Set<string>() } as unknown as PoolContext;
  await readPushedHeads(context, held.entries);
  assert.equal(held.entries[0].pushed, undefined);
});
