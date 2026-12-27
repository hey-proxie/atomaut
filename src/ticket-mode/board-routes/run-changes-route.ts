// @ts-check
/**
 * `GET /api/run-changes?since=<epoch ms>`: what happened to every run after `since`, when each live run last did something, and the automatic answers since the last read (HEY-52; `asked` opens them at an earlier `since`), for the MCP's `check_in`. It changes nothing but
 * the stored time of that read.
 * The ticket hook refuses it to every run (`BOARD_HOST_ROUTE_REFUSAL`), as it does every route in `mcp-routes.ts`.
 * @module
 */
import { readAutoAnswers } from "../auto-answers/record.ts";
import type { KeptAnswer, Window } from "../auto-answers/record.types.ts";
import { isOverruling } from "../pool/pool-answer.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { ListedAnswers, RecordRead, RunChange, RunChangesDependencies, RunChangesRead, RunChangesRequest } from "./run-changes-route.types.ts";
import { runLastEvent } from "../stalls/detect.ts";
import { paperworkHoldsNow } from "../paperwork/held-now.ts";
import { countSendBacks, loadSendBacks } from "../paperwork/send-backs.ts";
import type { SendBackCounts } from "../paperwork/send-backs.types.ts";
import type { RunEventKind } from "../queue/run-log.types.ts";
import type { LastEvent } from "../stalls/detect.types.ts";

/** The kinds of event that are news at a check-in: a run started or ended, a pull request merged, a run handed to a person. */
const NEWS: ReadonlySet<RunEventKind> = new Set<RunEventKind>(["started", "finished", "merged", "needs-you"]);

/** The most changes one read answers: the newest. */
export const CHANGES_MAX = 200;

/**
 * The route's answer, or undefined for any other request and on a board that serves no queue.
 * @param dependencies the board's clock and queue
 * @param request the method, path and query asked with
 * @param request.method the request's method, which must be `GET`
 * @param request.path the request's path, which must be `/api/run-changes`
 * @param request.query the request's query, with `since`, and `asked` when the caller chose it
 */
export function runChangesRoute(dependencies: RunChangesDependencies, { method, path, query }: RunChangesRequest): [number, unknown] | undefined {
  if (method !== "GET" || path !== "/api/run-changes" || dependencies.queue === undefined) return undefined;
  const since = Number(query.get("since") ?? NaN);
  if (!Number.isFinite(since)) return [400, { error: "since must be a time in milliseconds since the epoch" }];
  const queue = dependencies.queue();
  const read: RunChangesRead = { changes: changesAfter(queue, since), latest: latestOf(queue, dependencies), ...stateReadsOf(dependencies, queue, { since, isAsked: query.has("asked") }) };
  return [200, read];
}

/** The `sendBacks` since `since`, the `paperworkHolds` and the `autoAnswers` of the answer, for a board with a `stateDir`: `now` times the read, `queue` says how each answer is overruled, and `window` is where the caller asked from. */
function stateReadsOf({ stateDir, now }: RunChangesDependencies, queue: Queue, window: Window): Pick<RunChangesRead, "sendBacks" | "paperworkHolds" | "autoAnswers"> {
  if (stateDir === undefined) return {};
  return { sendBacks: countedSendBacks(stateDir, window.since), paperworkHolds: paperworkHoldsNow(stateDir), autoAnswers: listedAnswers({ stateDir, now }, queue, window) };
}

/** The automatic answers under `stateDir` of the `window` ({@link readAutoAnswers}), which `now` times, each with the way a person overrules it on `queue`; null when their record cannot be read. */
function listedAnswers({ stateDir, now }: RecordRead, queue: Queue, window: Window): ListedAnswers | null {
  try {
    const read = readAutoAnswers(stateDir, window, now());
    return { since: read.since, answers: read.answers.map((kept) => ({ ...kept, overruleBy: overruleBy(queue.entries, kept) })) };
  } catch {
    return null;
  }
}

/** The answer route while the run of ticket `key` among `entries`, answered `at`, can still take an answer that replaces this one, else a decision on the ticket. PURE. */
function overruleBy(entries: readonly Entry[], { key, at }: KeptAnswer): "answer" | "decision" {
  const entry = entries.find((each) => each.ticket.key === key);
  return entry?.autoAnswer?.at === at && isOverruling(entry) ? "answer" : "decision";
}

/** The counts since `since` of the record under `stateDirectory`, or null when it cannot be read. */
function countedSendBacks(stateDirectory: string, since: number): SendBackCounts | null {
  try {
    return countSendBacks(loadSendBacks(stateDirectory), since);
  } catch {
    return null;
  }
}

/**
 * The news of every run log of `queue` after `since`, oldest first, the newest {@link CHANGES_MAX} of them. PURE.
 * @param queue the queue whose run logs are read
 * @param since the time, in ms, the changes come after
 */
function changesAfter(queue: Queue, since: number): RunChange[] {
  const news = Object.entries(queue.runLog ?? {}).flatMap(([key, log]) =>
    log.filter(({ at, kind }) => at > since && NEWS.has(kind)).map((event): RunChange => ({ ...event, key })));
  return news.toSorted((one, two) => one.at - two.at).slice(-CHANGES_MAX);
}

/**
 * By ticket key, the newest thing each starting or running run of `queue` did, as the stall check reads it, with each running run's transcript times where the board's pool reads them (HEY-427).
 * @param queue the queue the runs are on
 * @param dependencies the board's clock and transcript read
 * @param dependencies.now the board's clock
 * @param dependencies.transcriptAt when a run's transcripts last grew
 */
function latestOf(queue: Queue, { now, transcriptAt }: RunChangesDependencies): Record<string, LastEvent> {
  const reads = { queue, pulls: new Map(), now: now(), timeouts: { run: 0, pull: 0 }, ...(transcriptAt === undefined ? {} : { transcriptAt }) };
  const live = queue.entries.filter(({ phase }) => phase === "starting" || phase === "running");
  return Object.fromEntries(live.flatMap((entry) => {
    const last = runLastEvent(entry, reads);
    return last === null ? [] : [[entry.ticket.key, last]];
  }));
}
