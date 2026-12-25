import { useEffect, useMemo, useRef, useState } from "react";
import { looksLikeRestart } from "../../../src/ticket-mode/board-view/reconnect.ts";
import { startPolling } from "./poller.ts";
import type { Poller } from "./poller.types.ts";
import { POLL_MS } from "./poll-schedule.ts";
import { readCached, writeCached } from "./session-cache.ts";
import type { ViewConnection } from "./types.ts";
import type { AnswerHeldRequest, CurrentDataRequest, FailedAnswer, Held, HeldPollRequest, IsEmpty, Latest, Poll, PollOptions, PollRead, PollState, PollView, UsePollRunRequest, ViewAfterRequest } from "./use-poll.types.ts";

const isEmptyList = (data: unknown): boolean => Array.isArray(data) && data.length === 0;

const LOADING = { state: "loading", data: null, refusal: null, cached: false } as const;


/**
 * What a view is held under: the connection it was read from.
 * @param connection the connection the view was read from, or null
 */
const keyOf = (connection: ViewConnection | null): string => (connection === null ? "" : `${connection.kind}:${connection.name}`);

/**
 * The data a failure leaves shown: what the page already holds, which is at least as new as the proxy's copy, since it wrote that copy from those same answers; else, for a page that has
 * read nothing yet, the proxy's last known answer of an instance it cannot reach.
 * @param before the view the page holds before the failure
 * @param answer the failed answer
 */
export const dataAfterFailure = <T,>(before: PollView<T>, answer: FailedAnswer<T>): T | null => before.data ?? (answer.unreachable ? (answer.lastKnown?.data ?? null) : null);

/**
 * A page's data from one of the client's reads, polled (see `startPolling`) while the page is shown. It starts from the answer the tab kept for the read (`cached`), else from `loading`, and
 * keeps each good answer for the next page. A change of connection drops the read in flight and starts again from that connection's kept answer or `loading`, so one connection's data never lands on another's view. `keep` false leaves the answers out of the tab (see `PollOptions`). `refresh` is "Check now": it reads at once and starts the backoff over, so a failure it
 * meets waits 2s before the next read. A page that has read nothing yet and finds its SSH connection unreachable shows the proxy's last known data, if it kept any. `current` is for a click on a link built from the data (a run's terminal): the held data while it was read no
 * more than one poll interval ago, else a read made now, resolving to its data, or to null when that read fails. The kept answer is looked up once per connection and path, not on every render, since the queue's is large. A read that is not made holds no kept answer: there is nothing to refresh it.
 * @param read the client's read, which names its path
 * @param options the connection and the options the read is polled with
 * @param options.connection the connection the read is made on, or null
 * @param options.isEmpty whether a good answer is nothing here
 * @param options.repeat whether the read is made again after each answer
 * @param options.maxWaitMs the longest wait between reads while they fail
 * @param options.enabled whether the read is made at all
 * @param options.keep whether the answers are kept in the tab
 */
export function usePoll<T>(read: PollRead<T>, { connection, isEmpty = isEmptyList, repeat = true, maxWaitMs, enabled = true, keep = true }: PollOptions<T>): Poll<T> {
  const connectionKey = keyOf(connection);
  const start = useMemo(() => startOf(connection, enabled ? read.path : undefined, isEmpty), [connectionKey, read.path, enabled]);
  const [held, setHeld] = useState<Held<T>>(start);
  const poller = useRef<Poller<T> | undefined>(undefined);
  const latest = useRef<Latest<T>>({ read, isEmpty, connection, held, maxWaitMs, start, keep });
  useEffect(() => { latest.current = { read, isEmpty, connection, held, maxWaitMs, start, keep }; });
  usePollRun<T>({ enabled, repeat, connectionKey, latest, setHeld, setPoller: (running) => { poller.current = running; } });
  const shown = held.connectionKey === connectionKey ? held : start;
  return { ...shown.view, readAt: shown.readAt, refresh: () => void poller.current?.refresh(), current: () => currentData({ latest, poller, connectionKey }) };
}

function usePollRun<T>({ enabled, repeat, connectionKey, latest, setHeld, setPoller }: UsePollRunRequest<T>): void {
  useEffect(() => {
    if (!enabled) return;
    const running = startHeldPolling({ latest, setHeld, connectionKey, repeat });
    setPoller(running);
    return () => {
      running.stop();
      setPoller(undefined);
    };
  }, [connectionKey, repeat, enabled]);
}

function startHeldPolling<T>({ latest, setHeld, connectionKey, repeat }: HeldPollRequest<T>): Poller<T> {
  return startPolling<T>({
    read: (signal) => latest.current.read(signal),
    repeat,
    maxWaitMs: () => latest.current.maxWaitMs?.() ?? Infinity,
    onAnswer: (answer) => answerHeld({ latest, setHeld, connectionKey, answer }),
  });
}

function answerHeld<T>({ latest, setHeld, connectionKey, answer }: AnswerHeldRequest<T>): void {
  const { read: { path }, connection: answered, keep: kept } = latest.current;
  if (kept && path !== undefined && answer.ok) writeCached(answered, path, answer.data);
  setHeld((before) => {
    const prior = before.connectionKey === connectionKey ? before : latest.current.start;
    return { connectionKey, view: viewAfter({ before: prior.view, answer, isEmpty: latest.current.isEmpty, connection: latest.current.connection }), readAt: answer.ok ? Date.now() : prior.readAt };
  });
}

async function currentData<T>({ latest, poller, connectionKey }: CurrentDataRequest<T>): Promise<T | null> {
  const { view } = latest.current.held;
  if (view.data !== null && isFresh(latest.current.held, connectionKey)) return view.data;
  const answer = await poller.current?.refresh();
  return answer?.ok ? answer.data : null;
}

/**
 * The view an answer makes, given the one before it.
 * @param options the view before the answer, the answer and the connection it was read from
 * @param options.before the view before the answer
 * @param options.answer the server's answer to the read, good or failed
 * @param options.isEmpty whether a good answer is nothing here
 * @param options.connection the connection the answer was read from, or null
 */
function viewAfter<T>({ before, answer, isEmpty, connection }: ViewAfterRequest<T>): PollView<T> {
  if (answer.ok) return { state: isEmpty(answer.data) ? "empty" : "ready", data: answer.data, refusal: null, cached: false };
  return { state: failureOf(connection, answer), data: dataAfterFailure(before, answer), refusal: answer.refusal, cached: before.cached };
}

/**
 * The state a failed answer makes: unreachable for an SSH remote its proxy cannot reach, reconnecting for a restart, and an error for anything the server answered with.
 * @param connection the connection the answer was read from, or null
 * @param answer the failed answer, with its status and refusal
 */
function failureOf(connection: ViewConnection | null, answer: FailedAnswer<unknown>): PollState {
  if (answer.unreachable) return "unreachable";
  return looksLikeRestart(connection, answer.status, answer.refusal) ? "reconnecting" : "error";
}

/**
 * Whether data read for `connectionKey` was read no more than one poll interval ago, so a link built from it can be trusted.
 * @param held the data held and when it was read
 * @param connectionKey the connection the data must have been read for
 */
function isFresh<T>(held: Held<T>, connectionKey: string): boolean {
  if (held.connectionKey !== connectionKey || held.readAt === null) return false;
  return Date.now() - held.readAt <= POLL_MS;
}

/**
 * Where a read for `connection` starts: the answer the tab kept for its path, drawn at once and read again, else `loading`.
 * @param connection the connection the read is made on, or null
 * @param path the read's path, which the kept answer is held under
 * @param isEmpty whether a good answer is nothing here
 */
function startOf<T>(connection: ViewConnection | null, path: string | undefined, isEmpty: IsEmpty<T>): Held<T> {
  const connectionKey = keyOf(connection);
  const kept = path === undefined ? null : readCached<T>(connection, path);
  if (kept === null) return { connectionKey, view: LOADING, readAt: null };
  return { connectionKey, view: { state: isEmpty(kept.data) ? "empty" : "ready", data: kept.data, refusal: null, cached: true }, readAt: kept.readAt };
}
