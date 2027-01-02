/** A pull request the board holds, with how long it has been held (ms), as `check_in` tells it (HEY-679). */
export type HeldPullRow = Readonly<{ url: string; key: string; heldMs: number; waits: string }>;
