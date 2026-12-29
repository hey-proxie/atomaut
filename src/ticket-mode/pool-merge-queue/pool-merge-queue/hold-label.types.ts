// @ts-check
import type { PoolContext } from "../../pool/pool-context.types.ts";

/** What the code host answers a hold or a release of a pull request: whether the label is now as asked. */
export type HoldCall = (holdFromQueue: NonNullable<PoolContext["codeHost"]["holdFromQueue"]>) => Promise<boolean>;
