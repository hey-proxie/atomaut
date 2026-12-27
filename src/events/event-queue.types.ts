

/** Where a queue event points: a pull request or an issue by its number, or a commit or merge group by its sha. */
export type Scope =
  | { repo: string; kind: "pr" | "issue"; number: number; }
  | { repo: string; kind: "sha" | "merge-group"; sha: string; };

