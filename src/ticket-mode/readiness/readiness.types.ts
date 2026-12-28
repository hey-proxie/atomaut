// @ts-check
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { ExecResult } from "../../plugins/manifest.ts";
import type { Json } from "../board-routes/local-http.types.ts";
import type { Readiness } from "./readiness.ts";

/** A score as it is kept: the hash of the description it was made from, the score (0 to 100) and its reasons, or the reason it could not be made; and when. */
export type ReadinessRecord = Readonly<{ hash: string; at: number } & ({ score: number; reasons: readonly string[] } | { failed: string })>;

/** One ticket's readiness as the page is told it. */
export type ReadinessView = Readonly<{ state: "scored"; score: number; reasons: readonly string[]; low: boolean } | { state: "pending" } | { state: "failed"; reason: string }>;

/** What `POST /api/readiness` answers: whether the feature is on, and each named ticket's readiness. A ticket the page has no copy of is left out. */
export type ReadinessAnswer = Readonly<{ on: boolean; scores: Readonly<Record<string, ReadinessView>> }>;

/** What the scorer is given: the state folder, the model asked through `ask`, the clock and the log. */
export type ReadinessDependencies = Readonly<{
  stateDir: string;
  /** Ask the model `prompt`, headless: the board's is `askClaude` with {@link READINESS_BOUNDS}. */
  ask: (prompt: string) => Promise<ExecResult>;
  now: () => number;
  log: (line: string) => void;
}>;

/** The kept scores, by ticket key, or why the file that holds them cannot be read. */
export type KeptRecords = Readonly<{ records: Map<string, ReadinessRecord> } | { unreadable: string }>;

/** The shape the board writes the scores file in: a plain object holding `scores`. */
export type KeptFile = { scores: Record<string, unknown> };

/** A score and its reasons, as the model's reply gives them once checked. */
export type ScoreResult = { score: number; reasons: string[] };

/** A headless run that gave no score, and the first line of why. */
export type ScoreFailure = { failed: string };

/** The fields the model's reply may hold, as they are read before any check. */
export type RawScoreReply = { score?: unknown; reasons?: unknown };

/** A reply whose score is a finite number, with its reasons not yet checked. */
export type ScoreReply = { score: number; reasons?: unknown };

/** The board a readiness request is answered for: whether the feature is on, the scorer, and the tickets the page has a copy of. */
/** One ticket's scoring: its description's hash, and what takes the call out of the settling set once it ends. */
export type ScoreJob = { ticket: Ticket; hash: string; forget: () => void };

export type ReadinessBoard = Readonly<{ on: boolean; readiness: Readiness; known: ReadonlyMap<string, Ticket> }>;

/** A readiness request: its HTTP method, its path and its parsed JSON body. */
export type ReadinessRequest = Readonly<{ method: string; path: string; body: Json }>;

/** The part of a view a test reads for its score. */
export type ScoreOnlyView = { score?: number };

/** The part of a view a test reads for its low mark. */
export type LowOnlyView = { low?: boolean };

/** The part of a failed view a test reads for its reason. */
export type ReasonOnlyView = { reason: string };

/** The function a test keeps to answer a model call once it chooses. */
export type AnswerWaiter = (answer: ExecResult) => void;

/** The options a test's scorer is made with: the model's reply, and the folder its scores are kept in. */
export type ScorerOptions = { reply?: (prompt: string) => ExecResult | Promise<ExecResult>; directory?: string };

/** The options a test's `post` is made with: the keys it names, and whether the feature is on. */
export type PostOptions = { keys?: readonly string[]; on?: boolean };
