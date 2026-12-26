import type { readFileSync } from "node:fs";
import type { CommandRunner, LiveAgent } from "../index.types.ts";
import type { LineSink } from "./spare-teardown.types.ts";

/** Whether a session moved between two instants: an assistant entry in its transcript strictly between them. */
export type MovedTest = (session: string, from: number, to: number) => boolean;

/** When a session last acted, in ms, or `null` when it cannot be known. */
export type LastActiveOf = (label: string) => number | null;

/** The text of a session's pane, or `null` when it cannot be read. */
export type PaneTextOf = (label: string) => string | null;

/** The assistant timestamps (ms) of a session, asked once per session, or `null` when they cannot be established. */
export type TimestampsOf = (label: string) => number[] | null;

/** A function of one argument, given its answer. */
export type ArgumentAsk<A, R> = (argument: A) => R;

/** The input of `recoverInterruptedWork`: the tick's facts, read by destructuring, where `run`, `log` and `now` default when not given. */
export type RecoverInterruptedWorkInput = {
  agents: LiveAgent[]; ledgerPath: string; now?: number; restartAt: number | null;
  run?: CommandRunner; log?: LineSink; moved: MovedTest; lastActive: LastActiveOf;
};

/** The input of `recoverOnce`: the tick's facts, all given. */
export type RecoverOnceInput = {
  agents: LiveAgent[]; ledgerPath: string; now: number; restartAt: number | null; run: CommandRunner; log: LineSink; moved: MovedTest; lastActive: LastActiveOf;
};

/** The facts the tick's recovery is decided from. */
export type RecoverableWorkInput<D> = {
  now: number; restartAt: number | null; actedRestart: number | null; agents: LiveAgent[];
  paneText: PaneTextOf; lastActive: LastActiveOf; deliveries: () => D[];
  moved: MovedTest; resentAt: Record<string, number>;
};

/** What the recovery found: the sessions whose pane is interrupted or thrashed, the deliveries killed, and the restart acted on. */
export type RecoverableWork<D> = { interrupted: string[]; thrashed: string[]; killed: D[]; restartActed: number | null };

/** The input of `pausesOf`: the agents, the clock, the re-send times, the last activity and the pane reader. */
export type PausesInput = { agents: LiveAgent[]; now: number; resentAt: Record<string, number>; lastActive: LastActiveOf; paneText: PaneTextOf };

/** The sessions whose pane shows an interruption, and those whose pane shows the thrash guard. */
export type Pauses = { interrupted: string[]; thrashed: string[] };

/** The input of `wakeableSessions`: the agents, the clock, the re-send times and the last activity. */
export type WakeableInput = { agents: LiveAgent[]; now: number; resentAt: Record<string, number>; lastActive: LastActiveOf };

/** The input of `killedOf`: whether a restart is recent, the restart, the interrupted sessions, the deliveries, the movement test and the clock. */
export type KilledOfInput<D> = { recent: boolean; restartAt: number | null; interrupted: string[]; deliveries: () => D[]; moved: MovedTest; now: number };

/** The options of `assistantTimestamps`: the command runner, the home directory and the file reader. */
export type AssistantTimestampsOptions = { run?: CommandRunner; home?: string; read?: typeof readFileSync };

/** The input of `transcriptTimesOf`: the session's label, the runner, the home directory and the file reader. */
export type TranscriptTimesInput = { label: string; run: CommandRunner; home: string; read: typeof readFileSync };

/** A handoff the queue records as delivered: its id, session, text, whether it declares a decision, and when it was delivered. */
export type DeliveredHandoff = { id: string; session: string; prompt: string; decision: boolean; at: number };

/** The input of `collectDelivery`: one queue line, the latest entry per id, and the deliveries found so far. */
export type CollectDeliveryInput = { line: string; latest: Map<string, any>; delivered: DeliveredHandoff[] };

/** A delivery a restart or an interruption killed, as the ledger or the queue records it. */
export type KilledDelivery = { kind: string; key: string; session: string; at: number; id: string; prompt: string; decision: boolean };

/** The input of `actOnKilledWork`: what was found, the clock and the two ledger paths. */
export type ActOnKilledWorkInput = { found: RecoverableWork<{ session: string; at: number }>; now: number; ledgerPath: string; queuePath: string };

/** The input of `actOnKilled`: one killed delivery, the clock and the two ledger paths. */
export type ActOnKilledInput = { killed: KilledDelivery; now: number; ledgerPath: string; queuePath: string };

/** The input of `voidCauseDelivery`: the killed delivery's key, session and time, the clock and the delivery ledger. */
export type VoidCauseInput = { killed: Pick<KilledDelivery, "key" | "session" | "at">; now: number; ledgerPath: string };

/** The input of `requeueDelivery`: the killed authored delivery, the clock and the handoff queue. */
export type RequeueInput = { killed: Pick<KilledDelivery, "id" | "session" | "prompt" | "decision" | "at">; now: number; queuePath: string };

/** The input of queueing an order for one session: its label, the clock and the handoff queue. */
export type SessionOrderInput = { label: string; now: number; queuePath: string };

/** A delivery or restart that names the seat it went to and when it happened. */
export type SessionAt = { session: string; at: number };
