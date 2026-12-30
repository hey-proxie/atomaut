/** The runs the planning, question, step and send-back tests start from. */

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../../lib/present.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../../plugins/fakes/tracker.ts";
import { OUTCOME_SENT_BACK_FILE } from "../../pool-settle/pool-outcome-send-back.ts";
import { herdrName, ticketDirectory } from "../pool.ts";
import type { PullLink, TalkLeftoverFields } from "./plan-and-ci-fixture.test.support.types.ts";
import { attachStamped, FIT, FIT_AND_REPLAY, followed } from "./plan-and-ci-fixture/followed-tracker.test.support.ts";
import { approvedRun } from "./pull-and-reviewer-fixture.test.support.ts";
import { endedOn, settled, setup } from "./run-setup-fixture.test.support.ts";
import type { World } from "./run-setup-fixture.types.ts";
import { ticket } from "./run-setup-fixture/default-tracker.test.support.ts";
import { PLANNER } from "./run-setup-fixture/planner-settings.test.support.ts";
import { endWith } from "./tracker-and-writer-fixture.test.support.ts";

/**
 * NBF-1 ended needs-human after a round, with its pull request open and its workspace closed.
 * @param gh the fake GitHub world the run reads its pull requests from
 */
export async function needsHumanRun(gh: World) {
  const context = await parkedOnQuestion(gh);
  await context.pool.close("NBF-1");
  context.status.delete(herdrName("NBF-1"));
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").outcome?.kind, context.entry("NBF-1").workspace], ["finished", "needs-human", undefined]);
  return context;
}

/**
 * NBF-1, a review run that asked a person a question and parked: its worker wrote `needs-human` with its workspace still open, as a review run
 * whose checks did not start does. The worker's session is the one the review run resumed (`session-t-nbf-1`).
 * @param gh the fake GitHub world the run reads its pull requests from
 * @param tracker the tracker the run reads its tickets from, or the default one
 */
export async function parkedOnQuestion(gh: World, tracker?: TicketSource) {
  const context = await approvedRun({ gh, tracker });
  context.status.set(herdrName("NBF-1"), "working");
  await context.pool.tick();
  writeFileSync(join(context.dir, "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "which colour?", escalation: "reserved" }));
  context.status.set(herdrName("NBF-1"), "idle");
  await context.pool.tick();
  await settled();
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").outcome?.kind, context.entry("NBF-1").workspace], ["finished", "needs-human", "w2"], "parked on a question");
  return context;
}

/**
 * A workspace of the talk session NBF-1 left behind, as herdr lists it: under the run's name and holding its Claude session, doing `status`.
 * @param status the status herdr lists the workspace with
 * @param options the fields the session holds, over the defaults
 * @param options.without the fields herdr lists as null
 */
export const talkLeftover = (status: string, { without = [], ...fields }: TalkLeftoverFields = {}) =>
  ({ workspace_id: "w9", label: "t-nbf-1", name: "t-nbf-1", session: "session-t-nbf-1", status, ...fields, ...Object.fromEntries(without.map((field) => [field, null])) });

export const STEP_1_PR = "https://github.com/netboxlabs/nbl-ui-platform-libs/pull/811";
export const STEP_2_PR = "https://github.com/netboxlabs/nbl-ui-platform-libs/pull/812";

/**
 * NBF-1 runs to the end on `outcome`, and its worker writes it; its pull requests are held by `codeHost`, merged, with the bodies that match it.
 * @param outcome the outcome the worker writes
 * @param tracker the tracker the run reads its tickets from
 */
export async function finishedOn(outcome: Record<string, unknown>, tracker: TicketSource) {
  const codeHost = mergedWith(outcome, createFakeCodeHost(), "open");
  const ended = await endedOn(outcome, { max: 1, keys: ["NBF-1"], tickets: {}, options: { source: tracker, codeHost } });
  return { ...ended, codeHost: mergedWith(outcome, codeHost) };
}

/**
 * The merged pull requests of `outcome` (its `prs`), each held by `host` with the body its worker writes for that outcome: `Refs` and the same `Partial:` words when the outcome says `partial`, `Closes` when it does
 * not. The board reads what a merged body declares before it acts on the merge (A11-181), and the fake code host answers null for a pull request it was never given.
 * @param outcome the outcome whose pull requests the host holds
 * @param host the fake code host to seed
 * @param state what the host says of each, "merged" unless the run is still to end on an open one
 */
export function mergedWith(outcome: Record<string, unknown>, host = createFakeCodeHost(), state: "open" | "merged" = "merged") {
  const body = typeof outcome.partial === "string" ? `Refs NBF-1\n\nPartial: ${outcome.partial}` : "Closes NBF-1";
  for (const { url } of outcome.prs as PullLink[]) {
    const [, repository, number] = present(/github\.com\/(.+)\/pull\/(\d+)$/.exec(url), "the repository and number in the pull url");
    host.seedPull(repository, Number(number), { state, findings: { title: `Pull request ${number}`, number: Number(number), body, sections: [] } });
  }
  return host;
}
/** The tracker of the A11-168 tests: the contract's fake with every read and write a multi-step ticket's sweep and start use, and none of the optional reads that run on in the background. */
export function stepsTracker() {
  const tracker = createFakeTracker([ticket("NBF-1")]);
  const { assigned, read, download, keywords, stateTypes, pullStates, claim, claims, complete, undoAutomaticCompletion } = tracker;
  return { tracker, source: { assigned, read, download, keywords, stateTypes, pullStates, claim, claims, complete, undoAutomaticCompletion } as TicketSource };
}

/**
 * The time of day the board words, in the viewer's zone, as a run's line says it.
 * @param ms the time, in milliseconds since the epoch
 */
export const clock = (ms: number): string => `${String(new Date(ms).getHours()).padStart(2, "0")}:${String(new Date(ms).getMinutes()).padStart(2, "0")}`;

/** NBF-2 queued behind NBF-1 with a plan stamped for `FIT`, whose ticket is then edited to `FIT_AND_REPLAY`; the tracker is not asked about it yet. */
export async function editedBehind() {
  const world = followed(["NBF-1", "NBF-2"]);
  attachStamped(world, "NBF-2", { description: FIT });
  const made = await queuedBehind(world);
  world.edit("NBF-2", FIT_AND_REPLAY);
  return { world, made };
}

/**
 * NBF-1 holds the one slot; NBF-2, behind it, is queued with `plan` attached, its plan paths and stamp read.
 * @param world the tracker the queue reads, from `followed`
 * @param options the setup's options, over the defaults
 */
export async function queuedBehind(world: ReturnType<typeof followed>, options: Omit<NonNullable<Parameters<typeof setup>[0]>, "max" | "keys"> = {}) {
  const made = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: PLANNER, source: world.tracker, ...options });
  await made.pool.tick();
  assert.deepEqual([made.entry("NBF-1").phase, made.entry("NBF-2").phase], ["running", "queued"]);
  return made;
}

/**
 * NBF-1, the run that holds the slot, ends, so the queued run behind it starts on the next tick.
 * @param made the setup the queue is in, from `queuedBehind`
 */
export async function freeTheSlot(made: Awaited<ReturnType<typeof queuedBehind>>) {
  await endWith(made, { dir: ticketDirectory(made.settings, "NBF-1"), name: herdrName("NBF-1"), outcome: { kind: "needs-human", reason: "done with the slot" } });
  await made.pool.tick();
  await settled();
}

/** Spend the one send-back of a refused outcome of the run in `directory` (A11-489), so the refusal a test pins parks the run as the second one does. */
export const spendSendBack = (directory: string): void => writeFileSync(join(directory, OUTCOME_SENT_BACK_FILE), "{}\n");

/**
 * NBF-1 is running, then its worker writes `outcome`, and the run ends. With `spent`, the run's one send-back of a refused outcome is spent first (A11-489).
 * @param made the run's setup
 * @param outcome the outcome the worker writes
 * @param given the options of the run
 * @param given.spent whether the run's one send-back is spent first
 */
export async function finishRunning(made: ReturnType<typeof setup>, outcome: Record<string, unknown>, { spent = false } = {}) {
  await made.pool.tick();
  made.status.set(herdrName("NBF-1"), "working");
  await made.pool.tick();
  if (spent) spendSendBack(ticketDirectory(made.settings, "NBF-1"));
  writeFileSync(join(ticketDirectory(made.settings, "NBF-1"), "outcome.json"), JSON.stringify(outcome));
  made.status.set(herdrName("NBF-1"), "idle");
  await made.pool.tick();
  await settled();
  return made;
}
