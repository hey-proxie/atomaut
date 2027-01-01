import type { ReviewBrief } from "../../plugins/contracts/reviewer.types.ts";
import type { WaitOn } from "../board-view/view-types-and-filters.ts";
import type { Asked, IsFilled, LineOf } from "../filled-tickets/give-way.types.ts";
import type { GithubGate } from "../github-line/gate.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Claim } from "./admission.types.ts";

/** Why a start waits: in full, and in a few words. */
export type Wait = Readonly<{ wait: string; brief: string; on?: WaitOn; givesWay?: true }>;

/**
 * What the pool keeps of admission between passes: the claims of the starts no sample shows yet, each with what it is `for`, the waits of what is no queue entry (a reviewer, the publish and new-ticket runs) by what each
 * is called, the keys of each reviewer started, by its unit, the waits already said, the brief of each re-review `owed` to a head (`url@head`) whose retired reviewer could not be replaced for want of room or of a claim, and what is `starting` now, by what each is called.
 */
export type FitState = { claims: (Claim & Readonly<{ for: string }>)[]; readonly waits: Map<string, Wait>; readonly reviewerKeys: Map<string, readonly string[]>; readonly said: Set<string>; readonly owed: Map<string, ReviewBrief>; readonly starting: Set<string> };

/** What a pass has settled so far that a reading of its filled starts takes: the answers to those asked, and the gate that holds for GitHub. */
export type PassSoFar = Readonly<{ asked: Asked; github: GithubGate }>;

/** Where one pass keeps its answers: why each held run waits, and the GitHub gate told of each start. */
export type Admitting = Readonly<{ waiting: Map<string, Wait>; github: GithubGate }>;

/** What a pass keeps for its filled starts: whether a run is filled, and the one answer to them, once one has been asked about. */
export type FilledStarts = Readonly<{ isFilled: IsFilled; asked: Map<string, Wait | null>; lineOf: LineOf }>;

/** What a test sets on a host: its time and whether it is under pressure. */
export type HostOptions = { at?: number; state?: "calm" | "pressure" };

/** What a test sets on the reviewer beside a worker: its review state and whether it was re-reviewed. */
export type ReviewerOptions = { state?: "APPROVED" | "CHANGES_REQUESTED" | "DISMISSED"; rereviewed?: boolean };

/** One pass's admission: whether an entry starts, and why the others wait. */
export type FitGate = { fits: (entry: Entry) => boolean; waiting: ReadonlyMap<string, Wait> };

/** The wait an entry is held for, or none when it is not held. */
export type WaitOf = (entry: Entry) => Wait | undefined;

/** An entry as the queue keeps it, with the fit wait it may carry. */
export type WithFitWait = { fitWait?: unknown };

/** A held run: the name of the run with its wait. */
export type RunWait = { run: string };

/** A start that, once admitted, gives its result when it settles. */
export type Start<T> = () => Promise<T>;
