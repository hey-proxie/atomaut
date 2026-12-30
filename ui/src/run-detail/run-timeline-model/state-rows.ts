import { pullLabel } from "../../../../src/ticket-mode/board-view/pull-label.ts";
import { baseMergeWords } from "../../../../src/ticket-mode/board-view/pull-requests/base-merge-words.ts";
import type { TimelineEvent } from "../../../../src/ticket-mode/board-view/run-view/run-timeline.types.ts";
import type { BaseMergeStep, TrackerWriteStep } from "../../../../src/ticket-mode/queue/run-log.types.ts";
import type { DotTone, TimelineRow } from "../run-timeline-model.types.ts";
import { joined } from "./row-words.ts";
import type { CommandStoppedEvent, StandoffStep } from "./state-rows.types.ts";

/** What the board did with a stand-off (A11-290, A11-553), in words. */
const STANDOFF_WORDS: Readonly<Record<StandoffStep, string>> = {
  contested: "The worker contested a block: stand-off opened", planner: "Stand-off sent to the deciding agent", worker: "Stand-off sent to the worker", decided: "The deciding agent decided the stand-off",
  recorded: "The deciding agent's decision written into the ticket", settled: "Stand-off settled with no person",
};

/** What the board did at the round cap (A11-343), in words. */
const CAP_WORDS: Readonly<Record<"planner" | "decided" | "waiting" | "resumed", string>> = { planner: "Sent to the planner at the round cap", decided: "Planner recorded a Decision", waiting: "Planner marked the run as waiting on a ticket", resumed: "The ticket it waited on merged" };

/** The colour of a base-merge row: violet while the board merges the base in, as a pull request opened, and amber for a round, a wait or the cap, as a round is. */
const BASE_MERGE_TONES: Readonly<Record<BaseMergeStep, DotTone>> = { merging: "violet", behind: "violet", round: "amber", waiting: "amber", capped: "amber", held: "amber" };

/** What the board did about a write of the run's result to the tracker that failed (A11-304), in words. */
const TRACKER_WRITE_WORDS: Readonly<Record<TrackerWriteStep, string>> = { retrying: "Recording the result in the tracker failed, trying again", refused: "The tracker refused the result", "gave-up": "Recording the result in the tracker kept failing" };

/** The colour of a tracker-write row: amber while the board tries again, red once it asks a person. */
const TRACKER_WRITE_TONES: Readonly<Record<TrackerWriteStep, DotTone>> = { retrying: "amber", refused: "red", "gave-up": "red" };

/**
 * The rows of the run's own state and the board's acts on it: the stand-off, the cap, the publish, the base merge, the tracker write, the unread outcome and the stopped command. PURE.
 * @param event the event to word
 * @param ago how long ago the event was, in words
 * @param note the note of a rebuilt event, or null
 * @returns the row, or null for a kind this does not word
 */
export function stateRow(event: TimelineEvent, ago: string, note: string | null): TimelineRow | null {
  switch (event.kind) {
    case "standoff": { return { text: STANDOFF_WORDS[event.step], when: joined(pullLabel(event.url), event.detail, ago), tone: event.step === "settled" ? "green" : "amber" }; }
    case "cap": { return { text: CAP_WORDS[event.step], when: joined(ago, event.detail), tone: event.step === "resumed" ? "green" : "amber" }; }
    case "published": { return { text: "Published", when: joined(ago, note), tone: "violet" }; }
    case "base-merge": { return { text: baseMergeWords(event.url, event.base, event.step), when: joined(ago, note), tone: BASE_MERGE_TONES[event.step] }; }
    case "tracker-write": { return { text: TRACKER_WRITE_WORDS[event.step], when: joined(ago, event.error, note), tone: TRACKER_WRITE_TONES[event.step] }; }
    case "outcome-unread": { return { text: "Its tokens could not be read: no outcome record for this round", when: joined(ago, event.reason, note), tone: "red" }; }
    case "command-stopped": { return commandStoppedRow(event, ago, note); }
    default: { return null; }
  }
}

/**
 * The row of a command that was stopped: by the board for what it held of the host, or at its own memory cap (HEY-467). PURE.
 * @param event the stop
 * @param ago how long ago it was, in words
 * @param note the note of a rebuilt event, or null
 * @returns the row
 */
function commandStoppedRow(event: CommandStoppedEvent, ago: string, note: string | null): TimelineRow {
  if (event.resource === "memory") return { text: `Command stopped for memory: ${event.command}`, when: joined(event.figure === "" ? null : `grew past ${event.figure}`, ago, note), tone: "amber" };
  return { text: `Command stopped by the board: ${event.command}`, when: joined(`held the host's ${event.resource === "io" ? "disk" : "CPU"} for ${Math.round(event.heldMs / 60_000)} min while others waited`, ago, note), tone: "amber" };
}
