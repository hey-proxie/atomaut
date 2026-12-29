import type { NamingPull } from "../../../src/plugins/contracts/code-host/pull-reads.types.ts";
/** The address, repository, state and title of a search result, as the search gives them. */
export type SearchedPull = { url: unknown; repo: unknown; state: unknown; title: unknown };

/** A {@link SearchedPull} with every field readable. */
export type ReadablePull = { url: string; repo: string; state: NamingPull["state"]; title: string };

/** One pull request of the search's answer, before it is checked. */
export type SearchedPullAnswer = Partial<Record<"url" | "state" | "body" | "title", unknown>> & { repository?: { nameWithOwner?: unknown } };
