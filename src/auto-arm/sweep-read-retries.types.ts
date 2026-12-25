/** Reads whether a pull request's field is true, for the pull request's number and repository. */
export type PullFieldRead = (number: string, repository: string) => boolean;

/** The bounds, the read and the seams of a bounded, waited re-read. */
export type RetryReadInput = { number: string; repo: string; label: string; reads: number; waitMs: number; waitFor: (realMs: number) => number; read: PullFieldRead; sleep: (ms: number) => void; log: (line: string) => void; };

/** One round of a re-read: which round it is, out of how many, and the read it makes. */
export type ReadRound = { number: string; repo: string; label: string; round: number; reads: number; read: PullFieldRead; log: (line: string) => void; };
