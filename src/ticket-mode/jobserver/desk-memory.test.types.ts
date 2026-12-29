/** A look a test takes: what the command's scope uses, how long after the last one, and what the host has free. */
export type Look = Readonly<{ bytes: number; minutes?: number; availableBytes?: number }>;

/** A look a test of the recent use takes: with no `bytes` the scope is not seen. */
export type RecentLook = Readonly<{ bytes?: number; seconds?: number; availableBytes?: number }>;

/** What a run of looks at a command shows: what it uses, and what the host has free. */
export type Used = Readonly<{ gigabytes: number; availableBytes?: number }>;
