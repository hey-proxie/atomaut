/** One `gh` invocation without `gh` itself: its arguments in, its stdout out. `board-snapshot.ts` supplies a request that runs `gh` with these arguments. A failure throws with the failed process's stdout on `.stdout`, as `execFileSync` does, so GraphQL's own error is still read (#555). */
export type GhRequest = (arguments_: string[]) => string;

/** `state` is read so the health check can ask whether a CLOSED row still advertises live work. */
export type BoardItem = { itemId: string, number: number | null, title: string | null, status: string | null, state: string | null };

/** The request the touched items are read through. */
export type TouchedItemsDependencies = { request: GhRequest; };

/** The items the mutation touches, and the touched issues that are not on the Project. */
export type TouchedItemsReading = { items: BoardItem[]; notOnBoard: number[]; };

/** The item of one touched issue on the Project, as GraphQL names it: its id. */
export type ProjectItemNode = { id?: unknown };

/** A page of the Project's items for one issue: its nodes, and how many items the Project holds for it. */
export type ProjectItemsPage = { nodes: unknown[]; totalCount: number };
