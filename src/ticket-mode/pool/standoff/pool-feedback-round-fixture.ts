/** module: a run whose feedback round has just started on the reviewer's block, and what its worker and its reviewer do next, for the tests of how such a round ends (HEY-83, HEY-277) */
import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { feedbackRound } from "../../queue/queue-transitions.ts";
import { logOf } from "../../queue/run-log.ts";
import { REVIEWER_LOGIN } from "../../reviewer-port/reviewer-port.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { herdrName } from "../pool-herdr.ts";
import type { Run } from "./index.types.ts";
import type { WorkerReply } from "./pool-feedback-round-fixture.types.ts";
import { clock, HEAD, MINUTE, settled, standoffRun } from "./pool-standoff-fixture.ts";

export const NAME = herdrName("NBF-1");
export const FINDING = "Blocker: the round-one fleet records are missing (`docs/evidence.md:12`).";
const review = (finding: string, head: string) => `**Review of #1 at \`${head}\`, by reviewer: not convinced.**\n\nAcceptance: 4 of 4 passed.\n\n## Spec\n\n${finding}\n\n## Standards\n\nNo CI workflow is changed.`;

export const reasonOf = (run: Run): string => {
  const { outcome } = run.entry();
  return outcome?.kind === "needs-human" ? outcome.reason : "";
};

export const hasNeedsYou = (run: Run): boolean => logOf(run.fixture.store.get(), "NBF-1").some((event) => event.kind === "needs-you");

/** The run of A11-583: blocked since before its round, which the board has just started, with `options` for the run it is made from. */
export async function feedbackRun(options: Parameters<typeof standoffRun>[0] = {}): Promise<Run> {
  const run = await standoffRun(options);
  block(run, HEAD);
  clock.ms = 40 * MINUTE;
  run.fixture.store.set(feedbackRound(run.fixture.store.get(), "NBF-1", { feedback: `reviewer requested changes on ${run.url} at ${HEAD}`, now: clock.ms }));
  await startQueuedRound(run);
  clock.ms += MINUTE;
  return run;
}

export async function startQueuedRound(run: Run): Promise<void> {
  clock.ms += MINUTE;
  run.fixture.status.delete(NAME);
  await run.pool.tick();
  await settled();
  assert.equal(run.entry().phase, "running");
}

/** A tick of the `run`'s pool that sees the `outcome` its worker has written and left. */
export async function workerStops(run: Run, outcome: Record<string, unknown>): Promise<void> {
  const file = join(ticketDirectory(run.fixture.settings, "NBF-1"), "outcome.json");
  writeFileSync(file, JSON.stringify(outcome));
  utimesSync(file, new Date(clock.ms), new Date(clock.ms));
  run.fixture.status.set(NAME, "idle");
  await run.pool.tick();
  await settled();
}

/** The reviewer asks for changes on the `run`'s pull request at `head`, now, saying `finding`. */
export function block(run: Run, head: string, finding = FINDING): void {
  moveHead(run, head);
  Object.assign(run.pull, {
    reviews: [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: head, at: clock.ms }],
    view: { reviews: [{ author: { login: REVIEWER_LOGIN }, state: "CHANGES_REQUESTED", body: review(finding, head) }] },
  });
}

/** A push: the `pull` request is at `head`, with no review of it yet. */
export function moveHead({ pull }: Run, head: string): void {
  Object.assign(pull, { head, reviews: [] });
}

/** The pull request of `run` gets the reply `text`, posted at `minute` as the workers' App, whose account is not the board's own. */
export function workerReplies(run: Run, { text, minute = 41.5 }: WorkerReply): void {
  Object.assign(run.pull, { replies: [...run.pull.replies, { author: "x-workers[bot]", at: minute * MINUTE, url: `${run.url}#c${minute}`, text }] });
}
