/** A ticket's After-merge check as the Run detail draws a row (A11-302): its line, who runs it, where it stands, and what is known of it. */
export type CheckRow = Readonly<{ id: string; line: string; runner: string; state: string; tone: "passed" | "failed" | "open" | "superseded"; detail: string }>;

/** The words and tone a check's state is drawn with. */
export type CheckStateWords = Readonly<{ state: string; tone: CheckRow["tone"] }>;
