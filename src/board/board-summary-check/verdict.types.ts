/** A verdict of the summary check: its exit code, and the message it prints. */
export type Verdict = { code: number; message: string; };

/** The summary as `origin/main` has it: its text when present, whether `origin/main` could be asked, and what the read said. */
export type RemoteSummary = { text: string | null; asked: boolean; why: string; };
