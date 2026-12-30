/**
 * THE VOCABULARY: every fact a placeholder can name, what is read for it and how each of its fields renders.
 */

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { PollStamp, QuoteSource, RunStatus, TypedEntry, VocabularyEntry } from "../placeholders.types.ts";

/** A verbatim quote is given whole or not at all: a cut quote is a different statement. */
export const QUOTE_LIMIT = 1000;

const MS_PER_MINUTE = 60_000;

const MINUTES_PER_HOUR = 60;

const HOURS_PER_DAY = 24;

const NUMBER = /^[1-9]\d*$/;

/** A systemd unit name. It starts with a letter or digit so it can never be read as a flag by `systemctl show`. */
const UNIT_NAME = /^[A-Za-z0-9][A-Za-z0-9_.@-]*$/;

/** `owner/name`, each part starting with a letter or digit, so it can never be read as a flag and cannot climb out of `repos/<owner>/<name>/`. */
const REPOSITORY = /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/;

/**
 * `{{run:ID.status}}`: where a run is while it runs (`queued`, `in_progress`), and its conclusion once it has one, so one field follows a run from start to end.
 * A run GitHub calls `completed` that carries no conclusion is a throw and not "completed": that word is the status, never a final state.
 * @param run the run's status and conclusion
 * @param run.status the run's status, such as `queued` or `completed`
 * @param run.conclusion the run's conclusion, or null while it has none
 */
function runStatus({ status, conclusion }: RunStatus): string {
  return fieldValue(conclusion ?? (status === "completed" ? null : status), "the run's status");
}

/**
 * Returns `value`, which must be a non-empty string. `undefined`, `null` and an empty string are failures too: a placeholder that rendered as nothing would read, to the chairman, as "nothing to report".
 * @param value the value read for a field
 * @param what the field's name, for the error
 */
export function fieldValue(value: unknown, what: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new TypeError(`${what} came back empty`);
  return value;
}

/**
 * The conclusion, which a run still in progress does not have.
 * @param run the run's status and conclusion
 * @param run.status the run's status, shown in the error
 * @param run.conclusion the run's conclusion, or null while it has none
 */
function runConclusion({ status, conclusion }: RunStatus): string {
  if (conclusion === null || conclusion === undefined) throw new RangeError(`the run has not concluded (status ${status})`);
  return fieldValue(conclusion, "the conclusion");
}

/**
 * The body quoted line by line, then the link: the one thing to act on.
 * @param comment the comment as GitHub has it
 * @param comment.body the comment's text
 * @param comment.url the link to the comment
 */
function quoteOf({ body, url }: QuoteSource): string {
  const text = fieldValue(body, "the comment's body").replaceAll('\r\n', "\n").trimEnd();
  if (text.length > QUOTE_LIMIT) throw new RangeError(`the comment is ${text.length} characters, over the ${QUOTE_LIMIT} a verbatim quote may be`);
  return `${text.split("\n").map((line) => `> ${line}`).join("\n")}\n${fieldValue(url, "the comment's link")}`;
}

/**
 * The names, and how old the poll is: the stamp is the send's, the reading is fleet-watch's.
 * @param names the names to list
 * @param reading the fleet-watch poll the names came from
 * @param reading.polledAt when the poll was taken, in milliseconds
 * @param at when the message is sent, in milliseconds
 */
function namesOf(names: string[], { polledAt }: PollStamp, at: number): string {
  return `${names.length === 0 ? "none" : names.join(", ")} (fleet-watch poll ${describeAge(at - polledAt)} ago)`;
}

/**
 * "3d 4h", "2h 15m" or "40m": the two most significant units, never a rounded-up one.
 * @param elapsedMs the age, in milliseconds
 */
export function describeAge(elapsedMs: number): string {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) throw new RangeError(`an age of ${elapsedMs} ms is not an age`);
  const minutes = Math.floor(elapsedMs / MS_PER_MINUTE);
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours >= HOURS_PER_DAY) return `${Math.floor(hours / HOURS_PER_DAY)}d ${hours % HOURS_PER_DAY}h`;
  return hours > 0 ? `${hours}h ${minutes % MINUTES_PER_HOUR}m` : `${minutes}m`;
}

/**
 * An entry of the vocabulary, whose read hands on what it read only as something that renders its fields.
 * @param entry the entry as it is written down
 * @param entry.fields how each field of what was read renders
 * @param entry.read what is fetched
 * @param entry.id the shape its id must have
 * @param entry.idName what the id is called
 */
function entryOf<Value>({ fields, read, ...shape }: TypedEntry<Value>): VocabularyEntry {
  return {
    ...shape, fields: Object.keys(fields),
    read: async (readers, id) => {
      const value = await read(readers, id);
      return (field, at) => fields[field](value, at);
    },
  };
}

/**
 * kind -> `id` (the shape its id must have, null when it takes none), `idName` (what the id is called in `PLACEHOLDER_NAMES`), `read` (what is fetched,
 * once per thing), `fields` (how each field renders).
 * An unknown kind, an unknown field, an id of the wrong shape and a stray `{{` are PROBLEMS, found before any read is made: a reply cannot ask for a fact this file does not know how to check.
 */
export const VOCABULARY: Readonly<Record<string, VocabularyEntry>> = Object.freeze({
  issue: entryOf({
    id: NUMBER, idName: "number", read: (readers, id) => readers.issue(Number(id)),
    fields: {
      number: (value) => String(value.number),
      state: (value) => fieldValue(value.state, "the state"),
      labels: (value) => (value.labels.length === 0 ? "no labels" : [...value.labels].toSorted(compareCodeUnits).join(", ")),
    },
  }),
  pr: entryOf({
    id: NUMBER, idName: "number", read: (readers, id) => readers.pr(Number(id)),
    fields: {
      number: (value) => String(value.number),
      state: (value) => fieldValue(value.state, "the state"),
      review: (value) => fieldValue(value.review, "the review decision"),
    },
  }),
  run: entryOf({ id: NUMBER, idName: "id", read: (readers, id) => readers.run(Number(id)), fields: { status: runStatus, conclusion: runConclusion } }),
  ready: entryOf({ id: null, read: (readers) => readers.ready(), fields: { count: (value) => String(value.count) } }),
  open: entryOf({ id: null, read: (readers) => readers.open(), fields: { count: (value) => String(value.count) } }),
  "last-merge": entryOf({ id: null, read: (readers) => readers.lastMerge(), fields: { age: (value, at) => describeAge(at - value.at) } }),
  unit: entryOf({ id: UNIT_NAME, idName: "unit", read: (readers, id) => readers.unit(String(id)), fields: { state: (value) => fieldValue(value.state, "the state") } }),
  comment: entryOf({ id: NUMBER, idName: "id", read: (readers, id) => readers.comment(Number(id)), fields: { quote: (value) => quoteOf(value) } }),
  fleet: entryOf({
    id: null, read: (readers) => readers.fleet(),
    fields: { "workers-up": (value, at) => namesOf(value.up, value, at), "workers-down": (value, at) => namesOf(value.down, value, at) },
  }),
  gate: entryOf({ id: null, read: (readers) => readers.gate(), fields: { "last-tick.age": (value, at) => describeAge(at - value.at) } }),
  release: entryOf({ id: REPOSITORY, idName: "repo", read: (readers, id) => readers.release(String(id)), fields: { latest: (value) => fieldValue(value.tag, "the release's tag") } }),
});

/** Every placeholder the vocabulary parses, as `kind[:<id>].field`: the list a brief may name, pinned by a test because the brief restates it. `unchecked:` wraps any of them. */
export const PLACEHOLDER_NAMES = Object.freeze(
  Object.entries(VOCABULARY).flatMap(([kind, entry]) => entry.fields.map((field) => `${kind}${entry.id === null ? "" : `:<${entry.idName}>`}.${field}`)),
);
