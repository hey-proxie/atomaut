import type { RetargetRequest } from "../../contracts/code-host/pull-writes.types.ts";
import type { Pulls } from "../repository/code-host-fake-state.types.ts";

export type Retarget = { url: string; base: string };

/** What a sweep of a fake's pulls reads: the pulls, the retargets made so far, and the request answered. */
export type SweepPullArguments = { pulls: Pulls; retargets: Retarget[]; request: RetargetRequest };

/** The retargets a note is kept in, and the log it is written to. */
export type NoteRetargetScope = Pick<RetargetRequest, "log"> & { retargets: Retarget[] };
