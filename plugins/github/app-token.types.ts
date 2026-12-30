/** What the minter's tests are written with; the minter's own types are beside their modules in `app-token/`. */

/** A request a test's fake GitHub recorded: its URL, its method and the authorization it carried. */
export type RecordedCall = { url: string, method: string, authorization: string };

/** What a test's fake GitHub answers: the installations it lists, the status and token of a mint, how long the token lives, and whether the call fails. */
export type FakeGithubOptions = { installations?: number[], tokenStatus?: number, token?: string, lifetime?: number, reject?: boolean };

/** What a test's fake GitHub answers to an installation read: the installations it lists, the grant, and the status of the read. */
export type InstallationFakeOptions = { installations?: number[], permissions?: Record<string, string>, status?: number };

/** The root directory a test's host lives in: the directory of its workers' and leads' accounts. */
export type GhHostRoot = { root: string };
