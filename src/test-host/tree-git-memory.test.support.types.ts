/** A checkout: its commit, or `null` for one with none, the files it committed, and the symlinks it committed, path to target. */
export type Checkout = Readonly<{ head: string | null; files?: Readonly<Record<string, string>>; links?: Readonly<Record<string, string>> }>;
