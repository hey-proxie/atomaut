/** One `--label` in argv: where it starts, how many argv entries it spans, and the label names it gives. */
export type LabelOccurrence = { start: number; span: 1 | 2; values: string[]; };
