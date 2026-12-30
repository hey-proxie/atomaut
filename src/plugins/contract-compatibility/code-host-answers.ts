/**
 * A code host's answers as core reads them. Code host contract 5.12 says each "nothing" one way; a host of 5.11 or older still answers `null`, and it is turned into the 5.12 wording here,
 * where the answer is received, and nowhere else: a word of its own where `null` meant something a field left out does not (`verdictAtHead`, `bodyEditedAt`), and the field left out elsewhere.
 */
import { withoutNulls } from "../../lib/received.ts";
import type { CiRun, CodeHost, PullFeedback } from "../contracts/code-host.ts";
import type { ReviewState } from "../contracts/code-host/review.types.ts";
import type { PullRecord } from "../contracts/code-host-pull-record.types.ts";
import type { CodeHostRows } from "../contracts/code-host-rows.types.ts";
import { hasFeatures } from "../has-features.ts";
import type { Method, Present, Receive } from "./code-host-answers.types.ts";
import { ASYNC_ROW_ANSWERS, presentedReviewState, ROW_ANSWERS } from "./code-host-row-answers.ts";

/** The words 5.12 gives a `null` of 5.11 that is not the same as a field left out. */
const NAMED_NONE: Readonly<Partial<PullFeedback>> = { verdictAtHead: "none", bodyEditedAt: "never" };

/** What each host is received as, so that one host stays one object to every caller, which keeps what it has read by it. */
const RECEIVED = new WeakMap<CodeHost, CodeHost>();

/**
 * `host`, its pull request and CI run answers worded as this core reads them. An operation it does not have stays absent.
 * @param host the code host a plugin built
 */
export function receivingCodeHost(host: CodeHost): CodeHost {
  const received = RECEIVED.get(host) ?? (Object.assign({}, inheritedMethodsOf(host), host, feedbackReadOf(host), recordReadOf(host), runReadOf(host), reviewReadsOf(host), rowReadsOf(host)) as CodeHost);
  RECEIVED.set(host, received);
  return received;
}

/**
 * The methods `host` has from a class, each still called on `host`, so that one built from a class keeps what only it can reach. A plain object has none.
 * @param host the code host a plugin built
 */
function inheritedMethodsOf(host: object): Record<string, unknown> {
  const prototype: object | null = Object.getPrototypeOf(host);
  if (prototype === null || prototype === Object.prototype) return {};
  return { ...inheritedMethodsOf(prototype), ...boundMethodsOf(prototype, host) };
}

/**
 * The methods `prototype` declares, bound to `host`.
 * @param prototype one link of the host's prototype chain
 * @param host what they are called on
 */
function boundMethodsOf(prototype: object, host: object): Record<string, unknown> {
  const names = Object.getOwnPropertyNames(prototype).filter((name) => name !== "constructor" && typeof Object.getOwnPropertyDescriptor(prototype, name)?.value === "function");
  return Object.fromEntries(names.map((name) => [name, (Reflect.get(prototype, name) as Method).bind(host)]));
}

const feedbackReadOf = (host: CodeHost): Partial<CodeHost> => (host.readPullFeedback === undefined ? {} : {
  readPullFeedback: async (...asked) => {
    const feedback = await host.readPullFeedback(...asked);
    return feedback === null ? null : currentFeedback(feedback);
  },
});

const recordReadOf = (host: CodeHost): Partial<CodeHost> => (hasFeatures(host, "readPullRecord") ? {
  readPullRecord: async (url) => {
    const record = await host.readPullRecord(url);
    return record === null ? null : currentRecord(record);
  },
} : {});

const runReadOf = (host: CodeHost): Partial<CodeHost> => (hasFeatures(host, "readCiRun") ? {
  readCiRun: async (repository, runId) => {
    const run = await host.readCiRun(repository, runId);
    return run === null ? null : currentRun(run);
  },
} : {});

const reviewReadsOf = (host: CodeHost): Partial<CodeHost> => ({
  ...(host.readReviewState !== undefined && { readReviewState: async (...asked) => presentedReviewState(await host.readReviewState(...asked)) as ReviewState | null }),
  ...(host.peekReviewState !== undefined && { peekReviewState: (url: string) => presentedReviewState(host.peekReviewState?.(url) ?? null) as ReviewState | null }),
});

const rowReadsOf = (host: CodeHost): Partial<CodeHost> => (typeof host.rows === "object" && host.rows !== null ? { rows: receivingRows(host.rows) } : {});

/**
 * `rows`, each operation it has still called on it and its answer received by {@link ROW_ANSWERS}.
 * @param rows the row operations a plugin built
 */
function receivingRows(rows: CodeHostRows): CodeHostRows {
  const sync = receivedOperations(rows, ROW_ANSWERS, (answered, present) => present(answered));
  const later = receivedOperations(rows, ASYNC_ROW_ANSWERS, async (answered, present) => present(await answered));
  return Object.assign({}, inheritedMethodsOf(rows), rows, sync, later) as CodeHostRows;
}

/**
 * The operations of `rows` that `answers` names, each answering what `receive` makes of its answer.
 * @param rows the row operations a plugin built
 * @param answers how each operation's answer is received
 * @param receive how that is applied to what the operation answered
 */
function receivedOperations(rows: CodeHostRows, answers: Readonly<Record<string, Present>>, receive: Receive): Record<string, unknown> {
  return Object.fromEntries(Object.entries(answers).flatMap(([name, present]) => {
    const operation: unknown = Reflect.get(rows, name);
    return typeof operation === "function" ? [[name, (...asked: unknown[]) => receive(Reflect.apply(operation, rows, asked), present)]] : [];
  }));
}

/**
 * `feedback` as 5.12 words it.
 * @param feedback what the host answered
 */
function currentFeedback(feedback: PullFeedback): PullFeedback {
  const named = Object.entries(NAMED_NONE).filter(([field]) => feedback[field as keyof PullFeedback] === null);
  return { ...withoutNulls(feedback, ["commentReviewAtHead"]), ...Object.fromEntries(named) };
}

/**
 * `record` as 5.12 words it: no removal by the merge queue, and no actor or commit of a hold event, is a field left out.
 * @param record what the host answered
 */
function currentRecord(record: PullRecord): PullRecord {
  const events = record.holdEvents?.map((event) => withoutNulls(event, ["actor", "commit"]));
  return { ...withoutNulls(record, ["queueRemoval"]), ...(events !== undefined && { holdEvents: events }) };
}

/**
 * `run` as 5.12 words it: a time the host does not give is a field left out.
 * @param run what the host answered
 */
function currentRun(run: CiRun): CiRun {
  const jobs = run.jobList?.map((job) => withoutNulls(job, ["completedAt", "createdAt"]));
  return { ...withoutNulls(run, ["startedAt"]), ...(jobs !== undefined && { jobList: jobs }) };
}
