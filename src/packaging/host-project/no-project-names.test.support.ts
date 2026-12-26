/** The two scans of `no-project-names`: the lines of a text that name the project, and the lines that name its repository in code. */

export const NAME = /a11y-witness/;
const REPO_NAME = /a11ign\/a11ign/;

/** The lines of `text` that name the project, as `line: text`. */
export const namingLines = (text: string): string[] => text.split("\n")
  .flatMap((line, index) => (NAME.test(line) ? `${index + 1}: ${line.trim()}` : []));

/**
 * A comment line: its first text opens `//`, a block (`/*`), a block's ` *` continuation, or a shell `#`.
 * @param line one line of source text
 */
const isComment = (line: string): boolean => /^\s*(\/\/|\/\*|\*|#)/.test(line);

/** The lines of `text` that name `a11ign/a11ign` outside a comment, as `line: text` (#1607: the repository is read from the declaration). */
export const codeRepositoryLines = (text: string): string[] => text.split("\n")
  .flatMap((line, index) => (REPO_NAME.test(line) && !isComment(line) ? `${index + 1}: ${line.trim()}` : []));
