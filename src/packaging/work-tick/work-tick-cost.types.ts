/** The number of spawns of one kind a cost line counts. */
export type SpawnCount = { n: number };

/** The result of a tick run under the systemd stand-in: what it returned, and what it said on stderr. */
export type SystemdRun<T> = { result: T; said: string };

/** Makes a value the test records, once per call. */
export type Recorder<T> = () => T;
