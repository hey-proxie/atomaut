import type { ClaimedRow } from "../../closes-mismatch-check/closes-mismatch-check-program.ts";

/** What one drive of `main` sent, asked, printed and exited with. */
export interface Drive { code: number; sent: string[][]; acceptance: number; asked: string[]; out: string; err: string }

/** How one drive of `main` is set up: the open claimed rows of each tracker, the branch, and whether the claimedRows seam is given. */
export type DriveOptions = { trackers: Record<string, ClaimedRow[] | null>; branch?: string; wired?: boolean };
