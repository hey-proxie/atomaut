/** module: what the board records of the branch a run at work has pushed (A11-374). The git is the stand-in, so no program is started. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PoolContext } from "../pool/pool-context.ts";
import { gitStandIn } from "../pool/git-stand-in.test.support.ts";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import { markRunning, markStarting, resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import type { Ticket } from "../ticket-source/source.ts";
import { readPushedHeads } from "./pool-overlap.ts";

const REPO = "agent-org";
const ticket = { key: "A11-1", title: "A11-1", description: "", url: "", branch: "a11-1", status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 } as Ticket;

test("A11-374: a branch the remote does not have records nothing as pushed", async () => {
  const running = markRunning(markStarting(resumeQueue(enqueue(emptyQueue(1), [ticket], { choice: { model: "opus", effort: "high" }, now: 1 })), "A11-1", { now: 2 }), "A11-1", { workspace: "w1", pane: "w1:p1" });
  let held = { ...running, entries: running.entries.map((entry) => ({ ...entry, projectRepo: REPO })) };
  const git = gitStandIn(() => ({ head: "a".repeat(40), branch: "main" }));
  const ctx = { store: { get: () => held, set: (next: typeof held) => { held = next; } }, settings: { clones: { [REPO]: "/repos/agent-org" } }, git, readMs: 10_000, recordSaid: new Set<string>() } as unknown as PoolContext;
  await readPushedHeads(ctx, held.entries);
  assert.equal(held.entries[0].pushed, undefined);
});
