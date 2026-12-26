import type { WaitFacts } from "../holds/wait-condition.ts";
import type { IdleHoldIncident } from "../pulls/pr-hold-state.types.ts";

/** An incident, and who holds the pull request (the prompt names them) and which repository's key names it (the order's subject). */
export type HeldIncident = IdleHoldIncident & { holders: string[]; repoKey: string | undefined };

/** A pull request as the open lists hold it: its number, labels, body, comments and the repository it is in, when it is keyed. */
export type RawPullRequest = { number: number; labels?: unknown[]; body?: unknown; comments?: unknown[]; repo?: string; repoKey?: string; updatedAt?: unknown };

/** A label as the open lists hold it: a `{ name }` object, or the name itself. */
export type NamedLabel = { name?: unknown };

/** Where one line of the tick's report goes. */
export type LogSink = (line: string) => void;

/** The inputs of `idleHoldIncidents`: the open pull requests and the wait facts, each `null` when its read was refused. */
export type IdleHoldInput = { prs: RawPullRequest[] | null; facts: WaitFacts | null; now: number; repo: string; log?: LogSink; };

/** The inputs of one tick's pass over the held pull requests. */
export type IdleTickInput = { prs: RawPullRequest[]; facts: WaitFacts; now: number; repo: string; log: LogSink; };

/** What one tick's reads share: the open pull requests, the wait facts, the clock, the first repository and the open items. */
export type IdleTickContext = { prs: RawPullRequest[]; facts: WaitFacts; now: number; repo: string; openItems: Set<string>; };

/** The labels and holders of one held pull request, with the tick's context. */
export type HoldReadInput = { labels: string[]; holders: string[]; ctx: IdleTickContext; };

/** The repository and number a closing pull request names, and the first repository the tick reads. */
export type ClosingLookup = { number: number; targetRepo: string; repo: string; };

/** The most orders one tick offers. */
export type IdleHoldOrderCap = { limit: number; };
