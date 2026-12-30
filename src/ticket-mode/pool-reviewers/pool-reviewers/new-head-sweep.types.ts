// @ts-check
import type { TakeLook } from "../../outside-calls/claim-retry.types.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";

/** A repository's open pull requests to review in one sweep. */
export type RepositoryReview = { ctx: PoolContext; repository: string; listed: Set<string>; take: TakeLook };

/** The open pull request addresses of a repository to review in one sweep. */
export type OpenUrlsReview = { ctx: PoolContext; listed: Set<string>; urls: readonly string[]; take: TakeLook };
