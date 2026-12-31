/** What the refusal of taking a run off the board names: its ticket, the open pull requests, what was asked and what to do first. */
export type OpenPullRefused = Readonly<{ key: string; urls: readonly string[]; doing: string; instead: string }>;
