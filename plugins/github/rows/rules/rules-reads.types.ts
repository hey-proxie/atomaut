import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { PullCommit } from "../../../../src/plugins/contracts/code-host-rows-facts.types.ts";

/** What `blockedByOf` answers. */
export type BlockedByOfResult = { blockedBy?: { nodes?: { number?: number; state?: string }[] } };

/** What `bodyAndLabelsOf` answers. */
export type BodyAndLabelsOfResult = { body?: string; labels?: unknown[] };

/** The arguments of `rowCarriesLabel`. */
export type RowCarriesLabelArguments = { repo: string; number: number; label: string; run: RowsRun };

/** Anything that carries the labels of a row, as far as they are read. */
export type LabelsCarrying = { labels?: { name?: string }[] };

/** Anything that carries the commits of a pull request. */
export type CommitsCarrying = { commits?: PullCommit[] };
