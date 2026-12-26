/** Whether a brief opens its pull request through the PR-open path: whether it names it, and whether it forbids the raw form. */
export type BriefPrOpen = { names: boolean; forbidsRaw: boolean };

/** Whether a label exists in the repository. */
export type LabelCheck = (name: string) => boolean;
