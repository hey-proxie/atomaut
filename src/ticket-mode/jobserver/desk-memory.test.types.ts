/** A look a test takes: what the command's scope uses, how long after the last one, and what the host has free. */
export type Look = Readonly<{ bytes: number; minutes?: number; availableBytes?: number }>;
