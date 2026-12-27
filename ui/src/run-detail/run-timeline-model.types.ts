import type { TimelineEvent } from "../../../src/ticket-mode/board-view/run-timeline.types.ts";
import type { RunEvent } from "../../../src/ticket-mode/queue/run-log.ts";
/** The colour of a row's dot, as the boards give them: amber for what is under way or waits on a person, green for an approval, violet for a pull request and a publish, red for a failure, grey for the rest. */
export type DotTone = "amber" | "green" | "violet" | "red" | "grey";

/** One row of the Timeline: what happened, when and with what, and its dot. */
export type TimelineRow = Readonly<{ text: string; when: string; tone: DotTone }>;

/** The steps a stand-off takes on the run's log. */
export type StandoffStep = StandoffEvent["step"];

/** The standoff event of a run's log. */
export type StandoffEvent = Extract<RunEvent, Readonly<{ kind: "standoff" }>>;

/** The re-review event of a run's log, which names its verdict. */
export type RereviewEvent = Extract<RunEvent, Readonly<{ kind: "rereview" }>>;

/** What the board's push check came to, in words and tone (HEY-188 added the queued and merged steps). */
export type PushCheckStep = Extract<RunEvent, { kind: "push-check" }>["step"];

/** What a row is worded against: the time now, when the run began (which a finish counts its length from), whether the event is the run's newest, and whether the run is still going. `canceled` is the tracker's word on the ticket, which ends the run. */
export type Context = Readonly<{ now: number; startedAt: number | undefined; newest: boolean; going: boolean; canceled: boolean; planned: boolean }>;

/** The words and dot tone of a ticket process step on the Timeline. */
export type ProcessStepWords = Readonly<{ words: string; tone: DotTone }>;

/** A pull request a run's round approved: its URL and the head it approved. */
export type ApprovedPull = Readonly<{ url: string; head: string }>;

/** The started event of a run's log. */
export type StartedEvent = Extract<TimelineEvent, { kind: "started" }>;

/** The finished event of a run's log. */
export type FinishedEvent = Extract<TimelineEvent, { kind: "finished" }>;

/** The requeued event of a run's log. */
export type RequeuedEvent = Extract<TimelineEvent, { kind: "requeued" }>;

/** The wake event of a run's log. */
export type WakeEvent = Extract<TimelineEvent, { kind: "wake" }>;

/** A command of a run that was stopped. */
export type CommandStoppedEvent = Extract<TimelineEvent, { kind: "command-stopped" }>;
