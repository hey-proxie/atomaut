import type { MergedDescription, MergedFindings } from "../../../src/plugins/contracts/code-host/pull-reads.types.ts";
import type { AsyncGh } from "../index.types.ts";
import type { PullSnapshots } from "./pull-snapshot.types.ts";

/** A pull request's number, title and state as the snapshot holds them, before it is known to have merged. */
export type PullFields = { number: number; title: string; state: string };

/** A merged pull request's number, title, body and state: the fields its findings are taken from. */
export type MergedPull = { number: number; title: string; body: string | null; state: string };

/** A section a diff is still reading: the write-up file it is in, its heading and the lines added under it so far. */
export type OpenSection = { file: string; heading: string; lines: string[] };

/** The number of a pull request and the `owner/name` of its repository. */
export type Address = Readonly<{ repository: string; number: number }>;

/** What the reads of one merged pull request are made over: its snapshots, the runner, and the pull requests whose diff GitHub has refused as too large. */
export type MergedReads = Readonly<{ snapshots: PullSnapshots; gh: AsyncGh; tooLarge: Set<string> }>;

/** What the pull request's added write-ups hold, and the ones GitHub left out. */
export type Sections = Pick<MergedFindings, "sections" | "unread">;

/** One file of GitHub's list of a pull request's files. GitHub leaves `patch` out of one too large to show, and then counts its changes as 0, the same as an empty file's. */
export type PullFile = Readonly<{ filename: string; status: string; patch?: string }>;

/** The files of GitHub's list of a pull request that were read, and whether that is every file the list holds. */
export type PullFileListing = { files: PullFile[]; complete: boolean };

/** A merged pull request's address with the description its findings are taken from. */
export type MergedPullRead = { address: Address; description: MergedDescription };

/** One error GitHub names in a refusal, by its code. */
export type RefusalError = { code?: string };

/** The JSON body of a refusal from GitHub, which names its errors. */
export type RefusalBody = { errors?: RefusalError[] };
