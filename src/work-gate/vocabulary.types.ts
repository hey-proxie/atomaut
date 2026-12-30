import type { PrLabel } from "../pulls/pr-state/red-pr.types.ts";

/** A row or pull request as far as its labels are read. */
export type LabelledItem = { labels?: PrLabel[] };
