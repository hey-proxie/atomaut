import type { PullRecordCheck } from "../../../src/plugins/contracts/code-host-pull-record.types.ts";
import type { CodeHostPolicy } from "../../../src/plugins/manifest/code-host-policy.types.ts";
import type { PullAddressParts } from "../index.types.ts";
import type { PullSnapshots } from "./pull-snapshot.types.ts";

/** What one read of a pull request is given: its address, the parts of it, the snapshots to read it from and the policy that decides its checks. */
export type PullReadRequest = { url: string; pull: PullAddressParts; snapshots: PullSnapshots; policy: CodeHostPolicy };

/** A check of a head's rollup as the record reads it: the record's check, with when it was completed and started. */
export type CheckWithTimes = PullRecordCheck & { completedAt: string | null; startedAt: string | null };

/** The labels a pull request carries, by name. */
export type LabelList = { labels?: string[] };
