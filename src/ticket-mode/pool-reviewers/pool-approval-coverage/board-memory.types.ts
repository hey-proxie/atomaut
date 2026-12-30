// @ts-check

/** What the board asked of the host for one head: the workflow runs whose rerun it took, and how many times the host refused one. */
export type Rerun = Readonly<{ taken: readonly string[]; refused: number }>;

/** What the board remembers for the life of its process: the refusal reasons of the job logs it read, and when a log last could not be read (by the job's address), and the reruns it made (by `url@head`). */
export type Memory = Readonly<{ reasons: Map<string, readonly string[]>; unreadAt: Map<string, number>; reruns: Map<string, Rerun> }>;
