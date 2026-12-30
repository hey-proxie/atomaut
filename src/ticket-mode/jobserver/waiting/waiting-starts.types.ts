/** A round on an open pull request that waits for CPU: its ticket's key and the cores it needs. */
export type WaitingStart = Readonly<{ key: string; jobs: number }>;
