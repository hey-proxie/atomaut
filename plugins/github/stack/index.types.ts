import type { pullOf } from "../pulls/pull-feedback/pull-address.ts";

/** The pull request's address, as `pullOf` reads it. */
export type PullAddress = NonNullable<ReturnType<typeof pullOf>>;
