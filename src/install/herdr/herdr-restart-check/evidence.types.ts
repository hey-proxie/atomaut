/** What the summary says of a check: its text, and the parts of the resume that are missing. */
export type Judgement = { summary: string; missing: string[] };

/** What the summary says of one stand-in run: its line, and the parts of the resume it lacks. */
export type JudgedRun = { line: string; missing: string[] };
