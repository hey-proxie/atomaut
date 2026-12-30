import type { TimelineEvent } from "../../../../src/ticket-mode/board-view/run-view/run-timeline.types.ts";
import type { AnsweredBy } from "../../../../src/ticket-mode/queue/run-log.types.ts";
import type { TimelineRow } from "../run-timeline-model.types.ts";
import { joined } from "./row-words.ts";
import { wakeRow } from "./wake-row.ts";

const ANSWER_WORDS: Readonly<Record<AnsweredBy, string>> = { respond: "Respond", approve: "approval", talk: "Talk to it", answer: "the board's answer", decision: "a decision on the ticket", terminal: "the run's own terminal" };

/**
 * The rows about a person: the wait on one, the wake, the answer, the automatic answer and the typing into the terminal. PURE.
 * @param event the event to word
 * @param ago how long ago the event was, in words
 * @returns the row, or null for a kind this does not word
 */
export function personRow(event: TimelineEvent, ago: string): TimelineRow | null {
  switch (event.kind) {
    case "needs-you": { return { text: "Waiting on a person", when: ago, tone: "amber" }; }
    case "wake": { return wakeRow(event, ago); }
    case "answered": { return { text: "Answered", when: joined(ago, ANSWER_WORDS[event.by]), tone: "grey" }; }
    case "auto-answered": { return { text: `Answered automatically: ${event.answer}`, when: joined(ago, `${Math.round(event.confidence * 100)}% sure`, event.sources.length === 0 ? null : `from ${event.sources.join(", ")}`), tone: "green" }; }
    case "pane-input": { return { text: "Typed into its terminal", when: joined(ago, event.sent), tone: "grey" }; }
    default: { return null; }
  }
}
