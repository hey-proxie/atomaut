/** The plan, batch, step and red-check fixtures the planning, batch and CI tests share. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { present } from "../../../lib/present.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { Blocker, Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../../plugins/fakes/tracker.ts";
import { stampedPlan } from "../../plan-claims/plan-stamp.ts";
import { OUTCOME_SENT_BACK_FILE } from "../../pool-settle/pool-outcome-send-back.ts";
import { pauseQueue } from "../../queue/queue-transitions.ts";
import { descriptionHash } from "../../ticket-source/ticket-read.ts";
import { batchDirectory, batchFolder, herdrName, ticketDirectory } from "../pool.ts";
import type { AttachedDescription, BatchSessionMade, BranchUpdatesAsked, FollowedState, PullLink, TalkLeftoverFields, WhileWorking, WithCi } from "./plan-and-ci-fixture.test.support.types.ts";
import { approvedRun } from "./pull-and-reviewer-fixture.test.support.ts";
import { at, blocks, endedOn, settled, setup } from "./run-setup-fixture.test.support.ts";
import type { World } from "./run-setup-fixture.types.ts";
import { source, ticket } from "./run-setup-fixture/default-tracker.test.support.ts";
import { BATCH, BATCH_PLANNER, PLANNER, put } from "./run-setup-fixture/planner-settings.test.support.ts";
import { endWith } from "./tracker-and-writer-fixture.test.support.ts";

export const SECOND_HEAD = `5e6f7a8b${"0".repeat(32)}`;
export const jobPage = (id: number) => `https://github.com/x/nbl-ui-netbox/actions/runs/${id * 10}/job/${id}`;
export const redCheck = (name: string, id: number, minute = 400) => ({ __typename: "CheckRun", name, conclusion: "FAILURE", completedAt: at(minute), detailsUrl: jobPage(id), isRequired: false });
export const stamped = (lines: string[]) => lines.map((line) => `2026-10-20T10:00:00.1234567Z ${line}`).join("\n");
/** The log of a job whose test failed: the runner's noise, the failing test, and the exit code every failed step ends on. */
export const TEST_FAILED = stamped(["##[group]Run npm test", "npm warn deprecated left-pad@1.0.0", "not ok 3 - git spawn classification", "AssertionError: expected 1 to equal 2", "##[error]Process completed with exit code 1."]);
export const RUNNER_LOST = stamped(["Run npm test", "##[error]The hosted runner lost communication with the server.", "##[error]Process completed with exit code 143."]);

/**
 * A world whose code host holds the log of an Actions job from `logs` (by job id; any other job's log cannot be read), and records each read of a log (`logReads`, by job id) and each rerun it was asked for (`reruns`, the pages of the checks), which `rerunRefusal` makes the code host refuse.
 * @param base the world the code host is part of
 * @param logs the log of each Actions job, by job id
 * @param rerunRefusal the refusal the code host gives each rerun, or none
 */
export function withCi(base: World, logs: Record<number, string>, rerunRefusal: string | null = null): WithCi {
  for (const [id, text] of Object.entries(logs)) base.host.checksAndClaims.logs.set(jobPage(Number(id)), text);
  base.host.refuseReruns(rerunRefusal);
  const { checksAndClaims, calls } = base.host;
  return {
    ...base,
    get reruns() { return checksAndClaims.reruns; },
    get logReads() { return calls.flatMap((call) => { const job = /^readCheckLog .*\/job\/(\d+)$/.exec(call); return job === null ? [] : [Number(job[1])]; }); },
  };
}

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
export const asked = (ci: BranchUpdatesAsked) => ci.host.branchUpdates.asked.map(({ url, expectedHead }) => [url, expectedHead]);

/**
 * A workspace of the talk session NBF-1 left behind, as herdr lists it: under the run's name and holding its Claude session, doing `status`.
 * @param status the status herdr lists the workspace with
 * @param fields the fields the session holds, over the defaults
 */
export const talkLeftover = (status: string, fields: TalkLeftoverFields = {}) =>
  ({ workspace_id: "w9", label: "t-nbf-1", name: "t-nbf-1", session: "session-t-nbf-1", status, ...fields });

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

export const FIT = "Fit the view.\n\nDone-when: it fits.";
export const FIT_AND_REPLAY = "Fit the view.\n\nDone-when: it fits, and it replays.";
export const T09 = "2026-10-21T09:00:00.000Z";
export const T11 = "2026-10-21T11:00:00.000Z";
export const PLAN_NAME = (key: string) => `${key}-0001-plan-fit.md`;
export const PLAN_BODY = "# Fit\n\n## Approach\n\nFit it.\n\n## Paths\n\n- `nbl-ui-netbox:src/a.ts`\n";

/** NBF-2 queued behind NBF-1 with a plan stamped for `FIT`, whose ticket is then edited to `FIT_AND_REPLAY`; the tracker is not asked about it yet. */
export async function editedBehind() {
  const world = followed(["NBF-1", "NBF-2"]);
  attachStamped(world, "NBF-2", { description: FIT });
  const made = await queuedBehind(world);
  world.edit("NBF-2", FIT_AND_REPLAY);
  return { world, made };
}

/**
 * A tracker that holds each ticket's text, its updatedAt and its attached files as Linear does: `read` gives them, `texts` gives the text of many keys in one call, `attachPlan` and
 * `detachPlan` keep the files, and `download` writes them out. `blocked` gives the blockers of a key. A test changes a ticket with `edit`.
 * @param keys the keys of the tickets the tracker holds
 * @param description the text each ticket starts with
 */
export function followed(keys: string[], description = FIT) {
  const state: FollowedState = {
    text: new Map(keys.map((key) => [key, { description, updatedAt: T09 }])),
    files: new Map(keys.map((key) => [key, new Map()])),
    detached: [], asked: [], blocked: new Map(),
  };
  const tracker: TicketSource = { ...source, read: followedRead(state), texts: followedTexts(state), download: followedDownload(state),
    attachPlan: followedAttach(state), detachPlan: followedDetach(state), blockers: followedBlockers(state) };
  return { tracker, files: state.files, detached: state.detached, asked: state.asked, blocked: state.blocked, text: state.text, edit: followedEdit(state) };
}

/** What a `followed` tracker keeps: each ticket's text, its files, the plans detached, the texts asked for and the blockers. */
/**
 * The read of a ticket the followed tracker holds, with the files it has uploaded.
 * @param state what the tracker keeps
 */
function followedRead(state: FollowedState) {
  return async (key: string) => (state.text.has(key) ? { ...ticket(key), ...present(state.text.get(key), "the stored text of the ticket"), uploads: present(state.files.get(key), "the stored files of the ticket").keys().toArray() } : null);
}

function followedTexts(state: FollowedState) {
  return async (ks: string[]) => {
    state.asked.push([...ks]);
    return new Map(ks.filter((key) => state.text.has(key)).map((key) => [key, present(state.text.get(key), "the stored text of the ticket")]));
  };
}

function followedDownload(state: FollowedState) {
  return async (toDownload: Ticket, directory: string) => [...(state.files.get(toDownload.key) ?? [])].map(([name, body], index) => {
    const path = join(directory, `attachment-${index + 1}-${name}`);
    writeFileSync(path, body);
    return path;
  });
}

function followedAttach(state: FollowedState) {
  return async (key: string, paths: string[]) => {
    for (const path of paths) present(state.files.get(key), "the stored files of the ticket").set(basename(path), readFileSync(path, "utf8"));
    return null;
  };
}

function followedDetach(state: FollowedState) {
  return async (key: string, titles: string[]) => {
    state.detached.push({ key, titles: [...titles] });
    for (const title of titles) present(state.files.get(key), "the stored files of the ticket").delete(title);
  };
}

function followedBlockers(state: FollowedState) {
  return async (ks: string[]) => new Map(ks.map((key) => [key, state.blocked.get(key) ?? []]));
}

function followedEdit(state: FollowedState) {
  return (key: string, next: string, updatedAt = T11) => {
    state.text.set(key, { description: next, updatedAt });
  };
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
 * A queued ticket's plan, attached by the board as a planning run's would be: stamped with `description` as it was when the plan was written.
 * @param world the tracker the plan is attached to, from `followed`
 * @param key the ticket the plan is attached to
 * @param given the options the call is given, each named below
 * @param given.description the ticket text the plan was written for
 * @param given.extra more files attached beside the plan, by name
 */
export function attachStamped(world: ReturnType<typeof followed>, key: string, given: AttachedDescription) {
  const { description, extra = {} } = given;
  const adr = `${key}-adr-0001-zoom.md`;
  present(world.files.get(key), "the files of the ticket in the world").set(PLAN_NAME(key), stampedPlan(PLAN_BODY, { updatedAt: T09, hash: descriptionHash(description), files: [PLAN_NAME(key), adr], description }));
  present(world.files.get(key), "the files of the ticket in the world").set(adr, "# ADR\n");
  for (const [name, body] of Object.entries(extra)) present(world.files.get(key), "the files of the ticket in the world").set(name, body);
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

export const ANNOUNCEMENT_PULL = "https://github.com/a11ign/announcement-emulator/pull/3";
export const FINDINGS = { title: "feat: scripted replay", number: 3, body: "## What it found\n\nCookie dialogs drop pages.", sections: [{ file: "docs/announcement-emulator-spike.md", heading: "### Scripted replay", text: "Handle the cookie dialog before the replay." }] };

/**
 * A planning run of NBF-1 given the findings of a merged pull request, started and paused, whose plan is `PLAN_BODY` with `section` before its Paths.
 * @param section the section of the plan that names the findings
 * @param blockers the blockers the ticket has, or the merged pull request by default
 */
export async function plannedWithFindings(section: string, blockers?: Blocker[]) {
  const { world, gh } = blockedByMerged(["NBF-1"]);
  if (blockers !== undefined) world.blocked.set("NBF-1", blockers);
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"], gh });
  await made.pool.refreshTracker();
  await made.pool.tick();
  made.store.set(pauseQueue(made.store.get()));
  const directory = ticketDirectory(made.settings, "NBF-1");
  const plan = writePlannedFindings(directory, section);
  return { made, world, dir: directory, plan, end: plannedEnd(made, directory) };
}

function writePlannedFindings(directory: string, section: string) {
  const plan = join(directory, "plan", PLAN_NAME("NBF-1"));
  writeFileSync(plan, PLAN_BODY.replace("## Paths", () => `${section}## Paths`));
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
  return plan;
}

function plannedEnd(made: ReturnType<typeof setup>, directory: string) {
  return async () => {
    await endWith(made, { dir: directory, name: herdrName("NBF-1"), outcome: { kind: "planned" } });
    await settled();
  };
}

/**
 * The tracker of a ticket whose blocker A11-165 is done, with the pull request it merged, and a code host that holds that pull request's findings.
 * @param keys the tickets blocked by the merged pull request
 * @param blockerPulls the state of each blocker's pull request, merged by default
 */
export function blockedByMerged(keys: string[], blockerPulls?: Record<string, "open" | "merged">) {
  const world = followed(keys);
  for (const key of keys) world.blocked.set(key, [blocks("A11-165", "completed", { status: "Done", pulls: blockerPulls ?? { [ANNOUNCEMENT_PULL]: "merged" } })]);
  const host = createFakeCodeHost();
  host.seedPull("a11ign/announcement-emulator", 3, { state: "merged", findings: FINDINGS });
  return { world, gh: { run: () => "", calls: [], codeHost: host, host } as World };
}
export const NAMES_PULL = `## What the blockers found\n\n- ${ANNOUNCEMENT_PULL}: cookie dialogs drop pages, so the replay clears them first.\n\n`;
const BATCH_KEYS = ["NBF-1", "NBF-2", "NBF-3", "NBF-4"];

/**
 * The person answers NBF-3's question in the batch's terminal: its agent works (the tickets it holds resume together, checked by `whileWorking`), then replaces the QUESTION.md with a plan,
 * writes `order` and its outcome again, and goes idle.
 * @param made the batch's setup, from `batchWithQuestions`
 * @param order the order the person's agent writes
 * @param whileWorking the check run while the tickets resume
 */
export async function answerNbf3(made: Awaited<ReturnType<typeof batchWithQuestions>>, order: Record<string, unknown>, whileWorking: WhileWorking = () => {}) {
  const { status, pool, plan, dir: directory } = made;
  status.set(herdrName(BATCH), "working");
  await pool.tick();
  whileWorking();
  answeredPlan(plan, directory, order);
  status.set(herdrName(BATCH), "idle");
  await pool.tick();
  await settled();
}

function answeredPlan(plan: string, directory: string, order: Record<string, unknown>) {
  rmSync(join(plan, "NBF-3", "QUESTION.md"));
  put(join(plan, "NBF-3", "NBF-3-0001-plan-layout.md"), "# Layout\n");
  put(join(plan, "order.json"), JSON.stringify(order));
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
}

/**
 * A batch of NBF-1..NBF-4 planned together whose run wrote `planned`: NBF-1 and NBF-2 have plans, and NBF-3 and NBF-4 each a QUESTION.md. The clock is real, so the pool
 * can tell what a person writes after the run parks from what it parked on. Returns the setup, with the tracker's log of what it attached and the order it recorded.
 * @param max the most runs the pool starts at once
 */
export async function batchWithQuestions(max = 1) {
  const tracker = batchTracker();
  const made = setup({ max, keys: BATCH_KEYS, tickets: BATCH_PLANNER, source: tracker.tracker, planFirst: BATCH_KEYS, batch: true, now: Date.now });
  await made.pool.tick();
  const directory = batchDirectory(made.settings, BATCH);
  const plan = join(directory, "plan");
  writeBatchPlannerFiles(plan, directory);
  made.status.set(herdrName(BATCH), "idle");
  await made.pool.tick();
  await settled();
  return { ...made, ...tracker, dir: directory, plan };
}

function writeBatchPlannerFiles(plan: string, directory: string) {
  put(join(plan, "NBF-1", "NBF-1-0001-plan-libs.md"), "# Libs\n");
  put(join(plan, "NBF-2", "NBF-2-0001-plan-netbox.md"), "# Netbox\n");
  put(join(plan, "NBF-3", "QUESTION.md"), "Which layout does the design mean?");
  put(join(plan, "NBF-4", "QUESTION.md"), "Which of the two repositories?");
  put(join(plan, "order.json"), JSON.stringify({ "NBF-1": { repo: "nbl-ui-platform-libs", after: [] }, "NBF-2": { repo: "nbl-ui-netbox", after: ["NBF-1"] }, "NBF-3": { repo: null, after: [] }, "NBF-4": { repo: null, after: [] } }));
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
}
/**
 * A tracker that takes plans and records the blockers the board adds, reading them back as Linear would.
 * @param base the tracker the batch's reads fall back to
 */
export function batchTracker(base: TicketSource = source) {
  const attached: string[] = [];
  const relations = new Map<string, string[]>();
  const tracker: TicketSource = {
    ...base,
    attachPlan: async (key) => { attached.push(key); return null; },
    addBlockers: async (key, blockerKeys) => { relations.set(key, [...(relations.get(key) ?? []), ...blockerKeys]); },
    blockers: async (keys) => new Map(keys.map((key) => [key, (relations.get(key) ?? []).map((blocker) => ({ key: blocker, state: "unstarted", status: "Planned", pulls: {} }))])),
  };
  return { tracker, attached, relations };
}

/** A batch with questions, room for every run, its saved session on disk, and its pane closed by the person: tickets NBF-3 and NBF-4 are finished and Talk is offered on them. */
export async function batchToTalkTo() {
  const made = await batchWithQuestions(4);
  saveBatchSession(made);
  await made.pool.close("NBF-3");
  made.status.delete(herdrName(BATCH));
  return made;
}

/**
 * Writes the transcript of the batch's session, where Claude Code files a session that ran in the batch's folder, so a talk session can resume it.
 * @param made the batch's setup
 * @param made.root the folder the session's transcript is written under
 * @param made.settings the settings of the batch's run
 * @param id the session's id
 */
function saveBatchSession(made: BatchSessionMade, id = "session-batch") {
  const folder = batchFolder(made.settings, BATCH);
  const project = join(made.root, "transcripts", folder.replaceAll(/[^A-Za-z0-9]/g, "-"));
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, `${id}.jsonl`), `{"cwd":${JSON.stringify(folder)}}\n`);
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
