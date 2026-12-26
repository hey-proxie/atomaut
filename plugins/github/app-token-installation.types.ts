/** A request the fake GitHub received: its URL and its method. */
export type GithubCall = { url: string, method: string };

/** What a fake GitHub answers with when it is made to fail: the status of every answer it gives to a question it is asked. */
export type GithubFailure = { status?: number };
