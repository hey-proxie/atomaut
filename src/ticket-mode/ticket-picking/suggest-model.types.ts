import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { OutcomeRecord } from "../outcomes/outcome-record.ts";

/** What the footer shows: the model and effort, the first-pass rate as a whole percent, the sample size, the kind it was read from, and the reason in words. */
export type Suggestion = Readonly<{ model: string; effort: string; firstPass: number; n: number; label: string; repo: string; reason: string }>;

/** What `/api/suggestion` answers: the suggestion for the tickets it names, or null when there is none. */
export type SuggestionView = Readonly<{ suggestion: Suggestion | null }>;

/** What a ticket is matched to past runs by: its repository, or null when it names none on this machine, and its labels. */
export type TicketKind = Readonly<{ repo: string | null; labels: readonly string[] }>;

/** The repository and labels a batch's tickets all share. */
export type SharedKind = Readonly<{ repo: string; labels: readonly string[] }>;

/** The reviewed runs of one label, by model and effort: how many passed at their first review, and how many were counted. */
export type Group = { model: string; effort: string; label: string; passed: number; n: number };

/** The fewest reviewed runs a group needs to be suggested. */
export type SuggestOptions = Readonly<{ minSample: number }>;

/** The outcome log as last parsed, and the file's size and change time then. */
export type OutcomeLogCache = Readonly<{ path: string; size: number; mtimeMs: number; records: readonly OutcomeRecord[] }>;

/** What a suggestion is read for: the board's state folder, the batch's tickets, the repositories cloned here, and the fewest reviewed runs a group needs. */
export type SuggestionInput = Readonly<{ stateDir: string; tickets: readonly Ticket[]; clones: readonly string[] } & SuggestOptions>;

/** One run's record as the tests write it: its pull request, model, effort, the reviewer's verdicts in order, and the repositories and labels of its ticket. */
export type RunOf = Readonly<{ pullNumber: number; model: string; effort: string; verdicts: readonly string[]; repos?: readonly string[]; labels?: readonly string[] }>;

/** How many of a test's runs were approved at their first review and how many were sent back, and the number of the first run's pull request. */
export type RunCounts = Readonly<{ passed: number; failed: number; from?: number }>;

/** The outcome log cache the suggestion keeps between reads: the last log parsed, or null before any. */
export type OutcomeLogCacheSlot = { last: OutcomeLogCache | null };
