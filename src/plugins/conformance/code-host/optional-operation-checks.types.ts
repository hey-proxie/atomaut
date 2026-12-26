/** Types of the conformance checks of the optional operations a code host may leave out. */

/** An operation of a code host, called with no argument, that answers a promise. */
export type PromiseCall = () => Promise<unknown>;

/** A repository and a path in it, as the checks of contract 4.5 name them. */
export type RepositoryPathAddress = Readonly<{ repository: string; path: string }>;
