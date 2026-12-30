import type { Said } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import type { Depth } from "../../review/review-depth.types.ts";
import type { ReviewTrust } from "../../review/review-trust.ts";
import type { MemoryFolderPlace } from "../memory-folder/place.types.ts";
import type { LinkResult } from "./index.types.ts";
import type { CheckoutDependencies, ReviewRefusal } from "./review-checkout.types.ts";
import type { CodexConfigRead, InvocationProfile, ReviewerEntry, StartOrder } from "./reviewer-invocation.types.ts";
import type { AsyncHerdrRun } from "./reviewer-workspaces.types.ts";
import type { ReviewerSearchHook,SearchHookFor } from "./search-hook.types.ts";

/** A `git` that answers a promise: the synchronous `git`'s arguments (`cwd` and `timeout` of its options are the ones read), and it rejects as the synchronous one throws. */
export type GitAsync = (command: string, arguments_: string[], options?: { cwd?: string; timeout?: number; }) => Promise<string>;

/** The checkout's dependencies as the async forms take them: a `git` that answers a promise, and a dependency step that may. The rest are the synchronous forms'. */
export type CheckoutDependenciesAsync = Omit<CheckoutDependencies, "git" | "link"> & { git?: GitAsync; link?: (arguments_: { path: string; repoRoot: string; }) => LinkResult | Promise<LinkResult>; };

/** Checks that a review on Claude Code can start in a tree: answers why it cannot, or null. */
export type ClaudeReadyCheck = (tree: string) => Promise<string | null>;

/** The options a reviewer's spawn takes: its herdr runner, environment, folder, registry and readers. */
export type SpawnReviewerOptions = {
  run?: AsyncHerdrRun; env?: Record<string, string>; cwd: string; tmpBase?: string; memoryFolders?: MemoryFolderPlace | undefined;
  registry?: Record<string, ReviewerEntry>; codexConfig?: CodexConfigRead; token?: TreeTokenMinter; claudeReady?: ClaudeReadyCheck; searchHook?: SearchHookFor; scopePane?: ScopePane | undefined;
};

/** Puts the pane of the reviewer `label` in its scope (HEY-553). */
export type ScopePane = (label: string, pane: string) => Promise<void>;

/** The order a reviewer's pane is started for: its session, cause, depth, model and trust. */
export type SpawnOrder = { session: string; cause?: string; causeKey?: string; reviewDepth?: Depth; model?: string; trust?: ReviewTrust; engine?: "claude"; hidden?: string; searchHook?: ReviewerSearchHook; };

/** A started reviewer: its label, its workspace and the profile it was started with, or the refusal. */
export type SpawnAnswer = ReviewRefusal | { label: string; workspace: string; profile: InvocationProfile; };

/** What opening a reviewer's pane needs: the order, the session, the herdr runner and the folder, and the readers the start takes. */
export type PaneSpawn = { order: SpawnOrder; session: string; run: AsyncHerdrRun; env?: Record<string, string>; cwd: string; tmpBase?: string; memoryFolders?: MemoryFolderPlace | undefined; codexConfig?: CodexConfigRead; token?: TreeTokenMinter; searchHook?: SearchHookFor; scopePane?: ScopePane | undefined; };

/** What starting a reviewer's agent in its opened pane needs. */
export type PaneAgent = { order: StartOrder; session: string; run: AsyncHerdrRun; codexConfig?: CodexConfigRead; pane: string; workspace: string; };

/** What running a reviewer's start invocation needs. */
export type InvocationRun = { run: AsyncHerdrRun; args: string[]; session: string; codexConfig?: CodexConfigRead; workspace: string; };

/** Mints a reviewer's token in a tree: the reason it cannot be made, or null when it is in the tree. */
export type TreeTokenMinter = (tree: string) => Promise<string | null>;

/** A function that runs a form and returns its answer, or throws. */
export type FormRun<T> = () => T | Promise<T>;

/** What a form answered, or the error it threw, so the two forms can be compared. */
export type Outcome<T> = { answer: T } | { threw: string };

/** The settings of a git world the tests build: which paths exist, the heads, and the calls that fail. */
export type GitWorldOptions = { present?: boolean; at?: string; keeps?: boolean; status?: string; fail?: string };

/** The answer a recording fake gives a call, given the calls it has seen so far. */
export type RecordedAnswer = (arguments_: string[], calls: string[][]) => string;

/** A line written to a removal's ledger, as the tests read it. */
export type RecordedLine = { event: string };

/** The extra settings of a spawn case: the app token it gets, and the order it changes. */
export type SpawnCaseOptions = { token: string | null; order?: Record<string, unknown> };

/** What a mint answered in process does with the environment it was given, and how it says it ended. */
export type MintRun = (environment: NodeJS.ProcessEnv) => Said;

/** The settings of a mint case: what the mint does and whether the token cache is a file. */
export type MintSettings = { mint: MintRun; cacheIsFile: boolean };

/** What a mint answered and the token it left, compared across the two forms. */
export type MintResult = { answer: string | null; token: string | null };

/** The action an install case runs in the tree it is given. */
export type InstallHook = (cwd: string) => void;

/** The tree and clone a keyed install case is built from, and the install it runs. */
export type KeyedInstallCase = { declared: string[]; held: string[]; manifest: string | undefined; installs: InstallHook };

/** What a keyed link answered and the install calls it made, compared across the two forms. */
export type LinkingResult = { answer: unknown; installs: string[][] };

/** A cleanup the tests run after each one. */
export type Cleanup = () => void;
