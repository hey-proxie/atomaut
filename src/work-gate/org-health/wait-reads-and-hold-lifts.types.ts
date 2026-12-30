import type { RowsMergeGuardReads } from "../../plugins/contracts/code-host-rows/merge-guard-reads.types.ts";
import type { PrLabel } from "../../pulls/pr-state/red-pr.types.ts";
/** Where a referenced item lives: its repository (`null` for the home one) and its number. */
export type WaitRefLocation = { repo: string | null; number: number; };

/** An issue or pull request a hold refers to, as the code host answers it. */
export type RawRef = Partial<Omit<WaitRefAnswer, "labels">> & { labels?: PrLabel[] };

type WaitRefAnswer = ReturnType<RowsMergeGuardReads["waitRefOf"]>;
