/** A pull request's number, title and state as the snapshot holds them, before it is known to have merged. */
export type PullFields = { number: number; title: string; state: string };

/** A merged pull request's number, title, body and state: the fields its findings are taken from. */
export type MergedPull = { number: number; title: string; body: string | null; state: string };

/** A section a diff is still reading: the write-up file it is in, its heading and the lines added under it so far. */
export type OpenSection = { file: string; heading: string; lines: string[] };
