import type { Title } from "./read-titles.types.ts";

/** A file that holds fewer titles that are not plain strings than it did. */
export type Fall = Readonly<{ path: string; before: number; after: number }>;

/** What the check found, and whether it passes. */
export type Verdict = Readonly<{ ok: boolean; lines: readonly string[] }>;

/** What is judged: the titles of the files that differ before and after, the text of those after by path, and the pull request's body. */
export type VerdictChange = { base: readonly Title[]; head: readonly Title[]; written: ReadonlyMap<string, string>; body: string };

/** How many of the titles a change misses are gone, and how many their own file still holds. */
export type Missing = Readonly<{ gone: number; written: number }>;

/** What two titles share to be matched: a function of one title that gives its key. */
export type TitleKey = (title: Title) => string;

/** Where the reading of a body stands after a line: the open code fence, whether an HTML comment is open, and the declarations seen. */
export type Scan = Readonly<{ fence: string; inComment: boolean; found: readonly string[] }>;

/** A line's shown text, and whether an HTML comment is open where the line ends. */
export type Shown = Readonly<{ text: string; inComment: boolean }>;
