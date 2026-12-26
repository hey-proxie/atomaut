/** The fields of a verdict a reviewer wrote as JSON. */
export type JsonVerdict = Readonly<{ head: string; verdict: string; body: string }>;

/** The Markdown file written beside a JSON verdict: the JSON's path, the file and its text. */
export type MarkdownBeside = Readonly<{ path: string; target: string; body: string }>;
