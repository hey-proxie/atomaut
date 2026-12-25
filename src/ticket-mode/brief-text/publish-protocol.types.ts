import type { PullRequest } from "../queue/queue-entries-and-outcomes.ts";

/** A publish run: its folder, its pull requests and its run name. */
export type PublishRun = { dir: string; prs: readonly PullRequest[]; run: string };

/** How a publish run ended: the links it posted, or the failure it had. */
export type PublishResult = Readonly<{ links: readonly string[] } | { failure: string }>;

/** The links file a publish run writes, as it is read back. */
export type PublishedLinksFile = { links?: unknown };
