/** HEY-550: a pane herdr restored after its restart, whatever it shows, is closed and one fresh reviewer starts, through the atomic reviewer's own port. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../src/lib/present.ts";
import { createFakeCodeHost } from "../../src/plugins/fakes/code-host.ts";
import { reviewerOver } from "../../src/plugins/fakes/reviewer.ts";
import { reviewingHelpers } from "../../src/plugins/handed-to-plugins/reviewing-helpers.ts";
import { REPO } from "../../src/project/project-identity.ts";
import { programStandIns } from "../../src/ticket-mode/pool/fixtures/program-stand-ins.test.support.ts";
import { newPoolContext } from "../../src/ticket-mode/pool/pool-context.ts";
import { poolFixture } from "../../src/ticket-mode/pool/pool-fixture.ts";
import { restartReviewersAfter } from "../../src/ticket-mode/reviewer-after-restart/restart-reviewers.ts";
import { loadReviewerGate } from "../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { atomicReviewerPort } from "./port.ts";
import type { RestoredHerdr } from "./restored-pane.types.ts";
import { answeredReviewDiff } from "./review-diff.test.support.ts";

const HEAD = "h1";
const LABEL = "reviewer-7";
const NOW = 10_000_000;

/** A board whose reviewer of pull request 7 was started before herdr, which has restored its pane reading `status`. */
async function restoredBoard(status: string) {
  await loadReviewerGate();
  const { herdr, run } = restoredHerdr(status);
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, 7, { head: HEAD, state: "open", trust: "inside", settled: true, reviews: [] });
  const fixture = poolFixture({ tickets: { reviewer: "atomic", drafts: false } });
  const context = newPoolContext(fixture.store, { settings: fixture.settings, source: { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] }, codeHost: host,
    ...programStandIns(), hook: { node: "n", bin: "b" }, herdr: fixture.herdr.run, now: () => NOW });
  const { heads } = context.reviewerMemory;
  const port = atomicReviewerPort(reviewingHelpers({ session: "tickets", run: () => "", runAsync: run, codeHost: () => host, clones: {}, instance: "work", heads }), {
    reviewDiff: answeredReviewDiff().reviewDiff, sleep: async () => {}, mint: async () => null, removeCheckout: async () => null, exists: () => false,
    checkout: async () => ({ path: "/work/pr-7", head: HEAD }),
    spawn: async (order) => {
      herdr.started.push(order.session);
      herdr.open.push({ label: order.session, workspace_id: "w8", agent_status: "working" });
      return { label: order.session, workspace: "w8", profile: { kind: "codex", model: "m", effort: "e" } };
    },
  });
  Object.assign(context, { reviewer: reviewerOver(port) });
  heads.set(LABEL, HEAD);
  context.reviewerStarted.add(`${url}@${HEAD}`);
  context.reviewerMemory.looks.set(`${url}@${HEAD}`, { at: NOW - 600_000, body: "" });
  const herdrStartedAt = String(Number(process.hrtime.bigint() / 1000n) - 300_000_000);
  return { herdr, restart: () => restartReviewersAfter(context, { restart: "herdr", herdrStartedAt }) };
}

/** A herdr that lists the restored reviewer's workspace as `status` until it is closed, and then whatever is started in its place. */
function restoredHerdr(status: string) {
  const herdr: RestoredHerdr = { open: [{ label: LABEL, workspace_id: "w7", agent_status: status }], closed: [], started: [] };
  const run = async (arguments_: string[]): Promise<string> => {
    if (arguments_.includes("workspace") && arguments_.includes("close")) {
      herdr.closed.push(present(arguments_.at(-1), "the last argument of the herdr call"));
      herdr.open = herdr.open.filter((each) => each.workspace_id !== arguments_.at(-1));
    }
    if (arguments_.includes("workspace") && arguments_.includes("list")) return JSON.stringify({ result: { workspaces: herdr.open } });
    return JSON.stringify({ result: {} });
  };
  return { herdr, run };
}

for (const status of ["working", "idle", "done"]) {
  test(`HEY-550: a restored pane herdr lists as ${status} is closed and one new reviewer starts, and a second look starts none`, async () => {
    const board = await restoredBoard(status);
    await board.restart();
    await board.restart();
    assert.deepEqual([board.herdr.closed, board.herdr.started], [["w7"], [LABEL]]);
  });
}
