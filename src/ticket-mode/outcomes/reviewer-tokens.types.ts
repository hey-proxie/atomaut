import type { CutLine, Turn } from "./index.types.ts";

/** Where the reviewer's Codex rollouts are read from, and the seat, the window of turns and the clock they are read with. */
export type ReviewerSessions = Readonly<{ dir: string; label: string; after: number; now: number }>;

/** What reading the folders of a seat's rollouts is given: the sessions, and the turns and skipped lines read so far. */
export type FoldersReadInput = ReviewerSessions & { turns: Turn[]; skipped: CutLine[] };

/** What reading one date folder of a seat's rollouts is given: the folder, and the turns and skipped lines read so far. */
export type FolderReadInput = ReviewerSessions & { folder: string; turns: Turn[]; skipped: CutLine[] };

/** What reading one rollout's turns into the list is given. */
export type RolloutTurnsInput = Readonly<{ file: string; label: string; after: number; now: number; turns: Turn[]; skipped: CutLine[] }>;

/** One rollout's turns and the lines it skipped. */
export type RolloutRead = Readonly<{ turns: readonly Turn[]; skipped: readonly CutLine[] }>;

/** What reading one rollout's turns is given: the rollout, the seat and the window of turns. */
export type FileTurnsInput = Readonly<{ file: string; label: string; after: number; now: number; }>;

/** The part of a rollup's first record that names the folder it ran in. */
export type RolloutMeta = { type?: string; payload?: { cwd?: unknown } };
