/** Whether an attempt spent on real trials. */
export type Mode = "live" | "simulated";

/** How an attempt ended: `rejected` was worse or broke a limit, `inconclusive` showed no useful difference. */
export type Verdict = "qualified" | "rejected" | "inconclusive" | "simulated";

export type StartedLine = Readonly<{ v: 1; kind: "start"; id: string; at: number; fingerprint: string; patchHash: string; base: string; mode: Mode }>;

/**
 * `ran: false` marks an end before any trial: nothing was measured or spent, so it makes nothing wait and counts against no limit. `inputs` names what such an attempt was made of, and the same
 * are not tried again.
 */
export type EndedLine = Readonly<{ v: 1; kind: "end"; id: string; at: number; verdict: Verdict; reason?: string; costUsd: number | null; ran?: false; inputs?: string }>;

/** The patch of an attempt whose start line could not name one, since a model had yet to write it. */
export type PatchedLine = Readonly<{ v: 1; kind: "patch"; id: string; at: number; patchHash: string }>;

export type LedgerLine = StartedLine | PatchedLine | EndedLine;

/** One attempt: its start, and its end, or null for one with no end on record. */
export type Attempt = StartedLine & Readonly<{ end: EndedLine | null }>;

/** What would be tried: a patch on a problem. */
export type Candidate = Readonly<{ fingerprint: string; patchHash: string }>;
