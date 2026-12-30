// @ts-check
/**
 * module: the form the queue has on disk and over HTTP, where it differs from the form in memory -- PURE
 *
 * The queue says "read, and there is none" by `null`, in a file and in an answer, and the release before this one reads that: a server can roll back. In memory each such fact has a name. {@link writtenForm} writes `null` back, and
 * {@link entryAsRead} and {@link runLogAsRead} name it again, for a file of either form: a field a queue leaves out stays left out, which says "not read yet".
 */
import { isUnreadable, readOrNull } from "../../lib/unreadable.ts";
import { isRecord } from "../../lib/values/is-record.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { ticketAsAnswered } from "../../plugins/contract-compatibility/tracker-answers.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { mergedFields } from "../queue/run-log.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { withProjectRepository } from "../queue/ticket-reads/project-repository-read.ts";

/**
 * A `JSON.stringify` replacer that writes each fact named in memory as the `null` a file and an HTTP answer hold.
 * @param _key the name the value is held by, which does not matter
 * @param value the value about to be written
 */
export function writtenForm(_key: string, value: unknown): unknown {
  if (!isRecord(value)) return value;
  if (value.hasNoProjectRepo === true) return { ...withoutKeys(value, "hasNoProjectRepo"), projectRepo: null };
  return isMergedEventRead(value) ? { ...value, commit: readOrNull(value.commit), mergedAt: value.mergedAt ?? null } : value;
}

/** Whether `value` is a `merged` event the host was read for. */
const isMergedEventRead = (value: Record<string, unknown>): boolean => value.kind === "merged" && (typeof value.commit === "string" || isUnreadable(value.commit));

/**
 * A run as this board holds it, from one a queue holds, with the runs it carries inside it.
 * @param saved the run as it was written
 */
export function entryAsRead(saved: Entry): Entry {
  const { talkFrom, afterRound, cycleRound } = saved;
  return {
    ...ownFieldsAsRead(saved),
    ...(talkFrom !== undefined && { talkFrom: entryAsRead(talkFrom as Entry) }),
    ...(afterRound !== undefined && { afterRound: entryAsRead(afterRound) }),
    ...(cycleRound !== undefined && { cycleRound: { ...cycleRound, before: entryAsRead(cycleRound.before as Entry) } }),
  };
}

/** The fields of the run `saved` as this board holds them: a `null` project repository is named, and a `null` planned one is left out, as no reader tells the two apart. */
function ownFieldsAsRead(saved: Entry): Entry {
  const ticket = saved.ticket === undefined ? {} : { ticket: ticketAsAnswered(saved.ticket) };
  const entry = { ...saved, ...ticket };
  const planned = entry.plannedRepo === null ? withoutKeys(entry, "plannedRepo") : entry;
  return planned.projectRepo === null ? withProjectRepository(planned, null) : planned;
}

/**
 * The run logs as this board holds them.
 * @param saved the logs as they were written, by ticket
 */
export function runLogAsRead(saved: Queue["runLog"]): Queue["runLog"] {
  return saved === undefined ? undefined : Object.fromEntries(Object.entries(saved).map(([key, events]) => [key, events.map(eventAsRead)]));
}

/** The event `saved` as this board holds it: a `merged` one names a commit the host did not say, and leaves an unsaid time out. */
function eventAsRead(saved: RunEvent): RunEvent {
  if (saved.kind !== "merged" || saved.commit === undefined) return saved;
  const rest = withoutKeys(saved, "commit", "mergedAt");
  const commit = readOrNull(saved.commit);
  return { ...rest, ...mergedFields({ commit, mergedAt: saved.mergedAt ?? null }) };
}
