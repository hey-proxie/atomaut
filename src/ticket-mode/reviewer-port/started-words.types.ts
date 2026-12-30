/** What a reviewer's start was answered with: its seat, whether it took a claim over, and why it has none. */
export type LaunchedReviewer = Readonly<{ label: string; tookOver?: string; unclaimed?: string }>;
