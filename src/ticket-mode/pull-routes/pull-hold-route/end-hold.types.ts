/** What goes on holding a pull request after a release (null when nothing does), and what ends that (`until`, which follows "which"). */
export type Holder = Readonly<{ stillHeld: string | null; until?: string }>;

/** How a release ended its holds: which it ended and what goes on holding the pull request, or why they did not end. */
export type EndedHold = (Holder & Readonly<{ ended: readonly string[] }>) | Readonly<{ failure: string }>;
