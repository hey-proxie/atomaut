/** The unit that a test starts with: whether it is enabled and active, its port, and whether its program is ours. */
export type Unit = Readonly<{ enabled?: string; active?: string; port?: number; isOurs?: boolean }>;
