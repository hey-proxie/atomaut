// @ts-check
/**
 * The settings rows of `tickets.competitive` (HEY-641): the block, and each part a reader of it asks for. The block is changed as a whole.
 */
import type { SchemaEntry } from "./config-schema.types.ts";

const HOST = "host.json" as const;
const PART = { file: HOST, group: "Workers", edit: { editable: false, why: "a part of tickets.competitive: edit the host file" } } as const;

/** The rows, spread into the schema beside the eval's switches. */
export const COMPETITIVE_ROWS: readonly SchemaEntry[] = [
  { key: "tickets.competitive", file: HOST, group: "Workers", type: "{ enabled, builders, reviewers, maxReviewRounds, maxUsd, maxMinutes, models }", absent: "off", default: null, switch: true,
    explanation: "Whether a hard ticket may be built twice, each build in a sandbox of its own, and the better one published (HEY-641). Absent is off, and the board does not start a competition yet.", breaks: "A value of the wrong kind refuses the board's start, naming the setting. A key it does not have is ignored by the board, and a competition refuses to start, naming it. enabled true lets a competition spend up to maxUsd on top of the ordinary run.", edit: { editable: false, why: "it turns on doubled spending: edit the host file" } },
  { key: "tickets.competitive.enabled", ...PART, type: "true or false", absent: "default", default: "false",
    explanation: "Whether a competition may run. It is the kill switch: a competition reads it before each program it starts and every 5 seconds while one runs.", breaks: "Any other value is refused by name. Set false while a competition runs, what runs is stopped." },
  { key: "tickets.competitive.builders", ...PART, type: "2", absent: "default", default: "2",
    explanation: "How many builds are compared. 2 is the only value.", breaks: "Any other number is refused by name." },
  { key: "tickets.competitive.reviewers", ...PART, type: "whole number from 1 to 3", absent: "default", default: "2",
    explanation: "How many reviewers compare the two builds in each round.", breaks: "Outside 1 to 3 it is refused by name." },
  { key: "tickets.competitive.maxReviewRounds", ...PART, type: "whole number from 1 to 3", absent: "default", default: "2",
    explanation: "How many rounds reviewers who disagree are asked at most.", breaks: "Outside 1 to 3 it is refused by name." },
  { key: "tickets.competitive.maxUsd", ...PART, type: "dollars above 0", absent: "unset", default: null,
    explanation: "The most one competition's builders and reviewers may spend. It is needed while enabled is true.", breaks: "enabled true without it refuses the board's start, naming it. Too low ends a build before it is done." },
  { key: "tickets.competitive.maxMinutes", ...PART, type: "whole number of minutes, 1 or more", absent: "default", default: "120",
    explanation: "How long one competition may take.", breaks: "Not a whole number of 1 or more is refused by name." },
  { key: "tickets.competitive.models", ...PART, type: "two Claude model names", absent: "unset", default: null,
    explanation: "One model for each builder. Without it both use the ticket's own.", breaks: "Anything but two Claude model names is refused by name." },
];
