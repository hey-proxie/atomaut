/** One open pull request as `pr list --json` shaped it. Only `number` is read here; the rest is carried untouched. */
export type PrEntry = { number: number; [field: string]: unknown; };

/** The remembered list of pull requests read whole, or the reason there is none. */
export type PrListRead =
  | { ok: true; readAtMs: number; prs: PrEntry[]; }
  | { ok: false; reason: "missing" | "unreadable" | "too-old"; detail: string; };

/** The inputs of a read of one repository's remembered list: the file, the repository, the instant now and the oldest a whole read may be. */
export type PrListRequest = { path: string; repo: string; nowMs: number; maxAgeMs: number; };

/** What the memory file held for every repository, as it was read. */
export type StoredRepos = Record<string, { readAtMs: number; prs: PrEntry[]; }>;

/** The memory file's repositories, or the reason it could not be read. */
export type FileRead = { repos: StoredRepos; error?: undefined; } | { repos?: undefined; error: { reason: "missing" | "unreadable"; detail: string; }; };

/** Why a memory file could not be read: it is missing, or it is unreadable, and what the reader saw. */
export type UnreadableFile = { reason: "missing" | "unreadable"; detail: string; };

/** One repository's memory as the file holds it, before it is checked. */
export type HeldMemory = { readAtMs?: unknown; prs?: unknown };
