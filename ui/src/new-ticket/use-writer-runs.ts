import { useCallback, useEffect, useRef, useState } from "react";

import { usePoll } from "../api/use-poll.ts";
import type { PollState } from "../api/use-poll.types.ts";
import type { AnsweredRuns, Newness, Run, Runs, RunsAction, RunState, RunsViewArguments, Setter, TicketsRefresh, UseWriterRunsProps, WriterAction, WriterActions, WriterActionsArguments, WriterCall, WriterRuns, WritersPoll } from "./use-writer-runs.types.ts";

const noop = () => undefined;

/** The requests of an instance that writes no tickets, and before it is known to: none, and nothing to act on. */
export const NO_WRITERS: WriterRuns = {
  runs: [], readAt: null, cached: false, failure: null, refusal: null, acting: new Set(), retry: noop, dismissFailure: noop, dismissRefusal: noop, stop: noop, dismiss: noop, dismissFinished: noop, learn: noop,
};

/** What `acting` holds while a Clear all is out. A request's id is letters, digits, `_` and `-`, so it is never this. */
export const ALL_FINISHED = "*";

const hasRun = (runs: Runs, id: string): boolean => runs.some((run) => run.id === id);

/**
 * The new-ticket requests of the instance: `/api/writer`, polled every 5s as the shell's reads are, with Stop, Dismiss and Clear all. The shell owns it, so every page has the same runs: the
 * Tickets page draws those under way and the notification centre those finished. An accepted request is answered with its run, and the poll's own read may be one already in flight that says
 * nothing of it, so that run is kept beside the poll's until a read holds it. `tickets` is the tickets read, which is read again when the runs hold a ticket it did not. `enabled` is false for an
 * instance that writes no tickets, which is not asked.
 * @param props the hook's props
 * @param props.client the client the instance's writer routes are called on
 * @param props.connection the instance the runs are read from, or null for this machine
 * @param props.tickets the tickets read, which is read again when the runs hold a ticket it did not
 * @param props.enabled false for an instance that writes no tickets, which is not asked
 */
export function useWriterRuns({ client, connection, tickets, enabled }: UseWriterRunsProps): WriterRuns {
  const poll = usePoll(client.writer, { connection, isEmpty: (view) => view.runs.length === 0, enabled });
  const kept = useAnsweredRuns();
  const state = useRunState();
  const polled = poll.data?.runs ?? null;
  usePruneAnswered(polled, kept.answered, kept.setAnswered);
  usePruneGone(polled, state.gone, state.setGone);
  useDismissedReset(poll.state, state.setDismissedRead);
  useRefreshTicketsOnNew(polled, tickets);
  return runsView({ client, poll, polled, kept, state });
}

function useAnsweredRuns(): AnsweredRuns {
  const [answered, setAnswered] = useState<Runs>([]);
  const learn = useCallback((run: Run) => setAnswered((before) => [...before.filter(({ id }) => id !== run.id), run]), []);
  return { answered, setAnswered, learn };
}

function useRunState(): RunState {
  const [refusal, setRefusal] = useState<string | null>(null);
  const [dismissedRead, setDismissedRead] = useState<string | null>(null);
  const [acting, setActing] = useState<ReadonlySet<string>>(new Set());
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  return { refusal, setRefusal, dismissedRead, setDismissedRead, acting, setActing, gone, setGone };
}

function usePruneAnswered(polled: Runs | null, answered: Runs, setAnswered: Setter<Runs>): void {
  useEffect(() => {
    if (polled !== null && answered.some((run) => hasRun(polled, run.id))) setAnswered((before) => before.filter((run) => !hasRun(polled, run.id)));
  }, [polled, answered]);
}

function usePruneGone(polled: Runs | null, gone: ReadonlySet<string>, setGone: Setter<ReadonlySet<string>>): void {
  useEffect(() => {
    if (polled !== null && [...gone].some((id) => !hasRun(polled, id))) setGone((before) => new Set([...before].filter((id) => hasRun(polled, id))));
  }, [polled, gone]);
}

function useDismissedReset(pollState: PollState, setDismissedRead: Setter<string | null>): void {
  useEffect(() => {
    if (pollState !== "error") setDismissedRead(null);
  }, [pollState]);
}

function runsView({ client, poll, polled, kept, state }: RunsViewArguments): WriterRuns {
  const listed = polled === null ? kept.answered : [...polled, ...kept.answered.filter((run) => !hasRun(polled, run.id))];
  const runs = listed.filter((run) => !state.gone.has(run.id));
  const failure = state.refusal ?? (poll.state === "error" && poll.refusal !== state.dismissedRead ? poll.refusal : null);
  return {
    runs, readAt: poll.readAt, cached: poll.cached, failure, refusal: state.refusal, acting: state.acting, learn: kept.learn,
    ...writerActions({ client, poll, state, runs }),
  };
}

function writerActions({ client, poll, state, runs }: WriterActionsArguments): WriterActions {
  const finishedIds = runs.filter((run) => run.phase === "finished").map((run) => run.id);
  const act = (key: string, call: WriterCall, afterwards: RunsAction = () => undefined) => runWriterAction({ key, call, afterwards, poll, state });
  return {
    retry: retryRead(poll, state),
    dismissFailure: dismissReadFailure(poll, state),
    dismissRefusal: () => state.setRefusal(null),
    stop: (id) => void act(id, () => client.stopWriterRun(id)),
    dismiss: (id) => void act(id, () => client.dismissWriterRun(id), () => leaveRuns(state, [id])),
    dismissFinished: () => void act(ALL_FINISHED, () => client.dismissFinishedWriterRuns(finishedIds), () => leaveRuns(state, finishedIds)),
  };
}

function retryRead(poll: WritersPoll, state: RunState): RunsAction {
  return () => {
    state.setRefusal(null);
    state.setDismissedRead(null);
    poll.refresh();
  };
}

function dismissReadFailure(poll: WritersPoll, state: RunState): RunsAction {
  return () => {
    state.setRefusal(null);
    state.setDismissedRead(poll.refusal);
  };
}

function leaveRuns(state: RunState, ids: readonly string[]): void {
  state.setGone((before) => new Set([...before, ...ids]));
}

async function runWriterAction({ key, call, afterwards, poll, state }: WriterAction): Promise<void> {
  if (state.acting.has(key)) return;
  state.setActing((before) => new Set(before).add(key));
  const answer = await call();
  state.setActing((before) => new Set([...before].filter((other) => other !== key)));
  if (!answer.ok) return state.setRefusal(answer.refusal);
  state.setRefusal(null);
  afterwards();
  poll.refresh();
}

/**
 * Reads the tickets list again when the runs hold a ticket they did not, or a Grill of a row has finished, as `ui.html` reads Pick again. The first read only sets the baseline.
 * @param runs the runs the page last read, or null before it is read
 * @param tickets the tickets list to read again
 */
function useRefreshTicketsOnNew(runs: Runs | null, tickets: TicketsRefresh): void {
  const seen = useRef<ReturnType<typeof newnessOf> | null>(null);
  useEffect(() => {
    if (runs === null) return;
    const now = newnessOf(runs);
    const before = seen.current;
    seen.current = now;
    if (before === null) return;
    if ([...now.made].some((key) => !before.made.has(key)) || [...now.grilled].some((id) => !before.grilled.has(id))) tickets.refresh();
  }, [runs, tickets]);
}

/**
 * The keys of every ticket the runs made, and the ids of the Grill runs on a ticket that have finished: what the tickets list is read again for.
 * @param runs the runs to read the tickets and the finished Grill runs from
 */
function newnessOf(runs: Runs): Newness {
  return {
    made: new Set(runs.flatMap((run) => run.tickets.map((ticket) => ticket.key))),
    grilled: new Set(runs.filter((run) => run.ticket !== undefined && run.phase === "finished").map((run) => run.id)),
  };
}
