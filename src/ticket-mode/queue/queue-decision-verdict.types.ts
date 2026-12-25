/** A note a look at run `key`'s pull requests puts on it, or null to clear the one of its kind, written at `now`. */
export type Noted = Readonly<{ key: string; note: string | null; now?: number }>;
