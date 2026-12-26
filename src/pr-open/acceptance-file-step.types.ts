import type { ErrorLine, CommandRead } from "./index.types.ts";

/** The seams of the acceptance file step: the git reader, the file writer (off when absent) and the refusal printer. */
export type AcceptanceFileSeams = { git?: CommandRead; write?: (path: string, text: string) => void; err: ErrorLine };

/** Where a pull request's acceptance file belongs: the branch's own file, the diff base, and the path the file is written to. */
export type AcceptanceTarget = { own: string; base: string; path: string };

/** What the refusal names: the target of the acceptance file, and whether the body already carries the acceptance. */
export type AcceptanceRefusalInput = AcceptanceTarget & { carries: boolean };
