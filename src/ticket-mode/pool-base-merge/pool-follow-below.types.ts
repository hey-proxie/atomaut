// @ts-check

import type { StackMergeFacts } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { ConflictAt, ConflictOn } from "../queue/rounds/queue-conflict-rounds.types.ts";
import type { ConflictRound } from "../stacked-pulls/stack-restack.types.ts";
import type { FoundMember } from "./pool-found-stack.types.ts";

/** What the follow decided for a run: the note of each pull request, those whose branch it moved or found conflicting, and the feedback of the conflict round to start. */
export type FollowSweep = Readonly<{ notes: Record<string, string>; moved: ReadonlySet<string>; feedback: readonly string[]; conflicts: ConflictOn }>;

/** What the follow decided for one pull request: its note (null clears it), whether its branch moved or conflicts, and the feedback of the conflict round it earns. */
export type Followed = Readonly<{ note: string | null; moved: boolean; feedback: string | null; conflict?: ConflictAt }>;

/** What a follow sweep is run with. */
export type FollowInput = Readonly<{
  /** The stacks the sweep found with no record. */
  members: readonly FoundMember[];
  /** The pull requests whose base or restack this pass has already decided. */
  skip: ReadonlySet<string>;
  factsOf: (url: string) => Promise<StackMergeFacts | null>;
  /** The restack's rule for what a conflict earns the run. */
  roundOf: (on: ConflictOn) => ConflictRound;
  /** Whether the run may still be pushed to, asked after the last read. */
  mayWrite: () => boolean;
}>;

/** The member below as it is now: the address of its open pull request and that one's head. */
export type Below = Readonly<{ url: string; head: string }>;

/** The head below a pull request and the pull request's own head when the code host was last asked to update it. */
export type Asked = Readonly<{ below: string; own: string }>;

/** One member of a follow sweep, with what it is asked with. */
export type MemberInput = Pick<FollowInput, "factsOf" | "roundOf" | "mayWrite"> & Readonly<{ member: FoundMember }>;

/** A member of a follow sweep, with the pull request below it. */
export type WithBelow = { below: Below };

/** What a follow is asked of the host for one member. */
export type Ask = Readonly<{ member: FoundMember; below: Below; own: string; roundOf: FollowInput["roundOf"] }>;

/** A follow test's stack: its bottom and top pull requests, and the next one. */
export type World = Readonly<{ bottom?: "open" | "merged"; next?: Record<string, unknown>; top?: Record<string, unknown> }>;
