import { createHash } from "node:crypto";

export const EVENT_KINDS = Object.freeze(["request", "incident", "summary", "release", "milestone", "watch"]);
export const SEVERITIES = Object.freeze(["info", "warning", "critical"]);

const MAX_KEY_LENGTH = 200;
const FINGERPRINT_LENGTH = 16;

/**
 * `firstSeenAt` is milliseconds since the epoch once normalised. `actions` are the buttons the watcher offers under this fact (none for most
 * kinds); the core hands them to a provider that declares `buttons`, and whether the data means anything is the answers path's, not this module's.
 */
export type MessagingEvent = {
  key: string; kind: string; severity: string; firstSeenAt: number; text: string;
  links: string[]; resolved: boolean; state: string; actions: readonly { label: string; data: string }[];
};

/**
 * The one door an event comes in through. It throws a TypeError naming the field rather than coercing, because a watcher that
 * emits a malformed event has a bug, and a coerced one would dedupe under a key nobody chose.
 * @param raw the watcher's event object, of any shape, as it was emitted
 */
export function normalizeEvent(raw: unknown): MessagingEvent {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new TypeError("event: an object is required");
  const candidate = raw as Record<string, unknown>;
  return Object.freeze({
    ...identityOf(candidate),
    text: requireText(candidate.text, "text"),
    links: toLinks(candidate.links),
    resolved: candidate.resolved === true,
    state: typeof candidate.state === "string" ? candidate.state : "",
    actions: Object.freeze(toActions(candidate.actions)),
  });
}

function identityOf(candidate: Record<string, unknown>): Pick<MessagingEvent, "key" | "kind" | "severity" | "firstSeenAt"> {
  return {
    key: toKey(candidate.key),
    kind: requireOneOf(candidate.kind, "kind", EVENT_KINDS),
    severity: requireOneOf(candidate.severity, "severity", SEVERITIES),
    firstSeenAt: toEpochMs(candidate.firstSeenAt),
  };
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new TypeError(`event.${field}: a non-empty string is required`);
  return value;
}

/**
 * A tick that sees the same fact again must send nothing, so repeats are told by this key and never by the text, which drifts (a count, an age).
 * @param key what the source gave as the event's key
 */
function toKey(key: unknown): string {
  const text = requireText(key, "key");
  if (text.length > MAX_KEY_LENGTH || /\s/.test(text)) throw new TypeError(`event.key: at most ${MAX_KEY_LENGTH} characters and no whitespace`);
  return text;
}

function toActions(value: unknown): { label: string; data: string; }[] {
  if (value === undefined) return [];
  const valid = Array.isArray(value) && value.every((action) => action !== null && typeof action === "object" && typeof action.label === "string" && typeof action.data === "string");
  if (!valid) throw new TypeError("event.actions: an array of {label, data} strings is required");
  return value.map(({ label, data }) => Object.freeze({ label, data }));
}

function toLinks(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((link) => typeof link !== "string")) throw new TypeError("event.links: an array of strings is required");
  return [...value];
}

function toEpochMs(value: unknown): number {
  const ms = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms)) throw new TypeError(`event.firstSeenAt: ${JSON.stringify(value)} is not a time (epoch ms or an ISO string)`);
  return ms;
}

function requireOneOf(value: unknown, field: string, allowed: readonly string[]): string {
  if (typeof value !== "string" || !allowed.includes(value)) {
    throw new TypeError(`event.${field}: ${JSON.stringify(value)} is not one of ${allowed.join(", ")}`);
  }
  return value;
}

/**
 * A short fingerprint of the declared state, comparable and safe to log.
 * The core compares it for the reminder rule. With no state, a fact is reminded up to three times and then left alone.
 * @param event the event whose `state` is fingerprinted
 * @param event.state the declared state of the fact, as the watcher wrote it
 */
export function stateFingerprint(event: { state: string; }): string {
  return createHash("sha256").update(event.state).digest("hex").slice(0, FINGERPRINT_LENGTH);
}
