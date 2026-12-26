/** A copy of `wake.ts` under a fresh root: its entry, and the environment that points a run at that copy. */
export type WakeCopy = { entry: string; env: Record<string, string>; };

/** The roster file `sessions.json`, as the copy reads it: its live sessions. */
export type SessionsFile = { live: Record<string, unknown>[]; };
