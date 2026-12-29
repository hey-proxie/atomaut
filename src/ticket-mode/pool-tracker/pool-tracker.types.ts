import type { StackMergeFacts } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { FoundMember } from "../pool-base-merge/pool-found-stack.types.ts";
import type { ConflictOn } from "../queue/queue-conflict-rounds.types.ts";

/** The tracker's complete function of the source, as the board calls it. */
export type CompleteFunction = NonNullable<PoolContext["source"]["complete"]>;

/** The tracker's stateTypes function of the source, as the board calls it. */
export type StateTypesFunction = NonNullable<PoolContext["source"]["stateTypes"]>;

/** Notes of a run's pull requests, by the pull request's address. */
export type Notes = Readonly<Record<string, string>>;

/** The request to complete a ticket on the tracker, with the comment to post on it. */
export type CompletionWrite = { context: PoolContext; key: string; complete: CompleteFunction; comment: string };

/** Says once for a pass that the code host cannot restack a stacked pull request. */
export type RestackSayer = () => void;

/** The state one pass shares: the default branch of each repository, and the once-only restack message. */
export type RestackPass = { defaults: Map<string, string>; sayCannotRestack: RestackSayer };

/** The inputs of the base sweep of a run: its open pull requests, the stack members found and the default branches. */
export type BaseSweepRequest = { urls: readonly string[]; members: readonly FoundMember[]; defaults: Map<string, string> };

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
