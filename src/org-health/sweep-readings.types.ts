import type { ReadText, RunCommand } from "./index.types.ts";
import type { SweepRead, TeamRepository } from "./board-truth-and-access-readings.types.ts";

/** agent-org#1418: `sweepMinutes` is `GRAPHQL_SWEEP_MINUTES`, the longest a repository may go unread on a webhook tick. */
export type SweepFact = { sweepMinutes: number, repos: SweepRead[] };

/** The input of the sweep-overdue reading: the time, and the sweep's allowed gap with each repository's last whole read. */
export type SweepOverdueInput = { now: number; sweeps: SweepFact; };

/** A repository that has gone unread longer than the sweep promises: its name, and the sentence that says how long. */
export type LateSweepRepository = { name: string; text: string; };

/** The team exceptions as the declaration gives them, for one team. */
export type TeamExceptionInput = { team: string; exceptions?: any; };

/** Where the team declaration and the project file are read from: the checkout, the settings root, and how a file's text is read; each is defaulted. */
export type TeamAccessSource = { root?: string; settings?: string; read?: ReadText; };

/** One team as the declaration gives it: its slug, its layer, and what it keeps below the layer on each repository. */
export type TeamLayer = { team: string; layer: string; exceptions: Record<string, string>; };

/** A team declaration that was read: the one org, the repositories it declares, and each team's layer. */
export type TeamDeclaration = { org: string; declared: string[]; teams: TeamLayer[]; };

/** What reading the team declaration gave: no declaration at all, the reason it could not be read, or the declaration. */
export type TeamDeclarationRead = { declaration: undefined; } | { unreadable: string; } | TeamDeclaration;

/** The inputs of reading the named team declaration: the project file, the checkout it is read from, and how a file's text is read. */
export type NamedTeamDeclarationInput = { project: string; root: string; read: ReadText; };

/** The repositories one team reaches, and the reason the read gave when it could not say. */
export type TeamReach = { reached: TeamRepository[] | null; why: string; };

/** Reads a file's modified time, in epoch ms, by its path. */
export type MtimeOf = (path: string) => number;

/** How far the primary checkout is behind `origin/main`, and its dirty tracked files. */
export type PrimaryStandingDrift = { behind: number; dirty: string[]; };

/** The inputs of the primary's standing time: the checkout, and the reads of git and of file times. */
export type PrimaryStandingInput = { root: string; run?: RunCommand; mtimeOf?: MtimeOf; };

/** The inputs of the diverged times: the git reader, and the file-time reader. */
export type DivergedTimesInput = { run: RunCommand; mtimeOf: MtimeOf; };

/** One repository's last merge: when it landed (`null` for a repository with no merged PR in its window). */
export type LastMerge = { at: number | null; };

/** The newest merge across the repositories: when it landed, and which repository it was in. */
export type LatestMerge = { at: number; repo: string; };
