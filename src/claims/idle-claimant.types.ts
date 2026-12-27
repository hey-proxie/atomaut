import type { DeclarationReading } from "../agents/worker-state.ts";

/** A herdr agent of the whole-org listing: the session label it runs under, and its status. */
export type Agent = { label: string, status: string };
/**
 * A `gh pr list --json` object, as `readPrs` returns it, plus `checksPending`, which THE GATE derives: the rollup is read only where `stillRunning` and `newestPerName` live, so this leaf neither re-decides what a running check is nor reads a rollup unnarrowed.
 */
export type IdlePr = { number?: number, repoKey?: string, reviewDecision: string | null, labels?: ({ name?: string } | string)[], checksPending?: boolean, failingChecks?: string[] };
/** A pull request of the holder's own that is red, with the names of its failing checks. */
export type RedPr = { number?: number, repoKey?: string, checks: string[] };
/** What an idle holder's reading says: unknown, not idle, waiting on a named field, watching the clock, or stalled. */
export type IdleReading = { kind: "unknown", why: string } | { kind: "not-idle", status: string | null } | { kind: "waiting", fields: string[] } | { kind: "watching", since: number, idleMs: number } | { kind: "stall", since: number, idleMs: number, declared?: DeclarationReading };
/** The facts an idle holder's reading is taken from: its session, its row's waits, its pull requests, whether it built, and its declaration. */
export type IdleClaimantFacts = { session: string | null; waitKinds?: string[]; prs?: IdlePr[]; built?: boolean; declared?: DeclarationReading; };
/** The clock and listing an idle holder's reading is taken against: the time, the whole-org listing, and the start of the idle run. */
export type IdleClaimantClock = { now: number; agents: Agent[] | null; idleSince: number | null; };
/** The inputs of the waiting reading: the holder's facts, the listing, and whether inferred pull request kinds are ignored. */
export type WaitingInput = { facts: { waitKinds?: string[]; prs?: IdlePr[] }; agents: Agent[]; ignoreInferred: boolean; };
/** The facts the idle period that applies to a holder is read from. */
export type IdleLimitFacts = { built?: boolean; prs?: IdlePr[]; declared?: DeclarationReading; };
/** The inputs of the reading a holder earns before its own status is read: its session and the whole-org listing. */
export type UnreadyInput = { session: string | null; agents: Agent[]; };
/** The inputs of an excused declaration's reading: whether the regime is on, whether the holder is red, and its declaration. */
export type ExcusedInput = { regime: boolean; red: boolean; declared: DeclarationReading | undefined; };
/** The facts that say whether the stopped clock applies to a holder: whether it built, and its open pull requests. */
export type StoppedHolder = { built?: boolean; prs?: IdlePr[]; };
/** The inputs of the idle clock: the holder's facts, the clock and listing, and whether the declaration regime is on. */
export type IdleClockInput = { facts: IdleLimitFacts; context: IdleClaimantClock; regime: boolean; };
