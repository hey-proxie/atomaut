/** What a subject of a cause key is: a row, a pull request, and the repository of the pull request (`null` for the primary). */
export type Subject = { row: number | null; pr: number | null; repo: string | null };

/** The rows or pull requests a cause key names when it names several. */
export type SubjectNumbers = { rows?: number[]; prs?: number[] };
