/** A fact about a referenced item: its state, its labels, and when it resolved and last changed. */
/** A held pull request as the fake `gh` holds it: its labels, and whether auto-merge is armed. */
export type HeldPr = { labels: string[]; armed: boolean; };
