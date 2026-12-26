/** What one drive of `main` sent, printed and exited with, and how many times its Acceptance ran. */
export interface Drive { code: number; sent: string[][]; acceptance: number; out: string; err: string }

/** How one drive of `main` is set up: the row bodies by number, the changed paths, and what the `remote` read answers with. */
export type RegionDriveOptions = { rows?: Record<number, string>, changed: string[], origin?: string };

/** One replayed refusal and the run that clears it: what the refusal and the cleared run must say. */
export type ReplayCase = { name: string; closes: string; rows: Record<number, string>; changed: string[]; refused: RegExp; refusedPath: RegExp; clearing: { body: string; changed: string[] }; clearedMessage?: string };
