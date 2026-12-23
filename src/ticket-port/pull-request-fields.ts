import { delegate } from "../plugins/rows.ts";

/** One pull request's named fields. The operation itself lives in the GitHub plugin behind the code host's `rows`; this delegate keeps every caller's import unchanged. */
export const pullRequestFieldsOf = delegate("pullRequestFieldsOf");
