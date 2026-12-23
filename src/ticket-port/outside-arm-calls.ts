import { delegates } from "../plugins/rows.ts";

/** The code host's operations, delegated here so that a caller's import does not change. */
export const { outsideArmListArgs, readyPullRequest } = delegates("outsideArmListArgs", "readyPullRequest");
