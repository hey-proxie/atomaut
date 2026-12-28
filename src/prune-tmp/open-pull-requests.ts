/**
 * The open pull request numbers the janitor reads from the code host, once per run, and the refusal to call a pull request closed from a listing that may be short.
 */
import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { rows } from "../plugins/rows.ts";
import type { OpenPullsReader, PullRequestRow } from "./open-pull-requests.types.ts";

/**
 * The code host's own runner (A11-160, step 8): the one read of this file that reaches it is the list of open pull requests below.
 * @param commandArguments the arguments for the code host's runner
 */
export const defaultRun: RowsRun = (commandArguments) => rows().runnerWith({})(commandArguments);

/**
 * How many pull requests `openPullRequests` will ask for. A listing that comes back AT the limit has been
 * truncated, and a truncated open list reads a still-open pull request as closed -- which is the one
 * mistake this authority exists to prevent. So the limit is far above any plausible open count and
 * reaching it is an error rather than an answer.
 */
const OPEN_PR_LIMIT = 300;

/**
 * The read of one run's open pull requests, made the first time it is asked for and answered from memory after that.
 * @param run the runner that asks the code host, `defaultRun` when absent
 * @returns OpenPullsReader
 */
export function openPullRequestsOnce(run: typeof defaultRun | undefined): OpenPullsReader {
  let openPrs: Set<number> | "unknown" | undefined;
  return () => (openPrs ??= openPullRequests({ run }));
}

/**
 * The open pull request numbers, or `"unknown"` -- NEVER a partial set.
 *
 * ABSENCE FROM THIS SET IS WHAT AUTHORISES A REMOVAL, so every way of failing to read it has to answer
 * `"unknown"` rather than an empty or short list: `gh` missing, the pool exhausted, the JSON unparseable,
 * or the listing truncated at the limit. An empty set is a legitimate answer (no pull request is open) and
 * is returned as one; a set that CAME BACK SHORT is not.
 *
 * Spends the GRAPHQL pool, once per run -- `gh pr list` is a `gh` subcommand, not `gh api` (the two read
 * different pools, and a healthy `core` says nothing about `graphql`).
 *
 * Each number is checked with `typeof` rather than `Number(...)`, since a coercion would turn `"2049"` and `null` into plausible numbers from a listing this function did not ask for.
 *
 * @param deps the options, none needed by default
 * @param deps.run the runner that asks the code host, `defaultRun` unless given
 */
export function openPullRequests({ run = defaultRun }: { run?: typeof defaultRun; } = {}): Set<number> | "unknown" {
  const parsed = parseOpenListing(run);
  if (!Array.isArray(parsed) || parsed.length >= OPEN_PR_LIMIT) return "unknown";
  const numbers = parsed.map((row) => (row as PullRequestRow)?.number);
  return numberSetOrUnknown(numbers);
}

/**
 * The open pull request listing as parsed, or `null` when the runner or the parse fails: either way it is not a list, and `openPullRequests` refuses it.
 * @param run the runner that asks the code host
 * @returns unknown
 */
function parseOpenListing(run: typeof defaultRun): unknown {
  try {
    return JSON.parse(run(rows().openPullListArgs(OPEN_PR_LIMIT, "number")));
  } catch {
    return null;
  }
}

function numberSetOrUnknown(numbers: unknown[]): Set<number> | "unknown" {
  return numbers.every((n) => typeof n === "number" && Number.isSafeInteger(n)) ? new Set((numbers as number[])) : "unknown";
}
