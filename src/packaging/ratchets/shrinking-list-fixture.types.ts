import type { PinGit } from "../../lib/git/pin-git.types.ts";

/** What reading a base asks of git. A question git cannot answer throws, but for naming the base, which `resolveBase` answers as unreadable. */
export type BaseReads = Readonly<{ pin: PinGit; textAt: (repository: string, ref: string, file: string) => string | null }>;

/** The text of a file at a base, with the commit it was read at; or why the base cannot be read. */
export type TextAtBase = { text: string | null; ref: string } | { unreadable: string };

/** A text to lint, with the path it is linted as. */
export type LintCase = { filePath: string; text: string };

/** The list a sandbox branch starts from: its path from the root and its text. */
export type CommittedList = { file: string; text: string };

/** Rewrites the committed list on a branch with the given text. */
export type ListWriter = (text: string) => void;
