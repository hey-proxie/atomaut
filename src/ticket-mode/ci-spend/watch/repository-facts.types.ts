// @ts-check
import type { PoolContext } from "../../pool/pool-context.ts";

/** The repositories a ticket's run works in, and the clone they are read from. */
export type RepositoryNames = Readonly<{ repositories: NonNullable<PoolContext["codeHost"]["repositories"]>; clone: string }>;
