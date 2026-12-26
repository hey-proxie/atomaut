import type { PullRecordCheck } from "../../../src/plugins/contracts/code-host-pull-record.types.ts";
import type { CodeHostPolicy } from "../../../src/plugins/manifest.types.ts";
import type { PullAddressParts } from "../index.types.ts";
import type { PullSnapshots } from "./pull-snapshot.types.ts";

/** The author of a pull request, review or comment as the node gives it: a login when the account has one, and null for a deleted account. */
export type RecordLogin = { login?: unknown } | null;

/** A GraphQL connection as the node gives it: its `nodes`, each unchecked. */
export type NodesLike = { nodes?: unknown } | null;

/** What one read of a pull request is given: its address, the parts of it, the snapshots to read it from and the policy that decides its checks. */
export type PullReadRequest = { url: string; pull: PullAddressParts; snapshots: PullSnapshots; policy: CodeHostPolicy };

/** A merge queue entry as the node gives it: its position in the queue, unchecked, and null for a pull request that is not queued. */
export type QueueEntryLike = { position?: unknown } | null;

/** A check of a head's rollup as the record reads it: the record's check, with when it was completed and started. */
export type CheckWithTimes = PullRecordCheck & { completedAt: string | null; startedAt: string | null };

/** The labels of a pull request as the node gives them: whether the list is cut short after its first page. */
export type LabelsLike = { pageInfo?: { hasNextPage?: unknown } } | null;

/** The labels a pull request carries, by name. */
export type LabelList = { labels?: string[] };

/** The commits of a pull request node: the first one is its head. */
export type CommitsConnection = { nodes?: { commit?: Record<string, any> }[] };
