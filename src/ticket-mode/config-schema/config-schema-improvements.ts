// @ts-check
/**
 * The settings rows of `tickets.improvements` (HEY-642): the block, and each part a reader of it asks for. The block is changed as a whole.
 */
import type { SchemaEntry } from "./config-schema.types.ts";

const HOST = "host.json" as const;
const PART = { file: HOST, group: "Workers", edit: { editable: false, why: "a part of tickets.improvements: edit the host file" } } as const;

/** The rows, spread into the schema beside the eval's switches. */
export const IMPROVEMENT_ROWS: readonly SchemaEntry[] = [
  { key: "tickets.improvements", file: HOST, group: "Workers", type: "{ enabled, draftPulls, perWeek, maxUsd }", absent: "off", default: null, switch: true,
    explanation: "Whether `atomaut improve propose` may ask a model to write a patch to the worker's brief, and what an attempt may spend (HEY-642). Absent is off. The board starts no attempt. docs/guide/improvements.md says what a patch may change.", breaks: "A value of the wrong kind refuses the board's start, naming the setting. A key it does not have is ignored by the board, and `improve propose` refuses to start, naming it. enabled true lets whoever can run the command spend credits up to maxUsd an attempt.", edit: { editable: false, why: "it turns on spending: edit the host file" } },
  { key: "tickets.improvements.enabled", ...PART, type: "true or false", absent: "default", default: "false",
    explanation: "Whether a model may write the patch. It is the kill switch: an attempt reads it again before the model is asked and before the evaluation.", breaks: "Any other value is refused by name. Set false while an attempt runs, its next stage does not start." },
  { key: "tickets.improvements.draftPulls", ...PART, type: "true or false", absent: "default", default: "false",
    explanation: "Whether a qualified proposal may be published as a draft pull request. It needs enabled. Publishing is not built yet, so it changes nothing today.", breaks: "Any other value, or true while enabled is not, is refused by name." },
  { key: "tickets.improvements.perWeek", ...PART, type: "whole number of 1 or more", absent: "default", default: "1",
    explanation: "The live attempts that may start in any 7 days while enabled is true. With enabled false it stays 1.", breaks: "Not a whole number of 1 or more is refused by name. Too high wears the holdout set." },
  { key: "tickets.improvements.maxUsd", ...PART, type: "dollars above 0", absent: "unset", default: null,
    explanation: "The most one attempt may spend, the model's question and the evaluation together. It is needed while enabled is true, and `--max-usd` can only lower it.", breaks: "enabled true without it refuses the board's start, naming it. Too low ends an attempt before its trials are done." },
];
