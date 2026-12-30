/** The gate's `gh`, which the claim, the wait reads and the priority reads run by default. */
import { GH_READ_TIMEOUT_MS, ghWithin } from "./gh-spawn.ts";

/** One `gh` call, cut at {@link GH_READ_TIMEOUT_MS}. */
export const defaultGhRun = ghWithin(GH_READ_TIMEOUT_MS);
