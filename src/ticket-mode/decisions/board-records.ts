// @ts-check
/**
 * module: the Decisions entries the board wrote for the record alone, an arm or a disarm above all (HEY-406). Each asks nothing of a worker or a reviewer, so whatever asks what changed in a ticket compares both texts without them.
 * The board knows its own entries by the text it kept as it wrote them, never by how an entry opens, so a person's decision that begins "Arm" counts.
 */
import { withoutAutomaticAnswers } from "../auto-answers/entry.ts";
import type { QueueStore } from "../pool/pool-context.types.ts";
import { replace, type Queue, type WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { descriptionHash } from "../ticket-source/ticket-read.ts";
import { bulletOf, wordsOf } from "./answer-decision.ts";
import { decisionsChange } from "./decisions-change.ts";
import type { DecisionsChange } from "./decisions-change.types.ts";
import { DECISIONS_HEADING, linesOf, sectionEnd, span } from "./ticket-decisions.ts";
import type { Line } from "./ticket-decisions.types.ts";

const ENTRY_START = /^[*+-] \*\*Decision:\*\*/;
const ENTRY_END = /^(?:(?:[*+-]|\d+[.)])\s|#{1,6}\s)/;
/** A markdown link, `[text](url)` or `[text](<url>)`: a tracker writes a bare address back as one. */
const LINK = /\[([^\]]*)\]\((?:<[^>]*>|[^)]*)\)/g;

/** `text` with each markdown link read as its words, so a text the tracker linked compares equal to the one written. PURE. */
export const unlinked = (text: string): string => text.replaceAll(LINK, "$1");

/** The `recorded` hook of a board whose queue `store` holds: each text it is told of goes on the record of its ticket's run. */
export const boardRecorderOf = (store: QueueStore) =>
  (key: string, text: string): void => store.set(withBoardRecord(store.get(), key, text));

/** `queue` with `text` on the record of each run that compares the text of ticket `key`: its own run, and every Grill of it. Unchanged when the board has no such run. PURE. */
export const withBoardRecord = (queue: Queue, key: string, text: string): Queue => onGrillRecords(onRunRecord(queue, key, text), key, text);

/** `queue` with `text` on the record of the run of ticket `key`; unchanged when it has no run of that key, or the record holds the text already. */
function onRunRecord(queue: Queue, key: string, text: string): Queue {
  const records = boardRecordsOf(queue, key);
  if (records.includes(text) || queue.entries.every(({ ticket }) => ticket.key !== key)) return queue;
  return replace(queue, key, (entry) => ({ ...entry, boardRecords: [...records, text] }));
}

/** `queue` with `text` on the record of each Grill of ticket `key`, which the ticket may have with no run of its own; unchanged when it has none. */
function onGrillRecords(queue: Queue, key: string, text: string): Queue {
  const isToRecord = (run: WriterRun): boolean => run.ticket === key && run.startedFrom !== undefined && run.boardRecords?.includes(text) !== true;
  if (queue.writers?.some(isToRecord) !== true) return queue;
  return { ...queue, writers: queue.writers.map((run) => (isToRecord(run) ? { ...run, boardRecords: [...(run.boardRecords ?? []), text] } : run)) };
}

/** The record of the run of ticket `key` on `queue`, empty when it has none. PURE. */
export const boardRecordsOf = (queue: Queue, key: string): readonly string[] => queue.entries.find(({ ticket }) => ticket.key === key)?.boardRecords ?? [];

/** What changed in the Decisions between `before` and `after` once the recorded entries (`records`) are out of both, as {@link decisionsChange} reads it. PURE. */
export function changeApartFromRecords(before: string | undefined, after: string, records: readonly string[] | undefined): DecisionsChange | null {
  return decisionsChange(before === undefined ? before : withoutBoardRecords(before, records), withoutBoardRecords(after, records));
}

/** Whether the descriptions `a` and `b` are the same once the recorded entries (`records`) are out of both. PURE. */
export const isSameApartFromRecords = (a: string, b: string, records: readonly string[] | undefined): boolean =>
  descriptionHash(withoutBoardRecords(a, records)) === descriptionHash(withoutBoardRecords(b, records));

/**
 * `description` without each `**Decision:**` entry whose whole text is on the record, and without a `## Decisions` section that leaves with nothing in it. Every other line is kept as written, so an edit of one is still a change; with a record, the
 * description's trailing space is dropped too, so two texts that differ only in recorded entries come out the same. An automatic answer's section (HEY-52) is taken out with or without a record: the board wrote it, the run was told it directly, and it makes no plan stale and starts no round (the one to a reviewer's ask has its head reviewed again by its run's record, `automaticAnswerSince`). With neither, the description is returned as it is. PURE.
 * @param description the ticket's description, or its Decisions alone
 * @param records the texts of the entries the board wrote for the record
 */
export function withoutBoardRecords(description: string, records: readonly string[] = []): string {
  const asked = withoutAutomaticAnswers(description);
  return records.length === 0 ? asked : withoutRecordedEntries(asked, records);
}

function withoutRecordedEntries(description: string, records: readonly string[]): string {
  const lines = linesOf(description);
  const recorded = new Set(records.map((text) => entryWords(bulletOf("Decision", text))));
  const dropped = new Set(lines.flatMap((_, at) => (isRecordedAt(lines, at, recorded) ? span(at, textEnd(lines, at)) : [])));
  for (const at of emptiedSections(lines, dropped)) dropped.add(at);
  return lines.filter((_, at) => !dropped.has(at)).map(({ text }) => text).join("\n").trimEnd();
}

const entryWords = (entry: string): string => wordsOf(entry.replaceAll(LINK, "$1"));

const isRecordedAt = (lines: readonly Line[], at: number, recorded: ReadonlySet<string>): boolean => {
  if (lines[at].fenced || !ENTRY_START.test(lines[at].text)) return false;
  const entry = lines.slice(at, textEnd(lines, at)).map(({ text }) => text).join("\n");
  return recorded.has(entryWords(entry));
};

/** The index past the last line of text of the entry of `lines` whose bullet is at `from`: it ends before the next top-level bullet or heading outside a fence, and the blank lines before that one are not its own. */
function textEnd(lines: readonly Line[], from: number): number {
  const next = lines.findIndex(({ text, fenced }, at) => at > from && !fenced && ENTRY_END.test(text));
  let end = next === -1 ? lines.length : next;
  while (lines[end - 1].text.trim() === "") end -= 1;
  return end;
}

/** Which of `lines` are in a `## Decisions` section, heading included, that loses an entry to `dropped` and keeps nothing but blank lines. */
function emptiedSections(lines: readonly Line[], dropped: ReadonlySet<number>): number[] {
  return lines.flatMap(({ text, fenced }, at) => {
    if (fenced || !DECISIONS_HEADING.test(text)) return [];
    const end = sectionEnd(lines, at, text.indexOf(" "));
    const under = span(at + 1, end);
    const isEmptied = under.some((line) => dropped.has(line)) && under.every((line) => dropped.has(line) || lines[line].text.trim() === "");
    return isEmptied ? span(at, end) : [];
  });
}
