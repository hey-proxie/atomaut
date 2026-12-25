// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a board over an in-memory queue, the fake code host and a temporary state folder; nothing is spawned
/** A board for the tests of the merged-pull-request pass (HEY-171): finished runs that hold pull requests, the fake code host, and a clock. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost, fakePullUrl } from "../../plugins/fakes/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry, PullRequest, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import type { Ticket } from "../ticket-source/source.ts";
import type { FinishedRun, QueueStoreReader } from "./fixture.types.ts";

/** The time the board reads, which a test moves. */
export const T0 = Date.parse("2026-12-17T13:00:00Z");
export const MINUTE = 60_000;

/** The repository of the pull requests the tests hold. */
export const REPOSITORY = "o/r";

/** The address of pull request `number` of {@link REPOSITORY}. */
export const pullUrl = (number: number): string => fakePullUrl(REPOSITORY, number);

/** The commit the fake host says merged a pull request. */
export const COMMIT = "c".repeat(40);

/**
 * A ticket as the tracker lists it.
 * @param key the ticket's key
 * @param over the fields to set beside the defaults
 */
export const ticketOf = (key: string, over: Partial<Ticket> = {}): Ticket => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Todo", statusType: "unstarted", statusOrder: 0, team: "T", project: null, priority: 0, parent: null, ...over });

/**
 * A board of `runs` over the fake code host, with the queue and the clock a test moves, and each run's folder holding the `outcome.json` the worker wrote.
 * @param runs the finished runs
 * @param extra the fields of the queue to set beside its entries
 */
export function board(runs: readonly FinishedRun[], extra: Partial<Queue> = {}) {
  const stateDirectory = temporaryDirectory("pull-merges-");
  const codeHost = createFakeCodeHost();
  let queue: Queue = { ...emptyQueue(3), entries: runs.map(entryOf), ...extra };
  const clock = { now: T0 };
  const settings = { stateDir: stateDirectory, worktreeRoot: join(stateDirectory, "worktrees") };
  const store = { get: () => queue, set: (next: Queue) => { queue = next; } };
  const context = { settings, store, codeHost, now: () => clock.now, deps: {} } as unknown as PoolContext;
  for (const run of runs) writeOutcome(stateDirectory, run);
  return { ctx: context, stateDir: stateDirectory, codeHost, clock, store, outcomePath: (key: string) => join(stateDirectory, "tickets", key, "outcome.json") };
}

/**
 * The finished run `run` describes, as the queue holds it.
 * @param run the run to describe: its ticket, pull requests, the states the tracker reads them in, and how it ended
 */
function entryOf(run: FinishedRun): Entry {
  const prs: PullRequest[] = run.pulls.map((number) => ({ repo: "r", url: pullUrl(number) }));
  const outcome = run.kind === "needs-human" ? { kind: "needs-human" as const, reason: "asks" } : { kind: "ready-pr" as const, prs, reason: "Opened the pull request" };
  const pullStates = Object.fromEntries(run.pulls.map((number) => [pullUrl(number), run.states?.[number] ?? "open"]));
  return { ticket: ticketOf(run.key), repos: [], model: "sonnet", effort: "high", phase: "finished", startedAt: T0 - 3 * 60 * MINUTE, finishedAt: run.finishedAt ?? T0 - 30 * MINUTE, outcome, pullStates, ...(run.kind === "needs-human" ? { review: prs } : {}) } as unknown as Entry;
}

/**
 * The `outcome.json` a worker wrote for `run`: `ready-pr` naming its pull requests.
 * @param stateDirectory the board's state directory
 * @param run the run to describe: its ticket, pull requests, the states the tracker reads them in, and how it ended
 */
function writeOutcome(stateDirectory: string, run: FinishedRun): void {
  const directory = join(stateDirectory, "tickets", run.key);
  mkdirSync(directory, { recursive: true });
  const prs = run.pulls.map((number) => ({ repo: "r", url: pullUrl(number) }));
  const outcome = run.kind === "needs-human" ? { kind: "needs-human", reason: "asks", escalation: "access" } : { kind: "ready-pr", prs, reason: `Opened PR ${run.pulls.join(", ")}` };
  writeFileSync(join(directory, "outcome.json"), `${JSON.stringify(outcome, null, 2)}\n`);
}

/**
 * The `merged` events of ticket `key`'s log as the queue holds them.
 * @param store the queue's store
 * @param key the ticket's key
 */
export const mergedEvents = (store: QueueStoreReader, key: string) => (store.get().runLog?.[key] ?? []).filter((event) => event.kind === "merged");
