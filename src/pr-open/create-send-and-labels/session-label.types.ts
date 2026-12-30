import type { LabelExists } from "../create-send-and-labels.types.ts";
import type { ErrorLine, GhRun } from "../index.types.ts";

/** The label a create's owner is given, and the seams that make it when the repository lacks it. */
export type LabelWarnInput = { run: GhRun; err: ErrorLine; owner: string | null; labelExists?: LabelExists; rest: string[] };

/** The seams of a label made for a create: its runner and reader, and the repository it is made in. */
export type EnsureLabelSeams = { run: GhRun; labelExists?: LabelExists; repo: string | null };

/** The owner and the branch a label is made after a create for. */
export type LabelAfterCreateInput = { owner: string | null; branch: string | null };

/** The seams of a label made after a create: the runner, the printer, the owner, the label reader and the branch. */
export type LabelCreatedInput = { run: GhRun; err: ErrorLine; owner: string | null; labelExists?: LabelExists; branch: string | null };
