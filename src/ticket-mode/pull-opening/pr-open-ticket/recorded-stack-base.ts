// @ts-check
/** The base `stack-base.json` records for a tree built on another branch, added to the run's context (HEY-567). */

import type { TicketSettings } from "../../settings/index.types.ts";
import { readStackBase, stackBaseFile } from "../../stacked-pulls/stack-rebase/stack-base-file.ts";
import type { TicketContext } from "../pr-open-ticket.types.ts";
import type { BranchPullsReader, StackedBaseField } from "../stacked-base-check.types.ts";

/** `context` with the base `stack-base.json` under `host` records for this tree's repository, whose pull requests `pulls` reads (HEY-567). */
export async function withStackedBase(context: TicketContext, host: TicketSettings, pulls?: BranchPullsReader): Promise<TicketContext> {
  return { ...context, ...(await stackedBaseIn(context, host, pulls)) };
}

/** The recorded base, or nothing: `host` and the `key` locate the record, and one of another repository than `treeKey` says nothing of this tree. `pulls` reads its pull requests, the code host's by default. */
async function stackedBaseIn({ key, treeKey }: TicketContext, host: TicketSettings, pulls?: BranchPullsReader): Promise<StackedBaseField> {
  const record = await readStackBase(stackBaseFile(host, key));
  if (record === null || record.repo !== treeKey) return {};
  return { stackBase: { branch: record.branch, sha: record.sha, pulls: pulls ?? await codeHostPulls() } };
}

/** Imported only when a tree has a recorded base: the module reads the project's identity as it loads, which `ticket:paperwork`, a reader of this file, does not need. */
async function codeHostPulls(): Promise<BranchPullsReader> {
  const { defaultBranchPulls } = await import("../../../pr-open/git-and-row-reads.ts");
  return defaultBranchPulls;
}
