/** A GET of one REST path, as `gh api <path>` parses it. */
export type Github = { api: (path: string) => Promise<unknown> };

/** The GitHub reads, and the repository they are asked of. */
export type Repository = { github: Github; repo: string };

/** Anything that carries GitHub labels. */
export type LabelledItem = { labels?: unknown };
