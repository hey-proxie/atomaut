import type { RunResult } from "../service.ts";

/** The machine's stand-in answers: every call succeeds unless the test says otherwise. */
export type Answer = (file: string, arguments_: readonly string[]) => RunResult;
