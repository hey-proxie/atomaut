import type { Requirement } from "./score.types.ts";
import type { EvalPr } from "./sets.types.ts";

/** Where a line of text is said: a report, or a refusal. */
export type TextSink = (text: string) => void;

/** What the flags asked for: the flags as parsed, the requirement, and the pull requests chosen. */
export type Plan = { options: Map<string, string>; require: Requirement | null; chosen: EvalPr[]; };

/** The flags taken so far, and the seam a refusal is said through. */
export type FlagSeams = { options: Map<string, string>; err: TextSink; };

/** The parsed request: its flags, the set it names, and the requirement it asks. */
export type ParsedRequest = { options: Map<string, string>; set: EvalPr[]; require: Requirement | null; };

/** The requirement asked of a run, or `null` when none was asked. */
export type RequireAsk = { require: Requirement | null; };
