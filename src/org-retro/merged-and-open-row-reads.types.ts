import type { homeProjectDeclaration } from "../project/project-config.ts";
import type { NamingPr, OpenRow } from "../failures/merged-row-open-incident.types.ts";
import type { readRowsSince } from "../ticket-port/rows-since.ts";
import type { RetroReads } from "./retro-read-seams.types.ts";

/** One repository's merged pull requests as read: its name, its pull requests (`null` when refused), and whether the read hit its limit. */
export type MergedRepositoryRead = { repo: string; prs: any[] | null; limitHit: boolean; };

/** The repositories whose merges are counted: the project's primary `repo` and every `dora` entry. */
export type MergedPopulationInput = { repo: string; dora: { repo: string; }[]; };

/** The seam that answers parsed JSON for a `gh` call, `null` when refused. */
export type GhRead = (arguments_: string[]) => any;

/** A list read of the code host's rows, which may throw. */
export type ListAsk = () => any[];

/** An open row of one tracker. `claim` is null for a row with no claim record (#4957); otherwise its `claimedAt` is the newest claim record's own time, `null` when it could not be dated. */
export type TrackerRow = OpenRow & { claim: { claimedAt: number | null } | null; };

/** The inputs of `readMergedRowOpen`: the time, the declaration, the seam that reads a `gh` call, and this tick's memory. */
export type ReadMergedRowOpenInput = { now: number; declaration?: ReturnType<typeof homeProjectDeclaration>; read?: (arguments_: string[]) => any[] | null; memory?: RetroReads; };

/** The inputs of `readNamingPrs`: one repository, the time it reads from, the seam, and this tick's memory. */
export type NamingPrsInput = { repo: string; since: number; read: (arguments_: string[]) => any[] | null; memory: RetroReads; };

/** What `readNamingPrs` gives: the merged naming pull requests and the open ones, with their labels. */
export type NamingPrsRead = { merged: NamingPr[]; open: (NamingPr & { labels?: any[]; })[]; };

/** The inputs of `readMergedPrs`: one repository's merged reads from a time, with the selection and the seams. */
export type MergedPrsInput = { repo: string; since: number; read: (arguments_: string[]) => any[] | null; select: string; memory: RetroReads; };

/** One repository's walk of its merged pull requests: `key` names its mark in `memory`, and `walk` reads the rows updated at or after a time. */
export type MergedWalk = { repo: string; since: number; key: string; walk: (from: string) => Record<string, unknown>[]; memory: RetroReads; };

/** The rows above a mark: the rows the mark already held, and the fresh rows read since. */
export type AboveMark = { base: Record<string, unknown>[]; fresh: Record<string, unknown>[]; };

/** What a walk holds as its new mark: the rows kept, the fresh ones, and the mark's previous newest update when there was one. */
export type WalkHold = { rows: Record<string, unknown>[]; fresh: Record<string, unknown>[]; previous?: string; };

/** The inputs of `readMergedUpdatedSince`: one repository, the selection, the run, the time it reads from, and the page limit. */
export type MergedUpdatedSinceInput = { repo: string; select: string; run: Parameters<typeof readRowsSince>[0]["run"]; since: string; maxPages?: number; };

/** The inputs of `readOpenRows`: one repository and the seam that reads a `gh` call. */
export type OpenRowsInput = { repo: string; read: (arguments_: string[]) => any[] | null; };

/** The inputs of `readClaimedWithComments`: one repository and the seam that reads a `gh` call. */
export type ClaimedRowsInput = { repo: string; read: (arguments_: string[]) => any; };

/** The inputs of `readFileAt`: one repository, a path, the commit it is read at, and the seam that reads a file. */
export type FileAtInput = { repo: string; path: string; oid: unknown; readFile: (repository: string, path: string, ref?: string) => string | null; };

/** A row's comment, read for its body. */
export type CommentBody = { body?: string; };

/** A row's comment, read for its body and when it was created. */
export type CommentStamp = { body?: string; createdAt?: string; };

