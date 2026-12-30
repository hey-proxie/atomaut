/** What the callout of a run says: the board's title, the backend's strings as paragraphs, and the board's help line where it has one. */
export type Callout = Readonly<{ title: string; paragraphs: readonly string[]; help: string | null }>;
