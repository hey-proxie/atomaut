import type { CheckRecord, ChecksFile } from "../../after-merge/checks.ts";

/** The checks file and the check it closes, with how its verifier run ended and the time now. */
export type CloseResult = { file: ChecksFile; check: CheckRecord; why: string; now: number };
