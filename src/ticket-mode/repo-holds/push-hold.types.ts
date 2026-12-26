import type { ViewEntry } from "../board-view/view-types-and-filters.ts";
import type { PushCheck } from "../pool-settle/pool-push-check.types.ts";

/** The check that failed: its error and the checkout it failed in. */
export type FailedCheck = Extract<PushCheck, { ok: false }>;

/** How a fake git answers each push: the output of the push, or undefined for a push that is refused. */
export type PushReply = (index: number, cwd: string) => string | undefined;

/** What a test gives its pool: the keys, the clone of each, how each push is answered, and the limits. */
export type PoolSetup = Readonly<{ keys: readonly string[]; repos: Readonly<Record<string, string>>; push: PushReply; max?: number; started?: number }>;

/** The card of one run, as the queue view shows it: the run, and every run the view lists. */
export type RunCard = Readonly<{ entry: ViewEntry; entries: readonly ViewEntry[] }>;

/** The repository holds a release answers with, as a test reads them. */
export type RepositoryHoldsAnswer = Readonly<{ repoHolds?: Record<string, unknown> }>;

/** What is written to stderr while it is captured: the lines so far, and the disposable that puts the stream back. */
export type StderrCapture = Readonly<{ lines: string[] }> & AsyncDisposable;

/** What a test runs while the board's stderr is captured. */
export type WhileLogged = () => Promise<void>;
