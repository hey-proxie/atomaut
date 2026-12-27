
import type { QueueLine } from "../event-receiver.types.ts";
import type { Scope } from "./event-queue.types.ts";
export type { Scope } from "./event-queue.types.ts";

const CHECK_EVENTS = new Set(["check_suite", "check_run", "workflow_run"]);

/**
 * The event the queue line `text` holds, or null for a line that is not one.
 * @param text one line of the queue, trimmed
 */
export function parseEvent(text: string): QueueLine | null {
  const value: unknown = jsonOrNull(text);
  return isQueueLine(value) ? value : null;
}

function isQueueLine(value: unknown): value is QueueLine {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return typeof record.deliveryId === "string" && typeof record.event === "string";
}

function jsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The distinct things the events name, in first-seen order: two events for one pull request are one scope.
 * @param events the queue's events
 */
export function scopesOf(events: QueueLine[]): Scope[] {
  const seen = new Set<string>();
  const scopes: Scope[] = [];
  for (const event of events) {
    const scope = scopeOf(event);
    if (scope !== null && isNewScope(seen, scope)) scopes.push(scope);
  }
  return scopes;
}

function isNewScope(seen: Set<string>, scope: Scope): boolean {
  const key = `${scope.repo}\n${scope.kind}\n${"number" in scope ? scope.number : scope.sha}`;
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}

/**
 * What one event names, or null where it names nothing the gate can read (no repository, or no number and no commit).
 * @param event the queue event
 */
function scopeOf(event: QueueLine): Scope | null {
  const { repo, number, sha } = event;
  if (typeof repo !== "string" || repo === "") return null;
  if (event.event === "merge_group") return typeof sha === "string" && sha !== "" ? { repo, kind: "merge-group", sha } : null;
  if (event.event === "issues" || event.event === "issue_comment") return Number.isSafeInteger(number) ? { repo, kind: "issue", number: number as number } : null;
  if (event.event === "pull_request" || event.event === "pull_request_review" || CHECK_EVENTS.has(event.event)) {
    if (Number.isSafeInteger(number)) return { repo, kind: "pr", number: number as number };
    return typeof sha === "string" && sha !== "" ? { repo, kind: "sha", sha } : null;
  }
  return null;
}
