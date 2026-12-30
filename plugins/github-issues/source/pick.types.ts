import type { IssueJson } from "../index.types.ts";

/** The issues one search of the repository found. */
export type IssueSearchPage = { items: IssueJson[] };
