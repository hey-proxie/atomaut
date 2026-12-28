import type { Dispatch, SetStateAction } from "react";

import type { Client } from "../api/client.ts";
import type { ViewConnection, WritersView } from "../api/types.ts";
import type { Poll } from "../api/use-poll.types.ts";

/** The runs of the instance's writer, as the writer answers them. */
export type Runs = WritersView["runs"];

/** One run of the instance's writer. */
export type Run = Runs[number];

/** The requests of the instance's writer, as the shell holds them for every page. */
export type WriterRuns = Readonly<{
  runs: Runs;
  /** When the runs were last read, or null before they have been: a terminal link older than one poll interval is read again before it is followed. */
  readAt: number | null;
  /** True while the runs are the tab's kept copy (A11-270): Stop and Dismiss wait for the instance's own answer. */
  cached: boolean;
  /** The sentence of the last failure, a read that failed or a Stop, Dismiss or Clear all the server refused, or null. */
  failure: string | null;
  /** The sentence of the last Stop, Dismiss or Clear all the server refused, or null: what the notification centre shows, which has no read to retry. */
  refusal: string | null;
  /** The ids of the requests a Stop or Dismiss is out for, and `ALL_FINISHED` while a Clear all is. */
  acting: ReadonlySet<string>;
  retry: () => void;
  dismissFailure: () => void;
  /** Hides the sentence of the last refused Stop, Dismiss or Clear all. */
  dismissRefusal: () => void;
  stop: (id: string) => void;
  dismiss: (id: string) => void;
  /** Clears every finished request at once, whatever the panel's filter. */
  dismissFinished: () => void;
  /** Takes in the run an accepted request was answered with, which the poll may not hold yet. */
  learn: (run: Run) => void;
}>;

/** A state setter, as React gives it. */
export type Setter<S> = Dispatch<SetStateAction<S>>;

/** The runs an accepted request was answered with, kept until a read holds them. */
export type AnsweredRuns = Readonly<{ answered: Runs; setAnswered: Setter<Runs>; learn: (run: Run) => void }>;

/** The state of the writer's runs: the refusal, the dismissed failure, the runs being acted on, and the runs gone. */
export type RunState = Readonly<{
  refusal: string | null;
  setRefusal: Setter<string | null>;
  dismissedRead: string | null;
  setDismissedRead: Setter<string | null>;
  acting: ReadonlySet<string>;
  setActing: Setter<ReadonlySet<string>>;
  gone: ReadonlySet<string>;
  setGone: Setter<ReadonlySet<string>>;
}>;

/** The props of the runs hook: the client, the connection, the tickets to read again, and whether the instance writes tickets. */
export type UseWriterRunsProps = Readonly<{ client: Client; connection: ViewConnection | null; tickets: TicketsRefresh; enabled: boolean }>;

/** The tickets list, which can be read again. */
export type TicketsRefresh = Readonly<{ refresh: () => void }>;

/** The arguments of building the runs view: the client, the poll, the read runs, the kept ones, and the state. */
export type RunsViewArguments = Readonly<{ client: Client; poll: WritersPoll; polled: Runs | null; kept: AnsweredRuns; state: RunState }>;

/** The arguments of the actions on the runs. */
export type WriterActionsArguments = Readonly<{ client: Client; poll: WritersPoll; state: RunState; runs: Runs }>;

/** The actions of the writer's runs. */
export type WriterActions = Pick<WriterRuns, "retry" | "dismissFailure" | "dismissRefusal" | "stop" | "dismiss" | "dismissFinished">;

/** One action on a run, sent to the instance and its answer taken in. */
export type WriterAction = Readonly<{
  key: string;
  call: WriterCall;
  afterwards: RunsAction;
  poll: WritersPoll;
  state: RunState;
}>;

/** The ids and keys of the runs: the made tickets and the finished Grill runs. */
export type Newness = Readonly<{ made: ReadonlySet<string>; grilled: ReadonlySet<string> }>;

/** A handler that takes nothing and gives nothing back: retry, dismiss, and the like. */
export type RunsAction = () => void;

/** A call to the instance on a run, which answers whether it was taken. */
export type WriterCall = () => ReturnType<Client["stopWriterRun"]>;

/** The writer's poll: its answer and its state. */
export type WritersPoll = Poll<WritersView>;
