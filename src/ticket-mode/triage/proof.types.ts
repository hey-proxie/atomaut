/**
 * Types of `proof.ts`.
 */
import type { Repository, Seams } from "./triage.types.ts";

/** What a proof is checked against. */
export type ProofAsk = Readonly<{ repositories: readonly Repository[]; seams: Pick<Seams, "readPullMerge" | "fileAt">; mergedBefore?: string }>;

/** What checking a proof found: why it fails, or when the pull request it names merged. */
export type ProofFound = Readonly<{ why?: string; mergedAt?: string }>;
