import type { PullNode, RepositoryFlow } from "../pull-snapshot.types.ts";

/** What `flowGateOf` is asked besides the repository's reader and name: the pull request and the repository's flow. */
export type FlowGateAsk = { node: PullNode; flow: RepositoryFlow };
