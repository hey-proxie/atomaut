import type { RunnerRequest } from "../plugins/contracts/code-host-rows-facts.types.ts";

/** A call the wrapper was asked, as the code host runner saw it: the request, and its arguments. */
export type Ask = { request: RunnerRequest | undefined; args: readonly string[] };

/** A check that runs with the wrapper's environment set. */
export type HostCheck = () => void;
