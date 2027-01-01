import type { OutcomeReview, OutcomeRound, PriceRow } from "../../../src/ticket-mode/outcomes/index.types.ts";
import type { Fetch } from "../../src/api/request.types.ts";
import type { Failure, Stand } from "../fixtures.types.ts";

/** One run the outcome log records: its ticket, model, effort, labels, pull requests, rounds and reviews. */
export type Run = Readonly<{ ticket: string; model: string; effort: string; labels: readonly string[]; prs: readonly string[]; rounds: readonly OutcomeRound[]; reviews?: readonly OutcomeReview[] }>;

/** An instance's state folder and host file, in a scratch folder: `setPrices` sets the host file's prices, and `setLog` replaces the log's text. */
export type OutcomesFiles = Readonly<{ stateDir: string; hostPath: string; setPrices: (prices: readonly PriceRow[] | undefined) => void; setLog: (text: string) => void }>;

/** What the stand's instance holds for its scorecard: a week of merges, nothing it can read, or a week in which nothing finished. */
export type ScorecardState = "full" | "unknown" | "empty";

/** What the page test's instance answers a scorecard read with. */
export type ScorecardAnswer = ScorecardState | "failed";

/** What gives the answer of each scorecard read, asked at the read. */
export type ScorecardAnswers = () => ScorecardAnswer;

/** Which pull request of the scorecard's week merged, and in which repository: agent-org where none is named. */
export type MergedAt = Readonly<{ url: string; repository?: string }>;

/** What the stand answers its own routes from. */
export type OwnRoutes = Readonly<{ files: OutcomesFiles; fails: Failure | undefined; scorecard: ScorecardState }>;

/** The options of the outcomes' fetch: the stand under the other routes, a failure the outcomes route answers with, and what the scorecard is worked out from. */
export type OutcomesFetchOptions = Readonly<{ stand?: Stand; fails?: Failure; scorecard?: ScorecardState }>;

/** A `fetch` for the outcomes page, which also records the paths it was asked. */
export type OutcomesFetch = Fetch & Readonly<{ paths: string[] }>;
