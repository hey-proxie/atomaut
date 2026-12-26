import type { OutcomeReview, OutcomeRound } from "../../../src/ticket-mode/outcomes/index.types.ts";
import type { PriceRow } from "../../../src/trace/pricing/prices.ts";
import type { Fetch } from "../../src/api/request.types.ts";
import type { Failure, Stand } from "../fixtures.types.ts";

/** One run the outcome log records: its ticket, model, effort, labels, pull requests, rounds and reviews. */
export type Run = Readonly<{ ticket: string; model: string; effort: string; labels: readonly string[]; prs: readonly string[]; rounds: readonly OutcomeRound[]; reviews?: readonly OutcomeReview[] }>;

/** An instance's state folder and host file, in a scratch folder: `setPrices` sets the host file's prices, and `setLog` replaces the log's text. */
export type OutcomesFiles = Readonly<{ stateDir: string; hostPath: string; setPrices: (prices: readonly PriceRow[] | undefined) => void; setLog: (text: string) => void }>;

/** The options of the outcomes' fetch: the stand under the other routes, and a failure the outcomes route answers with. */
export type OutcomesFetchOptions = Readonly<{ stand?: Stand; fails?: Failure }>;

/** A `fetch` for the outcomes page, which also records the paths it was asked. */
export type OutcomesFetch = Fetch & Readonly<{ paths: string[] }>;
