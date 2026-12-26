// @ts-check
/**
 * What a change hint is, what gives hints, and which hint a stored delivery is (HEY-287). PURE.
 */
import type { QueueLine } from "../../event-receiver.types.ts";
import type { ChangeHint, ChangeHintSource } from "./hint.types.ts";

/** Stops nothing: the poll source starts no listener to stop. */
const stopNothing = (): void => undefined;

/** The source of a host that no delivery reaches: nothing is started, and the timers are all there is. */
export const POLL_SOURCE: ChangeHintSource = Object.freeze({ name: "poll", start: () => stopNothing });

const CHECK_EVENTS: ReadonlySet<string> = new Set(["check_run", "check_suite", "workflow_run"]);
const ISSUE_EVENTS: ReadonlySet<string> = new Set(["issue_comment", "issues"]);

/**
 * The hint the stored `delivery` gives, or null for one that names no repository, or nothing in it to read.
 * @param delivery the stored delivery
 */
export function hintOf(delivery: QueueLine): ChangeHint | null {
  const kind = kindOf(delivery);
  const { repo: repository, number, sha } = delivery;
  if (kind === null || typeof repository !== "string" || repository === "") return null;
  return kind !== "check" && number === null ? null : { kind, repo: repository, number, sha };
}

/**
 * The kind of hint the `delivery` is, or null for one that changes nothing the board acts on: a check that has not completed, and `merge_group`.
 * @param delivery the stored delivery
 */
function kindOf(delivery: QueueLine): ChangeHint["kind"] | null {
  const { event, action } = delivery;
  if (event === "pull_request") return action === "closed" || action === "reopened" ? action : "pull";
  if (event === "pull_request_review") return "pull";
  if (ISSUE_EVENTS.has(event)) return "issue";
  return action === "completed" && CHECK_EVENTS.has(event) ? "check" : null;
}
