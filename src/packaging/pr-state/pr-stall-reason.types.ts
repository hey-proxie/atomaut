/** One cell of the cross product: the seven dimensions a pull request is built from, and the pull request itself. */
export type Cell = { pr: Record<string, unknown>; isDraft: boolean; mergeState: string | undefined;
  checks: "none" | "pending" | "green" | "red"; review: string | undefined; held: boolean; armed: boolean; labelled: boolean };
