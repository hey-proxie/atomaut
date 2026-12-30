// @ts-check
/** The base `stack-base.json` records for a tree built on another branch, added to the run's context (HEY-567). */

import type { TicketSettings } from "../../settings/index.types.ts";
import { readStackBase, stackBaseFile } from "../../stacked-pulls/stack-rebase/stack-base-file.ts";
import type { TicketContext } from "../pr-open-ticket.types.ts";
import type { StackedBaseField, StackedBaseReaders } from "../stacked-base-check.types.ts";

/** `context` with the base `stack-base.json` under `host` records for this tree's repository, read by `readers` (HEY-567). */
export async function withStackedBase(context: TicketContext, host: TicketSettings, readers: Partial<StackedBaseReaders>): Promise<TicketContext> {
  return { ...context, ...(await stackedBaseIn(context, host, readers)) };
}

/** The recorded base, or nothing: `host` and the `key` locate the record, and one of another repository than `treeKey` says nothing of this tree. `pulls` and `head` are the code host's unless given. */
async function stackedBaseIn({ key, treeKey }: TicketContext, host: TicketSettings, { pulls, head }: Partial<StackedBaseReaders>): Promise<StackedBaseField> {
  const record = await readStackBase(stackBaseFile(host, key));
  if (record === null || record.repo !== treeKey) return {};
  const codeHost = await codeHostReaders();
  return { stackBase: { branch: record.branch, sha: record.sha, pulls: pulls ?? codeHost.pulls, head: head ?? codeHost.head } };
}

/** Imported only when a tree has a recorded base: the module reads the project's identity as it loads, which `ticket:paperwork`, a reader of this file, does not need. */
async function codeHostReaders(): Promise<StackedBaseReaders> {
  const { defaultBranchPulls, defaultPrHead } = await import("../../../pr-open/git-and-row-reads.ts");
  return { pulls: defaultBranchPulls, head: defaultPrHead };
}
