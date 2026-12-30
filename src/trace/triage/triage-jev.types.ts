import type { Label, ProviderQuestion, TriageDependencies } from "../../routes/triage-provider.types.ts";
import type { loadLabels } from "./triage-sample-program/wake-labels.ts";

/** The labelled sheet, as `loadLabels` reads it. */
export type Sheet = ReturnType<typeof loadLabels>;

/** One row of the labelled sheet. */
export type SheetRow = Sheet["rows"][number];

/**
 * One row's reading. `label` is what is WRITTEN; `asked` is what Jev said (null when it was not asked or did not answer), and `confidence` is Jev's, null when it gave none.
 * `outcome` says why the label is what it is: `kept` (at or over the threshold), `under` (a label under it, written `wake`), `failed` (no usable answer) or `no-cause` (not asked).
 * The file keeps `asked`, so the threshold can be re-read from it without a second run.
 */
export type Reading = { position: number; label: Label; asked: Label | null; confidence: number | null; outcome: "kept" | "under" | "failed" | "no-cause"; reason: string };

/** What the run cost, as the API reported it. `unreported` counts replies that carried no `usage`, so a total over fewer replies is not read as a total over all of them. */
export type Usage = { requests: number; inputTokens: number; outputTokens: number; unreported: number };

/** The input and output tokens one reply reported, or `undefined` when it reported none. */
export type ReportedTokens = { input: number; output: number; } | undefined;

/** What `wakeWith` reads: the row, why it was not routed, and any fields of the reading it keeps. */
export type WakeWithInput = { row: SheetRow; outcome: Reading["outcome"]; reason: string; rest?: Partial<Reading>; };

/** The host's `triage` block, as the jev provider reads it: the provider it declares and the confidence a label needs. */
export type JevHostTriage = { provider: "jev"; minConfidence: number; };

/** The arguments `parseArguments` reads from the command line. */
export type JevArguments = { input: string | null; out: string; threshold: number | null; host: string | null; };

/** What one run prints: the sheet, its readings, what the requests cost and the threshold. */
export type RunReport = { sheet: Sheet; readings: Reading[]; usage: Usage; threshold: number; };

/** The sheet, the provider's dependencies, the confidence a label needs and how many requests may be in flight. */
export type ScoreSheetInput = { sheet: Sheet; deps: TriageDependencies; threshold: number; concurrency?: number; };

/** One reading per sheet row, and what the requests cost. */
export type ScoreSheetResult = { readings: Reading[]; usage: Usage; };

/** What `readRow` reads: the row, the counted provider dependencies, its questions and the threshold. */
export type ReadRowInput = { row: SheetRow; counted: TriageDependencies; questions: Readonly<Record<string, ProviderQuestion>>; threshold: number; };

/** Jev's answer to the question, with the label it chose and its confidence. */
export type JevAnswer = { asked: Label; confidence: number; };

/** The fields of a raw answer that `readLabel` reads, before they are checked. */
export type RawJevAnswer = { choice?: unknown; confidence?: unknown; };

/** The token tally of a run: the usage it adds to, and the function that tallies one reply. */
export type TokenTally = { usage: Usage; tally: TokenCounter; };

/** Adds one reply's reported tokens to the usage. */
export type TokenCounter = (tokens: ReportedTokens) => void;

/** The fetch of the counted provider, beside the usage it adds to. */
export type CountedFetch = { fetch: typeof fetch; usage: Usage; };

/** The body of a reply, as far as its token usage is read. */
export type ReportedBody = { usage?: { input_tokens?: unknown; output_tokens?: unknown } };

/** Runs one item, and gives its result. */
export type Work<T, R> = (item: T) => Promise<R>;
