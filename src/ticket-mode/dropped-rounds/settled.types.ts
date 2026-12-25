import type { PullRecordComment, PullRecordReview } from "../../plugins/contracts/code-host-pull-record.types.ts";
import type { FakePull } from "../../plugins/fakes/code-host.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { RunEvent } from "../queue/run-log.ts";
import type { RoundCause } from "../queue/run-log.types.ts";

/** What the settled check reads: the code host, the feedback ignores and the settings. */
export type SettledContext = Pick<PoolContext, "codeHost" | "feedbackIgnores" | "settings">;

/** A round the run log dropped. */
export type Drop = Extract<RunEvent, { kind: "round-dropped" }>;

/** A round the run log queued. */
export type Round = Extract<RunEvent, { kind: "round" }>;

/** A round the run log queued, with the time it was queued at. */
export type TimedRound = { at: number };

/** What the run log says of a dropped round: its cause, when it was queued, the first line of what was asked, and when the run last finished before it. */
export type Dropped = Readonly<{ url: string; cause: "feedback" | "asked"; queuedAt: number; reason: string | null; finishedAt: number | null }>;

/** A dropped round with every pull request of it that merged or could not be read. */
export type DroppedPulls = Omit<Dropped, "url"> & Readonly<{ urls: readonly string[] }>;

/** The pull request's newest review on its merged head that approves or requests changes, or undefined for none. */
export type Verdict = PullRecordReview | undefined;

/** A dropped round's cause, and the pull request it names. */
export type NamedDrop = Readonly<{ url: string; cause: Dropped["cause"] }>;

/** Tells whether a login is one of the accounts the board acts as. */
export type IsOwnAccount = (login: string) => boolean;

/** A comment's author, when it was said, and its body, for the tests. */
export type Said = Readonly<{ author: string; time: string; body: string }>;

/** One dropped round: its pull request's number, the round as the run log has it, and what the pull request holds. */
export type Case = Readonly<{
  number: number; cause?: RoundCause; reason?: string | null; round: string; finished?: string;
  feedback?: readonly [string, string]; replies?: FakePull["replies"]; reviews?: readonly PullRecordReview[]; inline?: readonly PullRecordComment[]; record?: null;
}>;

/** A dismissed round in the tests: the pull request's number, the cause and the time it was dropped at. */
export type Dismissed = Readonly<{ number: number; cause: RoundCause; droppedAt: string }>;
