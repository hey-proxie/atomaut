import type { TimelineEvent } from "../../../../src/ticket-mode/board-view/run-view/run-timeline.types.ts";
import type { TimelineRow } from "../run-timeline-model.types.ts";
import { joined } from "./row-words.ts";

/** The row of a change of the Decisions no round could start for, sent `ago`: that the `event` holds it, with why, or that it no longer waits, with the `note` of a rebuilt event. Null for any other kind. PURE. */
export function heldRow(event: TimelineEvent, ago: string, note: string | null): TimelineRow | null {
  if (event.kind !== "decision-held") return null;
  return event.step === "held"
    ? { text: "No round could start for a change of the ticket's Decisions", when: joined(event.why, event.reason, ago, note), tone: "amber" }
    : { text: "The change of the ticket's Decisions no longer waits for a round", when: joined(ago, note), tone: "grey" };
}
