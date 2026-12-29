// @ts-check
/** A `ready-pr` or `draft-pr` as the contract reads it: its list of pull requests, the one-address near miss, and what it declares remains. */
import type { PullRequest, WrittenOutcome } from "../../queue/queue-entries-and-outcomes.ts";
import { declaredRemains } from "../declared-remains.ts";
import type { Checked } from "../outcome.types.ts";
import { PULL_KEYS } from "./contract-fields.ts";
import type { PartialField } from "./pull-requests.types.ts";
import { accept, isNonEmpty,isObject, refuse, wrote, wroteInstead } from "./verdicts.ts";

/** A GitHub pull request's address, with its owner and repository: the repository a near miss is given. */
const PULL_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+(?:[/?#]\S*)?$/;

/**
 * A pull request outcome's `partial` declaration, what remains of the ticket, when the worker wrote one (A11-92). PURE.
 * @param value the fields the file wrote
 */
const partialOf = (value: Readonly<Record<string, unknown>>): PartialField => {
  const remains = typeof value.partial === "string" ? declaredRemains(value.partial) : null;
  return remains === null ? {} : { partial: remains };
};

/**
 * A pull request outcome of the kind its file named. PURE.
 * @param kind the kind the file named
 * @param prs the pull requests the outcome holds
 * @param object the fields the file wrote
 */
const pullOutcome = (kind: "ready-pr" | "draft-pr", prs: readonly PullRequest[], object: Readonly<Record<string, unknown>>): WrittenOutcome => ({ kind, prs, ...partialOf(object) });

/**
 * A `ready-pr` or `draft-pr`: `prs` is a non-empty list of `{repo, url}`, each with text in both. A `pr` string that is a GitHub pull request address
 * is the near miss: accepted by the pool as one pull request, refused by the hook. PURE.
 * @param kind the kind the file named
 * @param object the fields the file wrote
 */
export function pullRequests(kind: "ready-pr" | "draft-pr", object: Record<string, unknown>): Checked {
  const want = `${kind} needs prs: [{repo, url}]`;
  const { prs } = object;
  if (prs === undefined) return prFieldOutcome(kind, object, want);
  if (!Array.isArray(prs)) return refuse(`${want}, you wrote ${wrote(prs)}`);
  if (prs.length === 0) return refuse(`${want}, you wrote an empty list`);
  return pullsOfList(kind, object, prs);
}

/**
 * The outcome of a file that gives one `pr` address in place of `prs`: accepted as one pull request when it is a GitHub address, refused otherwise. PURE.
 * @param kind the kind the file named
 * @param object the fields the file wrote
 * @param want what the contract wants, to start a refusal with
 */
function prFieldOutcome(kind: "ready-pr" | "draft-pr", object: Record<string, unknown>, want: string): Checked {
  if (typeof object.pr !== "string") return refuse(`${want}, ${wroteInstead(object, "prs", PULL_KEYS)}`);
  const problem = `${want}, you wrote pr`;
  const match = PULL_URL.exec(object.pr);
  if (match === null) return refuse(`${problem}, which is not a GitHub pull request address`);
  return { ok: true, exact: false, outcome: pullOutcome(kind, [{ repo: match[1] ?? "", url: object.pr }], object), problem };
}

/**
 * The outcome of a file whose `prs` is a non-empty list: each item read in turn, the first one that is not `{repo, url}` refused. PURE.
 * @param kind the kind the file named
 * @param object the fields the file wrote
 * @param prs the list the file wrote as `prs`
 */
function pullsOfList(kind: "ready-pr" | "draft-pr", object: Record<string, unknown>, prs: readonly unknown[]): Checked {
  const pulls: PullRequest[] = [];
  for (const [index, item] of prs.entries()) {
    const refusal = pullInto(pulls, `${kind} prs[${index}]`, item);
    if (refusal !== undefined) return refuse(refusal);
  }
  return accept(pullOutcome(kind, pulls, object));
}

/**
 * Adds the pull request `item` of `prs` to `pulls`, or returns the words its refusal starts with: `at` names the item. PURE over `pulls`, which it fills.
 * @param pulls the pull requests read so far, which the item is added to
 * @param at the item's place in the file, for a refusal
 * @param item the item the file wrote
 */
function pullInto(pulls: PullRequest[], at: string, item: unknown): string | undefined {
  if (!isObject(item)) return `${at} needs {repo, url}, you wrote ${wrote(item)}`;
  const { repo, url } = item;
  if (!isNonEmpty(repo)) return `${at} needs repo: a string, ${wroteInstead(item, "repo", ["repo", "url"])}`;
  if (!isNonEmpty(url)) return `${at} needs url: a string, ${wroteInstead(item, "url", ["repo", "url"])}`;
  pulls.push({ repo, url });
  return undefined;
}
