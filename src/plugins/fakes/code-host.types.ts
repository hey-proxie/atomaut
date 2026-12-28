import type { ChangeRef } from "../contracts/code-host.ts";
import type { CodeHost, RetargetRequest } from "../contracts/code-host.types.ts";
import type { Pulls } from "./repository/code-host-fake-state.types.ts";

/** The operations the fake host has only when a test adds them. */
export type AddedByTests = "canPushTo" | "readArtifactFile" | "readArtifactFiles" | "readCallCounts";

/** The fake as a code host: it has every other optional operation. */
export type FakeHost = Required<Omit<CodeHost, AddedByTests>> & Pick<CodeHost, AddedByTests>;

export type Retarget = { url: string; base: string };

/** The seat a fake's push access is seeded on: the host's push answer. */
export type PushAccessSeat = { canPushTo?: CodeHost["canPushTo"] };

/** A review request a fake host keeps: the change and the reviewer asked. */
export type ReviewRequest = { ref: ChangeRef; reviewer: string };

/** What a sweep of a fake's pulls reads: the pulls, the retargets made so far, and the request answered. */
export type SweepPullArguments = { pulls: Pulls; retargets: Retarget[]; request: RetargetRequest };

/** The retargets a note is kept in, and the log it is written to. */
export type NoteRetargetScope = Pick<RetargetRequest, "log"> & { retargets: Retarget[] };

/** A function that maps one item of a list to another value. */
export type ItemMap<T, U> = (item: T) => U;
