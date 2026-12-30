import type { TimelineEvent } from "../../../../src/ticket-mode/board-view/run-view/run-timeline.types.ts";
import type { TicketProcessStep } from "../../../../src/ticket-mode/queue/run-log.types.ts";
import type { TimelineRow } from "../run-timeline-model.types.ts";
import type { ProcessStepWords } from "./process-row.types.ts";
import { joined } from "./row-words.ts";

/** What a step of a ticket process says after its name (HEY-261), and its dot. */
const PROCESS_STEPS: Readonly<Record<TicketProcessStep, ProcessStepWords>> = {
  started: { words: "started", tone: "grey" }, stopped: { words: "stopped", tone: "grey" }, ended: { words: "ended by itself", tone: "grey" }, failed: { words: "stopped after 4 failed starts", tone: "red" },
  limit: { words: "stopped at its time limit", tone: "amber" }, "ticket-ended": { words: "stopped: the ticket ended", tone: "grey" }, lost: { words: "lost", tone: "red" },
};

/**
 * The row of a step of a process the ticket owns (HEY-261). PURE.
 * @param event the event to word
 * @param ago how long ago the event was, in words
 * @returns the row, or null for a kind this does not word
 */
export function processRow(event: TimelineEvent, ago: string): TimelineRow | null {
  if (event.kind !== "ticket-process") return null;
  const { words, tone } = PROCESS_STEPS[event.step];
  return { text: `Process ${event.name} ${words}`, when: joined(event.detail, ago), tone };
}
