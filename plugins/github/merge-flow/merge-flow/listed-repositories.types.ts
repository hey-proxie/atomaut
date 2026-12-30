import type { MergeFlow } from "../../../../src/plugins/contracts/code-host/merge-queue.types.ts";

/** A repository's merge flow as doctor's `merge flow` row reads it (A11-274): the contract's {@link MergeFlow}, and whether an active ruleset puts its default branch behind a merge queue (`mergeQueue`) and requires the `gate` check (`gateRequired`). */
export type RepositoryFlow = MergeFlow & Readonly<{ mergeQueue: boolean; gateRequired: boolean }>;

/** One repository an organisation lists: its `owner/name`, whether it is archived, and its flow, or null where the answer does not say it. */
export type ListedRepository = Readonly<{ repository: string; archived: boolean; flow: RepositoryFlow | null }>;

/** A repository's flow with whether it is archived, as a read by name gives it. */
export type ArchivedFlow = { archived: boolean; flow: RepositoryFlow };

/** One rule of a ruleset, as the rulesets selection answers it. */
export type RuleNode = { type?: unknown; parameters?: { requiredStatusChecks?: { context?: unknown }[] } };

/** One ruleset of a repository: how it is enforced, and its rules. */
export type RulesetNode = { enforcement?: unknown; rules?: { nodes?: RuleNode[] } };
