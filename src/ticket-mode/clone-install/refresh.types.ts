import type { PublishedAt } from "../../release-age/release-age.types.ts";
import type { Git } from "../worktree-ready/index.types.ts";

/** What a refresh did, as one line for the log: `refreshed`, `held`, `skipped` or `failed`, and `current` (nothing to do, not logged). */
export type Refresh = Readonly<{ kind: "current" } | { kind: "refreshed" | "held" | "skipped" | "failed"; line: string }>;

/** The seams of a refresh: git in a checkout, a command run in one (its exit status and output), the registry, the clock, the `beforeTick` a project declares for a checkout, and the install command. */
export type RefreshDependencies = Readonly<{
  git: Git;
  run: (cwd: string, argv: readonly string[]) => Promise<{ status: number | null; output: string }>;
  published: PublishedAt;
  now: () => number;
  beforeTickOf: (clone: string) => Promise<string | null> | string | null;
  installArgv: () => readonly string[];
}>;
/** What a refresh works on: the repository's name for the log, its clone, and the seams. */
export type RefreshContext = Readonly<{ repo: string; clone: string; deps: RefreshDependencies }>;

/** The lockfile at origin to install: its ref (`origin/main`) and its blob id. */
export type Target = Readonly<{ ref: string; blob: string }>;

/** What a test arranges: what origin holds, what the clone holds, and what the seams answer. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- a test passes `blob: null` for a lockfile git cannot resolve, and leaves it out for the default blob.
export type World = { workspace?: string; target?: string; ahead?: boolean; blob?: string | null; dirty?: string; beforeTick?: string; published?: Record<string, string>; registryDown?: boolean; installStatus?: number; stamp?: string };

/** A test's use of a clone: its folder, the refresh seams, and the calls the seams took. */
export type InCloneUse = (clone: string, dependencies: RefreshDependencies, calls: string[]) => Promise<void>;

/** A clone a test works in, with the seams it refreshes it through and the calls they took. */
export type CloneUnderTest = { clone: string; deps: RefreshDependencies; calls: string[] };

/** The stamp of a clone install, as far as the refresh reads it: the lockfile blob it installed. */
export type StampLockfile = { lockfile: string };

/** The fields of a stamp file that may not be a stamp at all, before it is checked. */
export type StampFields = { lockfile?: unknown };
