import type { TimelineEvent } from "../../../../src/ticket-mode/board-view/run-view/run-timeline.types.ts";
import type { RunEvent } from "../../../../src/ticket-mode/queue/run-log.ts";

/** The steps a stand-off takes on the run's log. */
export type StandoffStep = StandoffEvent["step"];

/** The standoff event of a run's log. */
type StandoffEvent = Extract<RunEvent, Readonly<{ kind: "standoff" }>>;

/** A command of a run that was stopped. */
export type CommandStoppedEvent = Extract<TimelineEvent, { kind: "command-stopped" }>;
