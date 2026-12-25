// @ts-check
/**
 * What a change hint is, what gives hints, and which hint a stored delivery is (HEY-287). PURE.
 */
import type { QueueLine } from "../../event-receiver.types.ts";
import type { SourceName } from "./event-source.ts";

/**
 * "Read this now": a pull request that closed (`closed`) or was opened again (`reopened`), one whose state may have changed (`state`), one that changed (`pull`), a number that is an issue or a pull request (`issue`), or a finished check of a commit (`check`). A hint never says what the state is: the read does.
 */
export type ChangeHint = Readonly<{ kind: "closed" | "reopened" | "state" | "pull" | "issue" | "check"; repo: string; number: number | null; sha: string | null }>;

/** Where hints come from. `start` reports them as they arrive and returns what stops the source. `poll` is the board's own timers, which report none. */
export type ChangeHintSource = Readonly<{ name: SourceName; start(report: (hints: readonly ChangeHint[]) => void): () => void }>;

/** The source of a host that no delivery reaches: nothing is started, and the timers are all there is. */
export const POLL_SOURCE: ChangeHintSource = Object.freeze({ name: "poll", start: () => () => undefined });

const CHECK_EVENTS: readonly string[] = ["check_run", "check_suite", "workflow_run"];
const ISSUE_EVENTS: readonly string[] = ["issue_comment", "issues"];

/**
 * The hint the stored `delivery` gives, or null for one that names no repository, or nothing in it to read.
 * @param delivery the stored delivery
 */
export function hintOf(delivery: QueueLine): ChangeHint | null {
  const kind = kindOf(delivery);
  const { repo, number, sha } = delivery;
  if (kind === null || typeof repo !== "string" || repo === "") return null;
  return kind !== "check" && number === null ? null : { kind, repo, number, sha };
}

/**
 * The kind of hint the `delivery` is, or null for one that changes nothing the board acts on: a check that has not completed, and `merge_group`.
 * @param delivery the stored delivery
 */
function kindOf(delivery: QueueLine): ChangeHint["kind"] | null {
  const { event, action } = delivery;
  if (event === "pull_request") return action === "closed" || action === "reopened" ? action : "pull";
  if (event === "pull_request_review") return "pull";
  if (ISSUE_EVENTS.includes(event)) return "issue";
  return CHECK_EVENTS.includes(event) && action === "completed" ? "check" : null;
}
