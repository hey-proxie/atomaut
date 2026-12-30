/** A new-ticket writer run, and the draft run and worker outcome the ticket tests drive. */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../../lib/present.ts";
import { poolWorkSettled, until } from "../../pool-settle/pool-settled-fixture.ts";
import { queueWriter, writerOf } from "../../queue-store/queue.ts";
import { CREATED_FILE } from "../../run-filing/writer/created-tickets.ts";
import { writerDirectory } from "../../ticket-source/ticket-paths.ts";
import { herdrName, ticketDirectory } from "../pool.ts";
import { agentIs, setup } from "./run-setup-fixture.test.support.ts";
import { source } from "./run-setup-fixture/default-tracker.test.support.ts";
import { approvedPr } from "./run-setup-fixture/pull-urls.test.support.ts";
import type { QueueStore } from "./run-setup-fixture/queue-store.test.support.types.ts";
import type { DraftOptions, EndWithGiven, FilesThenEnds, WriterRequest, WritingGiven } from "./tracker-and-writer-fixture.test.support.types.ts";

export const WRITER = { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." } };
export const WRITER_REQUEST: WriterRequest = { id: "w1", request: "Show the requests a person made", mode: "quick", placement: "manual", form: { repo: "nbl-ui-netbox" } };

/**
 * A new-ticket run started and seen working: its agent is under way, and the test drives what it does next.
 * @param request the fields of the request, over the defaults
 */
export async function workingRun(request: Partial<typeof WRITER_REQUEST> = {}) {
  const fixture = writing({ request });
  await fixture.pool.tick();
  await agentIs(fixture, fixture.name, "working");
  return fixture;
}

/**
 * A pool with `request` queued as a new-ticket run, and the queue unpaused: its run's folder and herdr name are the test's to read.
 * The board's callback is called once the tracker is read, and asks whether the run is still wanted just before it adds the tickets.
 * @param options the options the call is given, each named below
 * @param options.request the fields of the request, over the defaults
 * @param options.tickets the ticket settings written into the machine's settings file
 * @param options.tracker the tracker the run's tickets are read through
 * @param options.now the clock the pool reads, or the default when omitted
 * @param options.queueWritten the board's callback that queues the run's tickets
 */
export function writing({ request = {}, ...given }: { request?: Partial<typeof WRITER_REQUEST> } & WritingGiven = {}) {
  const { tickets = WRITER, tracker = source, now, queueWritten } = given;
  const context = setup({ max: 2, keys: [], tickets: tickets, source: tracker, now, queueWritten });
  context.store.set(queueWriter(context.store.get(), { ...WRITER_REQUEST, ...request }, 0));
  const name = herdrName(`writer-${request.id ?? WRITER_REQUEST.id}`);
  return { ...context, name, dir: writerDirectory(context.settings, request.id ?? WRITER_REQUEST.id), run: () => present(writerOf(context.store.get(), request.id ?? WRITER_REQUEST.id), "the writer run of the request") };
}

/**
 * The record the hook keeps for the keys a run's agent files: one key per line, as the PostToolUse hook appends each (A11-135).
 * @param keys the ticket keys the agent filed, in order
 */
export const recordOf = (keys: readonly string[]): string => keys.map((key) => `${JSON.stringify({ identifier: key })}\n`).join("");

/**
 * The record the hook keeps as the run's agent files each ticket, written into the run's folder.
 * @param directory the run's folder
 * @param keys the ticket keys the agent filed, in order
 */
export function recordFiled(directory: string, keys: readonly string[]): void {
  writeFileSync(join(directory, CREATED_FILE), recordOf(keys));
}

/**
 * A run started, whose agent files `record` and writes `outcome` and then goes `end`: the run's outcome is read once it is idle (A11-135).
 * @param fixture the run's setup
 * @param given the options the call is given, each named below
 * @param given.record the record the agent files its tickets in
 * @param given.outcome the outcome the agent writes last
 * @param given.end the state the agent goes to once it has written it
 */
export async function filesThenEnds(fixture: ReturnType<typeof writing>, given: FilesThenEnds): Promise<void> {
  const { record, outcome, end, heldAt } = given;
  await fixture.pool.tick();
  writeFileSync(join(fixture.dir, CREATED_FILE), record);
  leaveOutcome(fixture.dir, outcome);
  await agentIs(fixture, fixture.name, "working");
  await agentIs(fixture, fixture.name, end);
  await (heldAt === undefined ? writerSettled() : until(heldAt, "the call the test holds"));
}

/** Let the reads a finished writer run makes (each filed ticket read back from the tracker) settle. */
export async function writerSettled(): Promise<void> {
  await poolWorkSettled();
}

/**
 * The outcome a writer run's agent writes last: `created` with the keys it filed, or `needs-human` with its reason.
 * @param directory the run's folder
 * @param outcome the outcome to write
 */
export function leaveOutcome(directory: string, outcome: Record<string, unknown>): void {
  writeFileSync(join(directory, "outcome.json"), JSON.stringify(outcome));
}

/**
 * Gives the run `key` a blocker whose pull request is on `branch`, as a run stacked on that blocker keeps (`queue.ts`'s `ended` keeps its blockers).
 * @param store the queue the run is in
 * @param store.get the queue as it is now
 * @param store.set the queue written back
 * @param key the ticket key of the run
 * @param branch the branch the blocker's pull request is on
 */
export function withBlockerOn(store: QueueStore, key: string, branch: string) {
  const queue = store.get();
  const blocker = { key: "NBF-0", state: "started", status: "In Review", branch, pulls: {} };
  store.set({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === key ? { ...entry, blockers: [blocker] } : entry)) });
}

/**
 * The run's worker writes `outcome` in `dir`, goes idle under `name`, and the pool's next tick reads it.
 * @param run the pool and the status map the worker is read from
 * @param given the options the call is given, each named below
 * @param given.dir the run's folder
 * @param given.name the herdr name of the worker
 * @param given.outcome the outcome the worker writes
 */
export async function endWith(run: Pick<ReturnType<typeof setup>, "pool" | "status">, given: EndWithGiven) {
  const { dir, name, outcome } = given;
  writeFileSync(join(dir, "outcome.json"), JSON.stringify(outcome));
  await agentIs(run, name, "idle");
}

/**
 * A pool whose one run, NBF-1, ended with a draft pull request, as `approvedRun` has it, before anyone approves it.
 * @param options the options of the pool
 * @param options.transcript whether the run's transcript is written, true by default
 */
export async function draftOfNbf1(options: DraftOptions = {}) {
  const context = setup({ max: 1, keys: ["NBF-1"] });
  await context.pool.tick();
  writeDraftOutcome(context);
  if (options.transcript !== false) writeDraftTranscript(context.root);
  await context.pool.tick();
  clearAfterDraft(context);
  return { ...context, dir: ticketDirectory(context.settings, "NBF-1") };
}

function writeDraftOutcome(context: ReturnType<typeof setup>) {
  context.status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDirectory(context.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "draft-pr", prs: [approvedPr] }));
}

function writeDraftTranscript(root: string) {
  mkdirSync(join(root, "transcripts", "-Users-me-work"), { recursive: true });
  writeFileSync(join(root, "transcripts", "-Users-me-work", "session-t-nbf-1.jsonl"), "{}\n");
}

function clearAfterDraft(context: ReturnType<typeof setup>) {
  context.status.delete(herdrName("NBF-1"));
  const { calls } = context.fakeHerdr;
  calls.length = 0;
}
