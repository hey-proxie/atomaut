import type { Scope } from "../events/event-queue.ts";

/** One open pull request as `pr list --json` shaped it. Only `number` is read here; the rest is carried untouched. */
export type PrEntry = { number: number; [field: string]: unknown; };

/** The remembered list of pull requests read whole, or the reason there is none. */
export type PrListRead =
  | { ok: true; readAtMs: number; prs: PrEntry[]; }
  | { ok: false; reason: "missing" | "unreadable" | "too-old"; detail: string; };

/** The successful reading of the remembered list. */
export type OkPrListRead = Extract<PrListRead, { ok: true }>;

/** The inputs of a write of one repository's whole list: the file, the repository, its pull requests and the instant of the whole read. */
export type PrListWrite = { path: string; repo: string; prs: readonly PrEntry[]; readAtMs: number; };

/** The inputs of a read of one repository's remembered list: the file, the repository, the instant now and the oldest a whole read may be. */
export type PrListRequest = { path: string; repo: string; nowMs: number; maxAgeMs: number; };

/** What the memory file held for every repository, as it was read. */
export type StoredRepos = Record<string, { readAtMs: number; prs: PrEntry[]; }>;

/** The memory file's repositories, or the reason it could not be read. */
export type FileRead = { repos: StoredRepos; error?: undefined; } | { repos?: undefined; error: { reason: "missing" | "unreadable"; detail: string; }; };

/** Why a memory file could not be read: it is missing, or it is unreadable, and what the reader saw. */
export type UnreadableFile = { reason: "missing" | "unreadable"; detail: string; };

/** Distinct on purpose: each is a different thing for the wiring to log, and a test pins one case to each. */
export type WholeReason = "missing" | "unreadable" | "too-old" | "unnamed-scope" | "view-failed";

/** The patched list of pull requests, or the verdict that the whole list must be read again. */
export type NarrowedPrList =
  | {
    mode: "narrowed";
    /** The patched list, newest first, as `pr list` orders it (a pull request's number rises with its creation). */
    prs: PrEntry[];
    /** The whole read's instant: write a patched list back with THIS as `readAtMs`, never the current tick's. */
    readAtMs: number;
    /** The numbers `view` was called for, in call order. */
    viewed: number[];
    /** The numbers carried over from the memory without a call. */
    remembered: number[];
  }
  | { mode: "whole"; reason: WholeReason; detail: string; };

/** The verdict that the whole list must be read again, and why. */
export type WholeVerdict = { whole: NarrowedPrList };

/** The inputs of a narrowing: the repository, the remembered list, the scopes this tick's events named, and the view of one pull request. */
export type PrListNarrowing = {
  repo: string;
  memory: PrListRead;
  scopes: readonly Scope[];
  view: (number: number) => unknown;
};

/** The inputs of patching the named pull requests into the remembered list. */
export type ViewNamedInput = { memory: OkPrListRead; named: Set<number>; view: (number: number) => unknown; };

/** The inputs of applying one named pull request's view to the list. */
export type ApplyNamedViewInput = { number: number; view: (number: number) => unknown; byNumber: Map<number, PrEntry>; };

/** A view of one pull request: the answer, or the verdict that the view threw. */
export type ViewedPullRequest = { answer: any } | WholeVerdict;

/** The inputs of finding the pull requests the scopes name for one repository. */
export type NamedPullRequestsInput = { memory: OkPrListRead; repo: string; scopes: readonly Scope[] };

/** The pull request numbers the scopes name, as a set. */
export type NamedNumbers = { named: Set<number> };

/** The inputs of one scope's naming: the set it adds to, the scope, the remembered list and the repository. */
export type AddScopeNamesInput = { named: Set<number>; scope: Scope; memory: OkPrListRead; repo: string; };

/** The inputs of one scope's outcome: the scope, the remembered list and the repository. */
export type ScopeOutcomeInput = { scope: Scope; memory: OkPrListRead; repo: string; };

/** The pull request numbers one scope names, as a list. */
export type ScopeNamedNumbers = { named: number[] };

/** The outcome of one scope: the numbers it names, or the verdict that the whole list must be read again. */
export type ScopeOutcome = ScopeNamedNumbers | WholeVerdict;

/** Answers one pull request as `pr list --json` shapes it, plus `state`, by its number. */
export type PrView = (number: number) => unknown;
