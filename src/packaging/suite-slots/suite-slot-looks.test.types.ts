/** A host whose two slots are held: the folder, the environment of a run that waits there, how often `flock` was called, and how to free a slot. */
export type FullHost = Readonly<{ directory: string; env: NodeJS.ProcessEnv; calls: () => number; free: () => void }>;
