import type { twoRepos } from "./row-claim-writes.test.support.ts";

/** A claim to make over the two repositories, with the comment write refused. */
export type FailingPostClaim = { fake: ReturnType<typeof twoRepos>; issueNumber: number; mySession: string; deps: object };
