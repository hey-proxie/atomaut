/** The last run of the declared command, or of the pass standing aside: when, whether it moved the checkout, the first line of why not, and the command. */
export type LastRun = Readonly<{ at: number; ok: boolean; command: string; line: string | null }>;

/** The ref compared with (`origin/main`), when origin was last fetched (ms), the last fetch's error, and the last run. */
export type CheckoutRecord = Readonly<{ ref: string | null; fetchedAt: number | null; fetchError: string | null; run: LastRun | null }>;
