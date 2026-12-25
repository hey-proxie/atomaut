/**
 * What the reader resolves a pull request's acceptance from: a file it adds, the body of an exempt author, a refusal, or a duplicate of files.
 * The body is read only for an exempt author, who is carried so the printed line can name it, and a refused source is never read from the body.
 * A refusal has no text, and `author` is as given, or none.
 */
export type AcceptanceSource =
  | { kind: "file", path: string, text: string }
  | { kind: "body", text: string, why: "no-file" | "diff-unreadable", author: string }
  | { kind: "refused", why: "no-file" | "diff-unreadable", author: string | undefined }
  | { kind: "duplicate", paths: string[] };

/** What the reader is given: the pull request's body, the paths it adds, the reader of one path, and its author when one is given. */
export type AcceptanceSourceInput = { body: string; added: readonly string[] | undefined; read: (path: string) => string; author?: string; };

/** The options of a CI report run in a test: the paths the pull request adds, its author, the reader of a file, and the command runner. */
export type CiReportOptions = { added?: string[]; author?: string; readFile?: (path: string) => string; run: (command: string) => number; };

/** The fake repository of a `main` test: the paths the pull request adds, the files written, the mode, what is on the base, and whether the base is unreadable. */
export type MainWithOptions = { added: string[]; written: [string, string][]; mode?: "create" | "edit"; onBase?: string[]; baseUnreadable?: boolean };

/** A git reader of a test: the arguments of one git call in, its output out. */
export type GitSeam = (commandArguments: string[]) => string;
