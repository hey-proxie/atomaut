import { pullLabel } from "../../../../src/ticket-mode/board-view/pull-label.ts";
import { cancelledRerunWords } from "../../../../src/ticket-mode/board-view/pull-requests/cancelled-rerun-words.ts";
import type { TimelineEvent } from "../../../../src/ticket-mode/board-view/run-view/run-timeline.types.ts";
import type { TimelineRow } from "../run-timeline-model.types.ts";
import { joined,SHORT_HEAD } from "./row-words.ts";
import type { RereviewEvent } from "./verdict-rows.types.ts";

/** How a re-review the verdict door refused ended (A11-290, HEY-82), in words. */
const REREVIEW_TEXT: Readonly<Record<RereviewEvent["verdict"], string>> = {
  "not-convinced": "rereview: still not convinced", convinced: "rereview: convinced, but the door refused it", "needs-decision": "rereview: needs a decision",
};

/**
 * The rows of the pull request and its verdict: opened, merged, the verdict itself, the re-review and the cancelled re-run. PURE.
 * @param event the event to word
 * @param ago how long ago the event was, in words
 * @param note the note of a rebuilt event, or null
 * @returns the row, or null for a kind this does not word
 */
export function verdictRow(event: TimelineEvent, ago: string, note: string | null): TimelineRow | null {
  switch (event.kind) {
    case "verdict": { return event.review === "approved"
      ? { text: `Approved at ${event.head.slice(0, SHORT_HEAD)}`, when: joined(pullLabel(event.url), ago), tone: "green" }
      : { text: `Changes requested at ${event.head.slice(0, SHORT_HEAD)}`, when: joined(pullLabel(event.url), ago), tone: "amber" }; }
    case "pr-opened": { return { text: "Pull request opened", when: joined(pullLabel(event.url), ago, note), tone: "violet" }; }
    case "merged": { return { text: "Pull request merged", when: joined(pullLabel(event.url), ago, note), tone: "violet" }; }
    case "rereview": { return { text: REREVIEW_TEXT[event.verdict], when: joined(pullLabel(event.url), `at ${event.head.slice(0, SHORT_HEAD)}`, ago), tone: "amber" }; }
    case "cancelled-rerun": { return { text: cancelledRerunWords(event), when: joined(ago, note), tone: event.refused === undefined && event.stopped === undefined ? "violet" : "amber" }; }
    default: { return null; }
  }
}
