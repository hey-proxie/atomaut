import type { FakePull } from "../../plugins/fakes/repository/code-host-fake-state.types.ts";
import type { Repost } from "../reviewer-port/reviewer-memory-file.types.ts";
import type { ScopeSeams } from "../run-scope/scope.types.ts";

/** What is kept of a reviewer's quiet turn: the output it shows, since when, and whether it has been seen to. */
export type QuietTurn = Readonly<{ output: string; since: number; isSeenTo: boolean }>;

/** The board a first-attempt test is set up with: the kind of review its reviewer is started for. */
export type BoardSetup = Readonly<{ runScopes?: (session: string) => ScopeSeams; kind?: "first review" | "re-review"; repost?: Repost }>;

/** One ended turn a test drives: the kind of review, whether a verdict file was written, and where in a look's period it ends. */
export type EndedTurn = Required<Pick<BoardSetup, "kind">> & Readonly<{ file: boolean; offset: number }>;

/** How a test's pane reads: idle, or in the middle of a turn. */
export type Pane = Readonly<{ idle?: true }>;

/** The pull request a test puts under a re-review, and where the pool keeps its memory. */
export type Rereviewed = Readonly<{ pull: FakePull; url: string; stateDirectory: string; repost?: Repost }>;

/** A left scope of a test's host, the herdr session it is of, and what was asked to stop. */
export type LeftScope = Readonly<{ scope: string; session: string; stopped: string[] }>;
