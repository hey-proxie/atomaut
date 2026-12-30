import type { ClaimOutcome, Tracker } from "../claim-runners-and-vocabulary.types.ts";
import type { releaseFlags } from "./claim-conflict-output.ts";

/** What a dispatch or claim asks for. */
export type ClaimAsk = { mode: "dispatch" | "claim"; issueNumber: number; mySession: string; };

/** The flags a claim reads: its branch, its worktree, its `--blocked-by` edge, and the session whose tree it adopts. */
export type ClaimFlags = { branch?: string; worktree?: string; blockedBy?: string; adopt?: string; };

/** The flags of a dispatch or claim, with the tracker and the clone a keyed one names. */
export type ClaimOptions = ClaimFlags & { tracker?: Tracker; clone?: string; };

/** The write a dispatch or claim makes for its ask, with the options it is made with. */
export type ClaimWrite = (ask: ClaimAsk, options: ClaimOptions) => ClaimOutcome;

/** A claim whose ask and flags are accepted, with the tracker key it names. */
export type AcceptedClaim = { ask: ClaimAsk; flags: ClaimFlags; key: string; };

/** The fields of a claim's outcome that its line reads back: the old tip of a replaced branch, and what installing the tree came to. */
export type ClaimLineOutcome = { replacedTip?: string; install?: string; };

/** A claim's outcome once it has claimed the row. */
export type ClaimedClaimOutcome = Extract<ClaimOutcome, { claimed: true; }>;

/** A decline's request: the session, the reason it is blocked, and the flags of the release. */
export type DeclineRequest = { mySession: string; blockedReason?: string; release: Exclude<ReturnType<typeof releaseFlags>, { refusal: string; }>; };

/** A decline's request, with the row it is for, the tracker that row is in, and its name for the report. */
export type DeclineAttempt = DeclineRequest & { issueNumber: number; tracker?: Tracker; name: string; };

/** A command that cannot run, with the usage message that says why. */
export type UsageError = { usageError: string; };

/** What a decline reports: the row's name, and the answer the release was given. */
export type DeclineReport = { name: string; answer?: string; };

/** A dispatch or claim command: its mode, the row, and the arguments after the row number. */
export type DispatchOrClaimCommand = { mode: "dispatch" | "claim"; issueNumber: number; rest: string[]; };

/** The mode of a dispatch or claim, and the session that asks for it. */
export type ModeAndSession = { mode: "dispatch" | "claim"; mySession: string; };

/** The flags and the arguments a claim is made from, inside its tracker. */
export type ClaimInTrackerArguments = { flags: ClaimFlags; rest: string[]; };

/** The arguments that decide whether the tracker refuses a claim: the rest of the command, and the worktree it names. */
export type TrackerRefusalArguments = { rest: string[]; worktree: string | undefined; };

/** The clone a keyed claim names, when it names one. */
export type CloneOption = { clone?: string; };
