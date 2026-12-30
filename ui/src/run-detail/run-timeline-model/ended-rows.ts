import type { TimelineEvent } from "../../../../src/ticket-mode/board-view/run-view/run-timeline.types.ts";
import type { TimelineRow } from "../run-timeline-model.types.ts";
import { joined } from "./row-words.ts";

/**
 * The rows of what leaves the board or its queue: dismissed, removed and a talk session that did not happen. PURE.
 * @param event the event to word
 * @param ago how long ago the event was, in words
 * @returns the row, or null for a kind this does not word
 */
export function endedRow(event: TimelineEvent, ago: string): TimelineRow | null {
  switch (event.kind) {
    case "request-ended": { return { text: "Asked for a ticket: nothing to file", when: joined(ago, event.reason.split("\n", 1)[0]), tone: "grey" }; }
    case "dismissed": { return { text: "Dismissed", when: ago, tone: "grey" }; }
    case "removed": { return { text: "Removed", when: ago, tone: "grey" }; }
    case "talk-dropped": { return event.step === "removed"
      ? { text: "Talk session removed before it started", when: ago, tone: "grey" }
      : { text: "Talk session could not start", when: joined(ago, event.reason ?? null), tone: "red" }; }
    default: { return null; }
  }
}
