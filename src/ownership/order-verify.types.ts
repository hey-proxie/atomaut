/** One delivery in the wake ledger: when it was written, its cause key and the session it was delivered to (`undefined` when none). */
export type Delivery = { at: number, key: string, session: string | undefined };

/** Whether a delivery is in the gate's ledger: verified, with its recipient, time and cause key, or not, with the reason. */
export type Verdict =
  | { verified: true, session: string, at: number, causeKey: string }
  | { verified: false, reason: string };

/** Reads a file's text from its path. */
export type PathReader = (path: string) => string;
