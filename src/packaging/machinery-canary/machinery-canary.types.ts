import type { CanaryFacts } from "../../org-health.ts";

/** The facts a tick reads, set over the defaults, with `refusalsAt` the times (ms) of the claim refusals. */
export type FactsOverrides = Partial<CanaryFacts> & { refusalsAt?: number[] };

/** The options of an in-memory state: the text the store starts with, and whether filing an incident is refused. */
export type MemoryIoOptions = { initial?: string | null; refuseIncident?: boolean };

/** An incident the in-memory filer recorded: its title and body. */
export type FiledIncident = { title: string; body: string };

/** The setup of a `wakes-held` canary: whether the account was paused in the hour before the flag. */
export type WakesHeldSetup = { pausedBefore: boolean };

/** One tick of the `wakes-held` canary at a minute, given that tick's deferred-wake count. */
export type WakesHeldTick = (minute: number, deferredWakes: number) => unknown;

/** The lanes one tick reads: the pull requests, the Ready rows, the other repositories and the paced skips. */
export type SampledLanes = { prs: any[] | null; readyRows: any[] | null; others: { refused: string[]; }[]; pacedSkips: { refused: string[]; }[]; };
