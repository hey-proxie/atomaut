/** HEY-499: one `retry` sends on a ticket that stopped at its plan, unless a worktree of its run holds work. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { NARROWED_HEADING } from "../narrowed-lines/narrowed-lines.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import type { QueueStore } from "../pool/pool.ts";
import { batchFolder, herdrName } from "../pool/pool.ts";
import { fakeHerdr } from "../pool/pool-fixture.ts";
import { createSettledPool } from "../pool-settle/pool-settled-fixture.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { enqueue, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { pauseQueue, resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { HeldCase, RefusedCase } from "./retry-after-plan-stop.test.types.ts";
import { KEY, PLAN, stoppedBoard } from "./stopped-board.test.support.ts";

const LINE = "A queued round starts before new tickets queued earlier.";
const GIVES_UP = JSON.stringify({ type: "result", result: JSON.stringify({ narrowings: [{ n: 1, verdict: "gives-up", why: "It gives up the ticket." }] }) });
const narrowingJudge = async () => ({ status: 0, stderr: "", stdout: GIVES_UP });

/** A pool that ran the planning run of {@link KEY} until its narrowed plan parked it on `contradicts`. */
async function planParkedOnContradicts() {
  const started = await startedPlanning([KEY]);
  const directory = ticketDirectory(started.settings, KEY);
  mkdirSync(join(directory, "plan"), { recursive: true });
  writeFileSync(join(directory, "plan", `${KEY}-0001-plan-fit.md`), `# Fit\n\n${NARROWED_HEADING}\n\n- \`${LINE}\`\n  - Reads: Only urgent ones.\n  - Why: less work\n\n## Paths\n\n- \`atomaut:src/fit.ts\`\n`);
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
  started.status.set(herdrName(KEY), "idle");
  await started.pool.tick();
  return { ...started, entry: () => started.entries()[0] };
}

/** A pool that has started the planning run of `keys`, one batch when there are two, then paused. The narrowing judge refuses any narrowing. */
async function startedPlanning(keys: readonly string[]) {
  const root = temporaryDirectory("retry-after-plan-stop-");
  const settings = parseTicketSettings({ clones: { "agent-org": "/repos/agent-org" }, stateDir: join(root, "state"), worktreeRoot: join(root, "worktrees"),
    tickets: { plan: String.raw`-plan-[^/]*\.md$`, planner: { run: keys.length > 1 ? "plan {keys} into {dir}" : "plan {key} into {dir}", state: "Planned" } } });
  const tracker = createFakeTracker(keys.map((key) => fakeTicket(key, { description: `## Done-when\n\n* ${LINE}\n` })));
  const queued = enqueue(emptyQueue(2), keys.map((key) => present(tracker.ticketOf(key), "the tracker ticket of each key")), { choice: { model: "sonnet", effort: "high" }, now: 0, planFirst: { keys: new Set(keys), choice: PLAN, batch: keys.length > 1 } });
  let queue: Queue = resumeQueue(queued);
  const store: QueueStore = { get: () => queue, set: (next: Queue) => { queue = next; } };
  const status = new Map<string, string>();
  const herdr = fakeHerdr(status);
  const pool = createSettledPool(store, { settings, source: tracker, narrowingJudge, ...programStandIns(), hook: { node: "/node", bin: "/tool/src/bin.ts" }, herdr: herdr.run, hostFile: "/work/.agent-org/host.json",
    now: () => 100, load: () => ({ load: 1, cores: 14 }), transcriptsRoot: join(root, "transcripts"), wait: async () => {}, codeHost: createFakeCodeHost() });
  await pool.tick();
  store.set(pauseQueue(store.get()));
  const closes = () => herdr.calls.filter((arguments_) => arguments_.includes("workspace") && arguments_.includes("close"));
  return { pool, tracker, settings, status, entries: () => queue.entries, closes };
}

test("HEY-499: a batch planning run's worktrees are recorded on each of its tickets, since each one's act reads them", async () => {
  const made = await startedPlanning([KEY, "HEY-2"]);
  const [lead] = made.entries();
  const leadBatch = present(lead.batch, "the batch of the lead run");
  mkdirSync(join(batchFolder(made.settings, leadBatch), "agent-org", ".git"), { recursive: true });
  made.status.set(herdrName(present(lead.batch, "the batch of the lead run")), "working");
  await made.pool.tick();
  assert.deepEqual(made.entries().map((entry) => entry.repos), [["agent-org"], ["agent-org"]]);
});

test("HEY-499: after a decision, one retry closes the workspace of a run stopped at its plan and queues it to be planned again", async () => {
  const made = await planParkedOnContradicts();
  const stopped = made.entry();
  assert.equal(stopped.outcome?.kind === "needs-human" ? stopped.outcome.escalation : undefined, "contradicts");
  assert.ok(stopped.workspace !== undefined, "the planning run is parked");
  await made.tracker.updateTicketText(KEY, { description: `${present(made.tracker.ticketOf(KEY), "the tracker ticket of the test key").description}\n## Decisions\n\n* **Decision:** accept it\n` });
  await made.pool.retry(KEY);
  const retried = made.entry();
  assert.deepEqual([retried.phase, retried.workspace, retried.plan, retried.outcome], ["queued", undefined, PLAN, undefined]);
  assert.equal(made.closes().length, 1);
});

const PARKED: Partial<Entry> = { phase: "finished", finishedAt: 1, workspace: "w1", pane: "w1:p1", plan: PLAN, outcome: { kind: "needs-human", reason: "which?" } };

testEach("HEY-499: retry refuses a run stopped at its plan whose worktree holds work, and closes nothing", [
  { name: "an uncommitted file", worktree: { status: [" M a.ts"] }, words: "agent-org holds 1 changed file: a.ts" },
  { name: "an untracked file", worktree: { status: ["?? new.ts"] }, words: "agent-org holds 1 changed file: new.ts" },
  { name: "a commit", worktree: { commits: 1 }, words: "agent-org holds 1 commit" },
  { name: "as many files as are named", worktree: { status: ["a", "b", "c", "d", "e"].map((each) => `?? ${each}`) }, words: "agent-org holds 5 changed files: a, b, c, d, e" },
  { name: "commits and more files than are named", worktree: { commits: 2, status: ["a", "b", "c", "d", "e", "f", "g"].map((each) => `?? ${each}`) }, words: "agent-org holds 2 commits and 7 changed files: a, b, c, d, e, and 2 more" },
  { name: "a worktree git cannot read", worktree: { broken: "fatal: not a git repository" }, words: "agent-org git cannot read it: fatal: not a git repository" },
] as readonly HeldCase[], async ({ worktree, words }) => {
  const made = stoppedBoard({ over: PARKED, worktree, repositories: ["agent-org"] });
  await assert.rejects(made.retry(), { message: `${KEY} still holds its workspace: close it first (${words}), so it was not retried` });
  assert.deepEqual([made.closes().length, made.entry()?.phase, made.entry()?.workspace, made.entry()?.repos], [0, "finished", "w1", ["agent-org"]]);
});

test("HEY-499: a run that ends differently while its worktrees are read is not retried, and nothing is closed", async () => {
  const worktree = { onRead: () => {} };
  const made = stoppedBoard({ over: PARKED, worktree, repositories: ["agent-org"] });
  worktree.onRead = () => made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, outcome: { kind: "no-outcome" as const } })) });
  await assert.rejects(made.retry(), { message: `${KEY} ended differently while the retry was being prepared, so it was not retried` });
  assert.equal(made.closes().length, 0);
});

test("HEY-499: retry takes a run stopped at its plan whose worktree is clean", async () => {
  const made = stoppedBoard({ over: PARKED, repositories: ["agent-org"] });
  await made.retry();
  assert.deepEqual([made.closes().length, made.entry()?.phase], [1, "queued"]);
});

test("HEY-499: a planning run that ended with no outcome is retried the same way", async () => {
  const made = stoppedBoard({ over: { ...PARKED, outcome: { kind: "no-outcome" } } });
  await made.retry();
  assert.deepEqual([made.closes().length, made.entry()?.phase], [1, "queued"]);
});

testEach("HEY-499: a parked run that did not stop at its plan is refused as before", [
  { name: "a worker", over: { plan: undefined } },
  { name: "a talk session", over: { talk: true } },
] as readonly RefusedCase[], async ({ over }) => {
  const made = stoppedBoard({ over: { ...PARKED, ...over } });
  await assert.rejects(made.retry(), { message: `${KEY} still holds its workspace: close it first, so it was not retried` });
  assert.equal(made.closes().length, 0);
});
