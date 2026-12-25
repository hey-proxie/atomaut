/** What `readRequiredContexts` found: the contexts, or `null` and the report of why neither source gave any. */
export type RequiredContexts = import("../plugins/contracts/code-host-rows.ts").RequiredContexts;

/** `main`'s tip commit and its committer date, as the code host gave them. */
export type BaseTip = { sha: string; date: string; };
