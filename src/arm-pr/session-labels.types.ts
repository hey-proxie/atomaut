import type { Run } from "./code-host-reads.types.ts";

/** The pull request to label, with its repository, body, and the runner it is read through. */
export type LabelArmInput = { number: string; repo: string; prBody: string | null | undefined; run?: Run; };

/** A row a pull request closes: the repository it lives in and its number. */
export type ClosedRowRef = { repo: string; number: number; };

/** What labelling a pull request did: whether a retired session label refused the arm. */
export type LabelOutcome = { refused: boolean; };

/** A session label that names no live session, with whether it is retired. */
export type UnknownSessionLabel = { label: string; retired: boolean; };

/** The labels a pull request should carry, and the text that says them. */
export type WantedLabels = { labels: string[]; text: string; };

/** The pull request whose wanted labels are re-read: its repository, body, and the runner. */
export type LabelsWantedInput = { repo: string; prBody: string | null; run?: Run; };
