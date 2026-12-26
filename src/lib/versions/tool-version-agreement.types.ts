import type { rows } from "../../plugins/rows.ts";
import type { GitCall } from "./tool-version.types.ts";

/** A function from a path to a string: a file's text, or a path's real location. */
export type PathMapper = (path: string) => string;

/** The memo of what finished CI runs' logs said, by run id. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the memo file holds null for a run whose log named no version (tool-version-agreement.ts:240 writes it) and has no key for a run not read yet (memoFile's get, which indexes the parsed file); ciVersion at :236 tells the two apart
export type RunMemo = { get: (runId: number) => string | null | undefined; set: (runId: number, version: string | null) => void };

/** An error that may carry a message. */
export type MessageCarrier = { message?: unknown };

/** An error that may carry a code, such as `ENOENT`. */
export type CodedError = { code?: unknown };

/** A project the host declares: its id and the checkout it lives in. */
export type HostProject = { id: string; checkout: string; };

/** The host's declaration that the readings are taken for: its tool, its home, its primary project and its projects. */
export type HostDeclaration = { tool: string; home?: string; primary?: string; projects: HostProject[]; };

/** The host's tool checkout, the only part of its declaration the tool readings need. */
export type ToolHost = { tool: string; };

/** The seams of `readFacts`: the clock, the release cycle, the installed tool's link, and the memo of CI logs. */
export type FactsOptions = { now?: number; cycle?: () => number; installed?: string | false; memo?: RunMemo; };

/** The seams of the tool checkout reader: the git that reads its history. */
export type ToolCheckoutReaders = { git?: GitCall; };

/** The seams of the installed tool reader: the path resolver. */
export type InstalledToolReaders = { real?: PathMapper; };

/** The seams of the worktree reader: whether the project declares the dependency, and the file reader. */
export type WorktreeReaders = { declared?: boolean; read?: PathMapper; };

/** The tool's remote tags: the tag names, and when the newest was cut (`null` when neither can say). */
export type RemoteTags = { tags: string[] | null; newestCutAt: number | null; };

/** The seams of the remote tag reader: the git that reads the tool's history, and the tool's repository. */
export type RemoteTagReaders = { git?: GitCall; repo?: string; };

/** The sources a tag's cut time is read from: the tool's git history and its repository. */
export type TagCutSources = { git: GitCall; repo: string; };

/** The checkout whose last CI run is read: its path, the tool's checkout, and its repository. */
export type CiRunTarget = { checkout: string; tool: string; repo: string; };

/** The seams of the last CI run reader: git in the checkout, git in the tool, and the memo of logs. */
export type CiReaders = { git?: GitCall; toolGit?: GitCall; memo?: RunMemo; };

/** The seams of a CI run's version reader: both gits, and the memo of logs. */
export type CiVersionReaders = { git: GitCall; toolGit: GitCall; memo?: RunMemo; };

/** The gating CI run of a repository, as the code host returns it. */
export type GatingRun = NonNullable<ReturnType<ReturnType<typeof rows>["gatingCiRunOf"]>>;

/** A gating run with the repository it belongs to. */
export type GatingRunOf = { run: GatingRun; repo: string };

/** A run's id and the commit it ran, with the repository it belongs to. */
export type RunOfRepository = { run: { id: number; sha: string; }; repo: string; };

/** The version a CI run ran, and whether its resolver took the newest tag at run time. */
export type CiVersion = { version: string | null; resolvesNewest?: boolean; };
