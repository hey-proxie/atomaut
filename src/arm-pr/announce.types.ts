import type { Run } from "./code-host-reads.types.ts";

/** Why a PR is refused, and what the refusal waits on: open blockers, red cross-repo files, or a deliberate refusal. */
export type RefusalVerdict = { why: string; blockers: number[]; } | { why: string; files: string[]; } | { why: string; deliberate: true; };

/** The options {@link announceBlocked} takes: the PR, the refusal, and the seams it is read and said through. */
export type AnnounceBlockedOptions = {
  number: string | number; repo: string; verdict: RefusalVerdict; run?: Run; error: (line: string) => void; lead?: string;
};

/** What a refusal did on the PR: posted its comment, or found the marker of one already there. */
export type RefusalPosting = { posted: boolean; };

/** What {@link postRefusalComment} is given: the PR, the marker and the lines of its comment. */
export type PostRefusalOptions = { number: string | number; repo: string; run?: Run; marker: string; lead?: string; why: string; tail: string; };
