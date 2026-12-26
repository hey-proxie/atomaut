import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { isRestartLike } from "../../../src/ticket-mode/board-view/reconnect.ts";
import type { Client } from "../api/client.ts";
import { readCached, writeCached } from "../api/session-cache.ts";
import type { PluginsAnswer, ViewConnection } from "../api/types.ts";
import { dataAfterFailure } from "../api/use-poll.ts";
import { nextDelay } from "../api/poll-schedule.ts";
import { useShell } from "../shell/ShellProvider.tsx";
import type { Answer } from "../api/answer.types.ts";
import type { PollView } from "../api/use-poll.types.ts";
import type { AnswerReadArguments, Attempt, FailedAnswer, FailureState, Held, HeldAfterArguments, PluginsReadProps, PluginsReadValue, ReadAgainTimerArguments, ReadOfInstanceProps } from "./PluginsRead.types.ts";

const PluginsReadContext = createContext<PluginsReadValue | null>(null);

const LOADING: PollView<PluginsAnswer> = { state: "loading", data: null, refusal: null, cached: false };

/** How often the plugins are read again while the instance runs their checks (A11-270). */
export const CHECKING_MS = 2_000;

/**
 * Whether the instance is still running the checks of the view's answer: it has none yet, is running them again, or has a plugin it has not read yet.
 * @param view the page's plugins view
 */
const isChecking = (view: PollView<PluginsAnswer>): boolean => view.state === "ready" && view.data !== null && (view.data.checking || view.data.checkedAt === null || hasUnread(view.data));

/** Whether a plugin of the `answer` is not read yet: the instance runs its checks again by itself, so the page reads again until it has. */
const hasUnread = (answer: PluginsAnswer): boolean => answer.concerns.some(({ plugins }) => plugins.some(({ unread }) => unread));

/** What the plugins are before the connections are known: nothing read, and nothing to read it of. */
export const NOT_READ_YET: PluginsReadValue = { ...LOADING, refresh: () => undefined };

/**
 * The page's one read of the plugins, for the page and the badge beside it to share. It starts when the shell knows which instance it is showing: a read made before that would go to this
 * machine's board, whatever instance is chosen. (The shell's own provider swaps its element type at that moment too, so everything beneath it starts afresh then anyway.)
 * @param props the page's props
 * @param props.children the page the read is provided to
 */
export function PluginsRead({ children }: PluginsReadProps) {
  const { connectionsReady } = useShell();
  return connectionsReady ? <ReadOfInstance>{children}</ReadOfInstance> : <PluginsReadContext.Provider value={NOT_READ_YET}>{children}</PluginsReadContext.Provider>;
}

function ReadOfInstance({ children }: ReadOfInstanceProps) {
  return <PluginsReadContext.Provider value={usePluginsRead()}>{children}</PluginsReadContext.Provider>;
}

/**
 * `/api/plugins`, read once per connection and again when `refresh` asks (the page's Retry and "Read the plugins again", and after an action). It is NOT polled on the shell's cadence and a
 * failure is NOT retried on a backoff, which `usePoll` does even with `repeat: false`: a read can start the plugins' doctor checks (`security`, `claude mcp list`, `gh`) on the instance, and
 * reading again by itself would start them over and over for as long as a page stays open. The shell's own queue poll is what notices the instance has gone. Never an empty answer: an instance with no plugin still has its concerns.
 * ONE FAILURE IS RETRIED: the instance that did not answer (it is restarting, or took longer than the page's service waits). The page says "Reconnecting…", which promises it, so it reads again after
 * 2 seconds, and after twice as long each time it still finds nothing, up to a minute (A11-211's backoff), and stops at the first answer. An answer that is a refusal is not retried.
 * AN ANSWER WHOSE CHECKS ARE STILL RUNNING IS READ AGAIN (A11-270): the instance answers its last checks at once and runs them again behind the page, so the page reads again every
 * `CHECKING_MS` while the answer says `checking`, has no checks yet or has a plugin not read yet, and stops at the first that has finished them. The checks have a time limit, so this ends. A `refresh` (a person's
 * Retry or "Read the plugins again", or after a change) asks the instance to run them again, since they are kept for a minute; a read of its own does not.
 * IT STARTS FROM THE ANSWER THE TAB KEPT (A11-270), so the page and the badge draw at once after a navigation, and the read made at mount refreshes it in place. A kept answer whose checks
 * were still running is not read again on the 2-second cadence until this page's own read has answered: that read is the fresh one.
 */
export function usePluginsRead(): PluginsReadValue {
  const { client, connection } = useShell();
  const start = useMemo(() => startOf(client, connection), [client, connection]);
  const [held, setHeld] = useState<Held>(() => ({ client, view: start, misses: 0 }));
  const [attempt, setAttempt] = useState<Attempt>({ count: 0, check: false });
  useAnswerRead({ client, connection, attempt, start, setHeld });
  const isWaiting = held.client === client && held.view.state === "reconnecting";
  const isRunningChecks = held.client === client && !held.view.cached && isChecking(held.view);
  useReadAgainTimer({ waiting: isWaiting, checking: isRunningChecks, held, setAttempt });
  return { ...(held.client === client ? held.view : start), refresh: () => setAttempt(({ count }) => ({ count: count + 1, check: true })) };
}

function useAnswerRead({ client, connection, attempt, start, setHeld }: AnswerReadArguments): void {
  useEffect(() => {
    const reading = new AbortController();
    void (attempt.check ? client.pluginsCheckedAgain : client.plugins)(reading.signal).then((answer) => {
      if (reading.signal.aborted) return;
      if (answer.ok) writeCached(connection, client.plugins.path, answer.data);
      setHeld((before) => heldAfter(before, { answer, client, connection, start }));
    });
    return () => reading.abort();
  }, [client, connection, attempt, start, setHeld]);
}

function useReadAgainTimer({ waiting, checking, held, setAttempt }: ReadAgainTimerArguments): void {
  useEffect(() => {
    if (!waiting && !checking) return undefined;
    const timer = setTimeout(() => setAttempt(({ count }) => ({ count: count + 1, check: false })), waiting ? nextDelay(held.misses) : CHECKING_MS);
    return () => clearTimeout(timer);
  }, [waiting, checking, held.misses, held.view, setAttempt]);
}

/**
 * Where the plugins of `client`'s instance start: the answer the tab kept (A11-270), drawn at once and read again, else `loading`.
 * @param client the client of the instance the plugins are read from
 * @param connection the connection the kept answer is stored under
 */
function startOf(client: Client, connection: ViewConnection | null): PollView<PluginsAnswer> {
  const kept = readCached<PluginsAnswer>(connection, client.plugins.path);
  return kept === null ? LOADING : { state: "ready", data: kept.data, refusal: null, cached: true };
}

function heldAfter(before: Held, { answer, client, connection, start }: HeldAfterArguments): Held {
  const view = viewAfter(before.client === client ? before.view : start, answer, connection);
  return { client, view, misses: view.state === "reconnecting" ? (before.client === client ? before.misses : 0) + 1 : 0 };
}

/**
 * The view an answer makes after the one before it: a failure leaves the data the polling hook's rule leaves (`dataAfterFailure`).
 * @param before the view before this answer
 * @param answer the answer just received
 * @param connection the connection of the instance that answered
 */
function viewAfter(before: PollView<PluginsAnswer>, answer: Answer<PluginsAnswer>, connection: ViewConnection | null): PollView<PluginsAnswer> {
  if (answer.ok) return { state: "ready", data: answer.data, refusal: null, cached: false };
  return { state: failureOf(connection, answer), data: dataAfterFailure(before, answer), refusal: answer.refusal, cached: before.cached };
}

/**
 * The state a failed answer makes: unreachable for an SSH remote its proxy cannot reach, reconnecting for a restart, and an error for anything the server answered with.
 * @param connection the connection of the instance that failed to answer
 * @param answer the failed answer
 */
function failureOf(connection: ViewConnection | null, answer: FailedAnswer): FailureState {
  if (answer.unreachable) return "unreachable";
  return isRestartLike(connection, answer.status, answer.refusal) ? "reconnecting" : "error";
}

/** The read the page provides, or null on a page that does not (a Settings page, whose badge reads for itself). */
export const useProvidedPluginsRead = (): PluginsReadValue | null => useContext(PluginsReadContext);
