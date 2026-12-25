import type { CodeHost } from "../../plugins/contracts/code-host.ts";

/** A fake code host whose `readPullMerge` a test may remove, to act as a host without it. */
export type HostWithOptionalRead = { readPullMerge?: CodeHost["readPullMerge"] };
