/** A push a run made to a repository: the repository and the head it pushed. */
export type PushedHead = Readonly<{ repo: string; head: string }>;
