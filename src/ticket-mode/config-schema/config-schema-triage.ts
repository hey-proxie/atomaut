// @ts-check
/**
 * The settings rows of `tickets.triage` (HEY-675): the block, and each part. The block is changed as a whole.
 */
import type { SchemaEntry } from "./config-schema.types.ts";

const HOST = "host.json" as const;
const PART = { file: HOST, group: "Workers", edit: { editable: false, why: "a part of tickets.triage: edit the host file" } } as const;

/** The rows, spread into the schema beside the operator run's. */
export const TRIAGE_ROWS: readonly SchemaEntry[] = [
  { key: "tickets.triage", file: HOST, group: "Workers", type: "{ enabled, act, goal, afterHours, heldNotes, whenIdle, minHoursBetween, maxUsd, filePerDay, queuePerDay }", absent: "off", default: null, switch: true,
    explanation: "Whether the board judges the findings it holds by itself, against the goal stated here (HEY-675). With act false a run only records what it would file and close (docs/guide/triage.md). Absent is off, and so is every run with no goal.", breaks: "A key it does not have, or a value of the wrong kind, refuses the board's start, naming the setting. enabled true spends up to maxUsd a run on headless Claude sessions, and tokens of the second reader beside it.", edit: { editable: false, why: "an object is changed as a whole: edit tickets.triage" } },
  { key: "tickets.triage.enabled", ...PART, type: "true or false", absent: "default", default: "false",
    explanation: "true lets the board start triage runs, when a goal is stated.", breaks: "Not true or false is refused by name." },
  { key: "tickets.triage.act", ...PART, type: "true or false", absent: "default", default: "false",
    explanation: "Whether the board acts on what a run found: it closes proven notes, files and queues tickets, and adds duplicates to open tickets. false only records what it would do.", breaks: "Not true or false is refused by name. true before the run's verdicts have been read can close a note wrongly; filing_reopen opens it again." },
  { key: "tickets.triage.goal", ...PART, type: "text of at most 2000 characters", absent: "unset", default: null,
    explanation: "What the project is for, in a few plain sentences in order of importance. A run judges by this text and by nothing else. Absent or blank: no run.", breaks: "Not text, or over 2000 characters, is refused by name. A vague goal gives vague verdicts." },
  { key: "tickets.triage.afterHours", ...PART, type: "hours above 0", absent: "default", default: "12",
    explanation: "A run is due when the oldest unjudged finding marked silent-failure or defect has waited longer than this.", breaks: "Not a number above 0 is refused by name." },
  { key: "tickets.triage.heldNotes", ...PART, type: "whole number of notes, 1 or more", absent: "default", default: "20",
    explanation: "A run is due when this many held notes are unjudged.", breaks: "Not a whole number of 1 or more is refused by name." },
  { key: "tickets.triage.whenIdle", ...PART, type: "true or false", absent: "default", default: "true",
    explanation: "Whether a run is also due when the board has free places, nothing queued can start, and any note is unjudged.", breaks: "Not true or false is refused by name." },
  { key: "tickets.triage.minHoursBetween", ...PART, type: "hours, 0 or more", absent: "default", default: "4",
    explanation: "The least time between the starts of two runs, read from the record, so a board restart does not reset it. After a run that spent money and judged no note it is at least 24.", breaks: "Not a number of 0 or more is refused by name. Too low spends on a run that has little to judge." },
  { key: "tickets.triage.maxUsd", ...PART, type: "dollars above 0", absent: "default", default: "12",
    explanation: "The most the Claude sessions of one run may spend. The second reader's tokens are recorded beside it and are not in it.", breaks: "Not a number above 0 is refused by name. Too low ends sessions before they answer, and their notes stay unjudged." },
  { key: "tickets.triage.filePerDay", ...PART, type: "whole number of tickets, 0 or more", absent: "default", default: "12",
    explanation: "The most tickets triage files in one UTC day. What the ceiling holds stays held and is filed later without being judged again.", breaks: "Not a whole number of 0 or more is refused by name." },
  { key: "tickets.triage.queuePerDay", ...PART, type: "whole number of tickets, 0 or more", absent: "default", default: "8",
    explanation: "The most of its own tickets triage queues in one UTC day, behind the work already waiting.", breaks: "Not a whole number of 0 or more is refused by name. Too high fills the board with findings' tickets." },
];
