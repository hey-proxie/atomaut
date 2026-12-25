/** What restarts.json holds in this test: the reviewer restart and the runs still owed. */
export type RestartsFileContent = { reviewers?: { restart: string; at: number }; owed?: Record<string, unknown> };

/** A read of a pull request that is stopped at its URL while the call is awaited. */
export type StopPoint = { url: () => string; call: () => Promise<unknown> };

/** Lets a held call go on. */
export type Release = () => void;

/** Called with the URL of a pull request. */
export type OnPullUrl = (url: string) => void;
