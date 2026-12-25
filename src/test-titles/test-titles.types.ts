import type { Title } from "./read-titles.types.ts";

/** A file that holds fewer titles that are not plain strings than it did. */
export type Fall = Readonly<{ path: string; before: number; after: number }>;

/** What the check found, and whether it passes. */
export type Verdict = Readonly<{ ok: boolean; lines: readonly string[] }>;

/** What is judged: the titles of the files that differ before and after, and the pull request's body. */
export type VerdictChange = { base: readonly Title[]; head: readonly Title[]; body: string };

/** What two titles share to be matched: a function of one title that gives its key. */
export type TitleKey = (title: Title) => string;

/** Where the reading of a body stands after a line: the open code fence, whether an HTML comment is open, and the declarations seen. */
export type Scan = Readonly<{ fence: string; inComment: boolean; found: readonly string[] }>;

/** A line's shown text, and whether an HTML comment is open where the line ends. */
export type Shown = Readonly<{ text: string; inComment: boolean }>;
