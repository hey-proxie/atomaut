import type { StackMergeFacts } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { FoundMember, StackMember } from "../pool-base-merge/pool-found-stack.types.ts";
import type { ConflictAt, ConflictOn } from "../queue/rounds/queue-conflict-rounds.types.ts";
import type { RestackBelow, RestackDone } from "../stacked-pulls/stack-restack.types.ts";

/** What {@link sweepRestacks} decided for a run: the note of each pull request, the pull requests whose branch it moved, found conflicting or has closed (or is to close), and the feedback of the conflict round to start. */
export type RestackSweep = Readonly<{ notes: Record<string, string>; moved: ReadonlySet<string>; feedback: readonly string[]; conflicts: ConflictOn }>;

/** The restack sweep as it is built up, before it is frozen into a RestackSweep. */
export type MutableSweep = { notes: Map<string, string>; moved: Set<string>; feedback: string[]; conflicts: Map<string, ConflictAt> };

/** Tells whether a note is of one kind. */
export type NoteTest = (note: string) => boolean;

/** What sweepRestacks reads of the run's stack. */
export type SweepRestacksInput = { urls: readonly string[]; bases: Readonly<Record<string, string>>; facts: Map<string, StackMergeFacts | null>; found: readonly FoundMember[]; sayCannotRestack: () => void };

/** What restackEach reads of the stack's members and their notes. */
export type RestackEachInput = { members: readonly StackMember[]; kept: Record<string, string>; facts: Map<string, StackMergeFacts | null> };

/** What sweepFollows reads of the stack's members. */
export type SweepFollowsInput = { urls: readonly string[]; members: readonly FoundMember[]; skip: ReadonlySet<string>; facts: Map<string, StackMergeFacts | null> };

/** A stack member whose pull request is open, with what the restack needs of it. */
export type OpenedMember = { url: string; key: string; previous: string | undefined; done: RestackDone | undefined; below: RestackBelow; read: StackMergeFacts };

/** The note that a pull request below was merged. */
export type MergedNote = { merged: string };

/** What belowOf reads of a member's candidates below it. */
export type BelowOfInput = { key: string; candidates: readonly string[]; done: Readonly<{ merged: string }> | undefined };

/** One stack member to restack, with the facts read of the stack. */
export type RestackMemberInput = { member: StackMember; facts: Map<string, StackMergeFacts | null> };

/** A member about to be restacked: its pull request, the merged one below it and the head it was read at. */
export type HeldMergeInput = Readonly<{ url: string; below: string; head: string }>;
