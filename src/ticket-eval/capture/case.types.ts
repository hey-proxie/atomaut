/**
 * Types of a captured case: what `capture` reads, and what it writes. `builder.json` and `ticket.md` are all a builder is ever given.
 */
import type { LeakPattern } from "../../lib/guards/generic-leak-patterns.types.ts";
import type { NamingCommit, PastComment, PastPull } from "../../plugins/contracts/code-host-rows-plumbing.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { OutcomeRecord } from "../../ticket-mode/outcomes/index.types.ts";

/** The reads of the code host a capture makes. */
export type PastCodeHost = Readonly<{
  pullOf: (repository: string, number: number) => PastPull;
  commitsNaming: (repository: string, text: string) => readonly NamingCommit[];
  /** A file of the repository at a commit, or null when it has none there. */
  fileAt: (repository: string, path: string, sha: string) => string | null;
}>;

/** One pull request of the ticket, as the code host has it. */
export type Pull = Readonly<{ url: string; repository: string; number: number } & PastPull>;

/** A held-out pull request: its diff and comments are in files of their own. */
export type PullRecord = Readonly<Pick<Pull, "url" | "repository" | "number" | "createdAt" | "mergedAt">>;

/** A comment or a review of a pull request. */
export type ReviewComment = Readonly<{ pull: string } & PastComment>;

/** A commit on the repository after the merge that names the ticket. */
export type LaterFix = NamingCommit;

/** What a captured case never shows a builder. */
export type HeldOut = Readonly<{ pulls: readonly PullRecord[]; mergedDiff: string; reviewComments: readonly ReviewComment[]; laterFixes: readonly LaterFix[] }>;

/** How close to the start of the work the ticket's text is. */
export type TicketSource = "as-started" | "saved-later" | "as-now";

/** The ticket as a builder reads it. */
export type StartTicket = Readonly<{ source: TicketSource; title: string; text: string; readAt: string | null; attachments: readonly string[] }>;

export type CheckRecipe = Readonly<{ command: string; from: string }>;

export type Environment = Readonly<{ platform: string; node: string | null; packageManager: string | null }>;

/** Everything a builder is prepared from (`builder/builder.json`). */
export type Builder = Readonly<{
  ticket: { key: string; title: string };
  acceptance: string;
  repository: string | null;
  preWorkCommit: string | null;
  environment: Environment;
  provider: string | null;
  model: string | null;
  modelIds: readonly string[];
  effort: string | null;
  budgets: { trialMinutes: number; timeBudget: string | null };
  check: CheckRecipe | null;
  attachments: readonly string[];
}>;

/** What a case is short of, by name. A case is never filled in with a guess. */
export type Flag =
  | "ticket-saved-later" | "ticket-as-now" | "ticket-time-unchecked" | "attachments-left-out" | "no-acceptance-criteria" | "no-run-record" | "no-pull-request"
  | "no-merged-pull-request" | "no-pre-work-commit" | "other-repositories" | "no-check-recipe" | "no-hidden-tests" | "held-out-redacted"
  | "merged-diff-redacted";

export type Split = "development" | "holdout";

/** `case.json`: what the case is, and what it is short of. */
export type CaseRecord = Readonly<{ version: 1; ticket: string; split: Split; capturedAt: string; ticketSource: TicketSource; incomplete: readonly Flag[] }>;

/** What `capture` reads and writes with. The tracker and the code host are only ever read. */
export type CaptureDependencies = Readonly<{
  readTicket: (key: string) => Promise<Ticket | null>;
  codeHost: PastCodeHost;
  /** The board's state directory: `tickets/` holds its saved run files, and the cases are written under `evals/cases/`. */
  stateDir: string;
  /** What is taken out of every file of a case, beside the secrets `redact.ts` knows: the project's own leak patterns. */
  leakPatterns: readonly LeakPattern[];
  now: () => number;
}>;

/** What a capture wrote, and where. */
export type Captured = Readonly<{ folder: string; record: CaseRecord; redactions: number }>;

/** What the board saved of the ticket's runs. */
export type RunFiles = Readonly<{ brief: string | null; ticketDirectory: string; runs: readonly OutcomeRecord[]; pullUrls: readonly string[] }>;

/** What was read of a ticket, and what it was short of. */
export type Found = { ticket: StartTicket; builder: Builder; heldOut: HeldOut; flags: Flag[] };

export type TicketAsk = { files: RunFiles; dependencies: CaptureDependencies; firstPull: Pull | undefined; flags: Flag[] };

/** Where the work started: its repository, its pull requests there, and what the repository stated at that commit. */
export type Work = { pulls: readonly Pull[]; repository: string | null; sha: string | null; environment: Environment; check: CheckRecipe | null };

export type BuilderAsk = { ticket: StartTicket; files: RunFiles; work: Work; flags: Flag[] };

export type Writing = { folder: string; record: CaseRecord; found: Found };

/** One file of a case by its path in it, redacted, and how many matches were taken out of it. */
export type CaseFile = Readonly<{ path: string; text: string; count: number }>;

/** A redacted text, and how many matches were taken out of it. */
export type Redacted = Readonly<{ text: string; count: number }>;

/** The ticket as one saved brief holds it. */
export type SavedTicket = Readonly<{ title: string; description: string; comments: string; parent: string; readAt: string | null; files: readonly string[]; hasParentFiles: boolean }>;

/** A line of `opened-pulls.jsonl`. */
export type OpenedPullLine = Readonly<{ url: string }>;

/** The fields of a `package.json` a check recipe is read from. */
export type Manifest = { engines?: { node?: string }; packageManager?: string; scripts?: Record<string, string> };

/** A repository's check script, how its package manager installs what it needs and how it runs it. */
export type CheckScript = Readonly<{ script: string; install: string; run: string }>;

/** A read of one file of a repository. */
export type FileRead = () => string;

/** What a refused read of the code host carries beside its message. */
export type RefusedRead = Readonly<{ stderr?: unknown }>;

/** A held-out name, and the pattern that finds it in a builder's text. */
export type HeldOutName = Readonly<{ name: string; pattern: RegExp }>;

export type Recipe = { environment: Environment; check: CheckRecipe | null };

/** Where a work brief's ticket section starts, and where its files heading does. */
export type TicketBounds = Readonly<{ start: number; files: number }>;

export type TextChange = (text: string) => string;

/** One file of the repository at the commit asked about, or null. */
export type ReadFile = (path: string) => string | null;
