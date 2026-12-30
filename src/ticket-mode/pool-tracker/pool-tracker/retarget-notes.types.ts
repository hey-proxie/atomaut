import type { StackMergeFacts } from "../../../plugins/contracts/code-host/merge-queue.types.ts";
import type { FoundMember } from "../../pool-base-merge/pool-found-stack.types.ts";
import type { ConflictOn } from "../../queue/rounds/queue-conflict-rounds.types.ts";
import type { Notes, RestackSayer } from "../pool-tracker.types.ts";

/** The inputs of the decision of a run's notes, and the notes recorded before: its open pull requests, its stack members and the bases swept. */
export type DecisionRecording = { urls: readonly string[]; found: readonly FoundMember[]; bases: Notes; previous: Notes; sayCannotRestack: RestackSayer };

/** The inputs of the sweeps that decide a run's notes: its open pull requests, its stack members and the bases swept. */
export type NoteDecisionRequest = { urls: readonly string[]; found: readonly FoundMember[]; bases: Notes; sayCannotRestack: RestackSayer };

/** The notes a run's pull requests show after the sweeps, with the feedback for a conflict round and the conflicts it names. */
export type DecidedNotes = { notes: Record<string, string>; feedback: string[]; conflicts: ConflictOn };

/** The notes a run's pull requests show now, and the notes recorded before. */
export type NotesRecording = { notes: Record<string, string>; previous: Notes };

/** The notes each sweep decided: the bases, the restacks, the follows and the stack merges. */
export type SweepNotes = { bases: Notes; restacks: Notes; follows: Notes; merges: Notes };

/** The stack facts a sweep may read, by the pull request's address. */
export type StackFacts = Map<string, StackMergeFacts | null>;
