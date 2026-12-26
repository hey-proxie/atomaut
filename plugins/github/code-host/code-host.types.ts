import type { ArmMergeSeams } from "../rows/pulls/arming.types.ts";
import type { ListenSpawn } from "../calls/event-listen.types.ts";
import type { Gh } from "../index.types.ts";
import type { GhAnswer } from "../conformance.types.ts";

/** What `armMerge` may settle with: the arm's seams, and the spawn that starts a listener's `gh`, when a test gives one. */
export type CodeHostSettle = ArmMergeSeams & Readonly<{ listenSpawn?: ListenSpawn; listingDir?: string | undefined }>;

/** The address of a change and the `gh` that arms it. */
export type ArmTarget = { repo: string; number: string; run: Gh };

/** The address of a change: its repository and its number, as the port spells it. */
export type PullAddress = { repo: string; number: string };

/** What a scripted repository answer says of its own flags: whether it is private, and its bot. */
export type RepositoryFlags = { isPrivate?: boolean; bot?: unknown };

/** Answers the stdout of a scripted `gh` call, from the arguments it was run with. */
export type GhAnswerer = (arguments_: readonly string[]) => string;

/** Gives the reply of a scripted `gh` call that is made in a test. */
export type GhReplying = () => GhAnswer;

/** What the merge bot's file answer says of a pull request's head: whether the head holds the bot. */
export type HeadBotAnswer = { headBot: boolean };

/** What the repository holds of the merge flow: whether it is `private`, whether its default branch holds the merge bot (`mergeBot`), and whether the pull request's head does (`headBot`). */
export type RepositoryMergeFlow = { private: boolean; mergeBot: boolean; headBot?: boolean };

/** The merge flow a scripted repository holds, and whether its list of open pull requests runs past the page read. */
export type MergeFlowOptions = { flow?: RepositoryMergeFlow; hasNextPage?: boolean };
