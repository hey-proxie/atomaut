/** The share of the last 10 and 60 seconds, in percent, that work was stalled. */
export type PsiLine = Readonly<{ avg10: number; avg60: number }>;

/** `some`: at least one task was stalled. `full`: every task was. */
export type Psi = Readonly<{ some: PsiLine; full: PsiLine }>;
