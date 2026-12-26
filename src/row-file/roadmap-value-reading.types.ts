/** One project item of an issue, with its `Roadmap` value (`null` when it has none). */
export type RoadmapItem = { id: string; number: number; owner: string; value: string | null };

/** The board's `Roadmap` single-select field: the ids a write needs, and the options the project holds. */
export type RoadmapField = { projectId: string; fieldId: string; options: { id: string; name: string }[] };

/** An issue named by its repository and its number. */
export type IssueRef = { repo: string; number: number; };
