import type { deliberateRefusalVerdict } from "../decisions/deliberate-refusal.ts";
import type { Run } from "./code-host-reads.types.ts";

/** The two output seams a refusal gate says its line through. */
export type GateSeams = { log: (line: string) => void; error: (line: string) => void; };

/** The pull request a gate reads, with its repository and the runner it is read through. */
export type GateTarget = { number: string; repo: string; run?: Run; } & GateSeams;

/** The pull request a body-reading gate checks, with its body. */
export type BlockerGateInput = GateTarget & { prBody: string | null; };

/** The cross-repo gate's input: the body-reading gate's, with the runner that reads the other repository. */
export type CrossRedGateInput = BlockerGateInput & { runner: Run; };

/** A cross-repo red verdict: the refusal, and the files it names. */
export type CrossRepositoryRed = { kind: "cross-repo-red"; why: string; files: string[]; };

/** The input of the gate that disarms a cross-repo red pull request. */
export type DisarmAndAnnounceInput = GateTarget & { crossRed: CrossRepositoryRed; };

/** The input of the deliberate-refusal gate: the pull request, its author, the runner, and the verdict reader. */
export type DeliberateGateInput = GateSeams & { number: string; repo: string; author: string | null | undefined; runner: Run; deliberateVerdict: typeof deliberateRefusalVerdict; };

/** The input of every refusal gate run before arming: the pull request, its author and body, and the seams. */
export type RefusalGatesInput = GateSeams & { number: string; repo: string; author: string | null | undefined; prBody: string | null; run?: Run; deliberate?: typeof deliberateRefusalVerdict; };
