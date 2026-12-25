import type { RepairSeams } from "./doctor-repair.types.ts";
import type { ContractRow } from "../../ticket-mode/plugin-settings/plugin-contract.ts";

export type Answer = { status: number | null; stdout: string; stderr: string };

export type MergeFlow = (repository: string) => { autoMerge: boolean; workflow: boolean } | null;

/** The answer to a `gh` call for a repository's stacks, given the repository's `owner/name`. */
export type RepositoryStacks = (repository: string) => Answer;

/** The body of a GraphQL request, as the Linear fake reads its query. */
export type GraphqlBody = { query: string };

/** The fake programs a doctor test gives the machine: each answer, by its name. */
export type ExecOptions = { key?: string | null; mcp?: string | null; gh?: (arguments_: readonly string[]) => Answer; origin?: string | null; codex?: string | null; codexStatus?: number | null };

/** The options of a plugin list a test gives: whether the install record can be read, which is true by default. */
export type PluginsAsOptions = { rows?: ContractRow[]; readable?: boolean };

/** What a row is expected to say: its verdict, and its detail and fix when the test names them. */
export type RowExpectation = Readonly<{ ok: boolean; detail?: string | RegExp; fix?: string | RegExp }>;

/** A plugin's install that failed, as the herdr status file records it. */
export type FailedPluginInstall = { command: string; tag: string; output: string; at: string };

/** The seams a recording test gets: the seams, and the calls they recorded in order. */
export type RecordedSeams = { calls: string[]; seams: RepairSeams };
