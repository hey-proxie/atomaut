/** What one clear-or-compact decision is made from: how long ago the last order landed, the lead's cache-read tokens, and its state file size. */
export type DecideOptions = { agoMs: number; tokens: number; stateBytes: number | null };
