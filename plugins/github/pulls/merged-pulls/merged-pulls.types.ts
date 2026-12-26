import type { AsyncGh } from "../../index.types.ts";
import type { GraphqlNode } from "../unqueued/index.types.ts";

/** A repository that cannot be read, and what `gh` does for it. */
export type UnreadCase = { name: string; repository: string; answer: () => Promise<string> };

/** A list of a pull request: the `field` of GitHub's that holds it under `name`, the `size` a search asks for, what of each node, and whether the pull request as read `isEnough` with no more of it. */
export type Connection = Readonly<{ name: string; field: string; size: number; filter: string; selection: string; isBackward: boolean; isEnough: (pull: GraphqlNode) => boolean }>;

/** The list being read of the pull request `id`. */
export type PageAsk = Readonly<{ connection: Connection; id: string; gh: AsyncGh }>;
