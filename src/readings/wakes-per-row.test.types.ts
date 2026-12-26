import type { measure, parseTranscript } from "./wakes-per-row.ts";

/** A transcript that parsed, as `parseTranscript` returns it on success. */
export type ParsedTranscript = Extract<ReturnType<typeof parseTranscript>, { ok: true }>;

/** One worked example's reading: the parsed transcript and the measured reading of the run. */
export type Worked = { transcript: ParsedTranscript; reading: ReturnType<typeof measure> };

/** A named check on a worked example. */
export type WorkedCheck = { name: string; check: (worked: Worked) => void };

/** A check that runs on a directory of spare-cycle files. */
export type SpareCheck = (directory: string) => void;
