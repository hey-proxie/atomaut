// @ts-check
/**
 * How a pull request ended, as the code host reads it (contract 4.12, HEY-171).
 *
 * ONE LIGHT READ OF THE ONE PULL REQUEST: `gh pr view <number> -R <owner/name> --json state,mergedAt,mergeCommit,closedAt`. It carries the state, the time the pull request merged or closed and the commit that merged it, which `readPullState`
 * does not, and costs one call, where `readPullRecord` reads the reviews, the checks and the files too. Null is "could not ask": an address that is no pull request, a refused `gh`, and an answer that does not parse or names a state this does
 * not know are all null, never "it is open".
 */
import type { PullMerge } from "../../../src/plugins/contracts/code-host/pull-reads.types.ts";
import type { AsyncGh } from "../index.types.ts";
import type { MergeCommitValue } from "./pull-merge.types.ts";

/** A pull request's address: its repository (`owner/name`) and number. */
const PULL_ADDRESS = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/;

/** The states `gh` names, as the contract says them. */
const STATES: Readonly<Record<string, PullMerge["state"]>> = { OPEN: "open", MERGED: "merged", CLOSED: "closed" };

/** The fields asked of `gh pr view`. */
export const PULL_MERGE_FIELDS = "state,mergedAt,mergeCommit,closedAt";

/**
 * How the pull request at `url` ended, read through `gh`, or null for "could not ask". PURE over `gh`.
 * @param url the pull request's address
 * @param gh the plugin's `gh`, asynchronous
 */
export async function readPullMerge(url: string, gh: AsyncGh): Promise<PullMerge | null> {
  const commandArguments = pullMergeArguments(url);
  try {
    return commandArguments === null ? null : mergeIn(await gh(commandArguments));
  } catch {
    return null;
  }
}

/**
 * The `gh` arguments that read how the pull request at `url` ended, or none for an address that is no pull request.
 * @param url the pull request's address
 */
export function pullMergeArguments(url: string): string[] | null {
  const address = PULL_ADDRESS.exec(url);
  return address === null ? null : ["pr", "view", address[2], "-R", address[1], "--json", PULL_MERGE_FIELDS];
}

/**
 * The state, times and commit in the JSON `gh` printed, or null when it is not one a pull request prints. THROWS for text that does not parse.
 * @param text what `gh pr view` printed
 */
function mergeIn(text: string): PullMerge | null {
  const printed: unknown = JSON.parse(text);
  if (typeof printed !== "object" || printed === null) return null;
  const row = printed as Record<string, unknown>;
  const state = typeof row.state === "string" ? STATES[row.state] : undefined;
  if (state === undefined) return null;
  return { state, mergedAt: state === "merged" ? timeOf(row.mergedAt) : null, mergeCommit: state === "merged" ? commitOf(row.mergeCommit) : null, closedAt: state === "open" ? null : timeOf(row.closedAt) };
}

/**
 * The text of a time field `gh` printed, or null when it printed none: an unmerged pull request has no `mergedAt`, and GitHub prints a zero time for a closed one that never merged.
 * @param value the field's value
 */
const timeOf = (value: unknown): string | null => (typeof value === "string" && value !== "" && !value.startsWith("0001-") ? value : null);

/**
 * The commit `gh` printed as `mergeCommit: { oid }`, or null when it printed none.
 * @param value the field's value
 */
function commitOf(value: unknown): string | null {
  const oid = typeof value === "object" && value !== null ? (value as MergeCommitValue).oid : undefined;
  return typeof oid === "string" && oid !== "" ? oid : null;
}
