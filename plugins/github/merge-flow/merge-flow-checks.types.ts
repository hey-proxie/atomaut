import type { ExecOptions, ExecResult } from "../../../src/plugins/manifest.ts";
import type { AsyncGh } from "../index.types.ts";
import type { RepositoryFlow } from "./merge-flow/listed-repositories.types.ts";

/** One repository the row judges, with its flow, or null where it could not be read. */
export type Reading = Readonly<{ repository: string; flow: RepositoryFlow | null }>;

/** A `gh` runner that notes the times its rate-limited calls say to ask again, and reads the latest of them back. */
export type RateLimitNoting = Readonly<{ run: AsyncGh; until: () => string | null }>;

/** What the row read: each repository, and each owner whose repositories could not be listed. */
export type Readings = Readonly<{ repositories: readonly Reading[]; unlisted: readonly string[] }>;

/** What the row falls short of: the names of every repository, those it could not read, those with no flow, and the owners it could not list. */
export type Shortfall = Readonly<{
  names: readonly string[];
  unread: readonly string[];
  without: readonly Readonly<{ repository: string; flow: RepositoryFlow }>[];
  unlisted: readonly string[];
}>;

/** One repository's answer: its `autoMergeAllowed`, whether its head holds the arm workflow, and whether an active ruleset gives it a merge queue and requires `gate`. */
export type Flow = Readonly<{ autoMerge: boolean; workflow: boolean; queue?: boolean; gate?: boolean; enforcement?: string; isPrivate?: boolean; bot?: boolean; archived?: boolean }>;

/** What each repository (by `owner/name`) answers, or `null` for a repository whose answer says nothing. */
export type Flows = Readonly<Record<string, Flow | null>>;

/** Who answers how, besides `flows`: the owners that are a user's account, the organisations whose listing fails, and the repositories a listing does not hold (moved to another owner). */
export type Answers = Readonly<{ people: ReadonlySet<string>; unlistable: ReadonlySet<string>; moved: ReadonlySet<string> }>;

/** What a test machine answers beyond its flows, all of it optional: its clones, the refusal of every call, and the owners and repositories that answer differently. */
export type MachineOptions = Readonly<{
  clones?: Readonly<Record<string, string>>; refusal?: ExecResult; people?: readonly string[]; unlistable?: readonly string[]; moved?: readonly string[];
}>;

/** A call a test machine was asked: the program, its arguments and its options. */
export type AskedCall = { file: string; args: readonly string[]; options: ExecOptions | undefined };
