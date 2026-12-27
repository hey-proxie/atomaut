// @ts-check
/**
 * module: every automatic answer of either kind, kept 30 days in `tickets/auto-answers.json` (HEY-52), so `check_in` can list one whose run has left the board. A run's record holds one answer and leaves with the
 * run; this one is written from each change of the queue, and holds when the list was last read.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { attempt, messageOf } from "../../lib/attempt.ts";
import { doesOverrule } from "./person-decision.ts";
import type { QueueStore } from "../pool/pool-context.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { AnswerRecord, AnswersSince, Keeping, KeptAnswer, Overruling, QueueMove, Window } from "./record.types.ts";

/** How long an answer is kept. */
export const KEPT_MS = 30 * 86_400_000;

const NO_RUNS = { entries: [] } as unknown as Queue;

export const recordPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "auto-answers.json");

/**
 * `store`, with each automatic answer it is given, and each overrule of one, kept under `stateDir`. The answers the queue already holds are kept at once. A record that cannot be kept is said, and the queue is saved all the same.
 *
 * @param store the queue's store
 * @param keeping where the record is, the clock and where a failure is said
 */
export function keepingAutoAnswers<Store extends QueueStore>(store: Store, keeping: Keeping): Store {
  keep(keeping, NO_RUNS, store.get());
  const set = (next: Queue): void => {
    const before = store.get();
    try {
      store.set(next);
    } finally {
      keep(keeping, before, store.get());
    }
  };
  return { ...store, set };
}

/** {@link keepAutoAnswers} of the change from `before` to `after`, under `stateDir` at `now`: `say` is told when the record cannot be kept. */
function keep({ stateDir, now, say }: Keeping, before: Queue, after: Queue): void {
  const kept = attempt(() => keepAutoAnswers(stateDir, { before, after, now: now() }));
  if (!kept.ok) say(`the automatic answers could not be recorded, so check_in does not list the newest: ${messageOf(kept.error)}`);
}

/** Writes into the record under `stateDirectory` the answers of `after` that `before` did not hold as they are, at `now`. A record with nothing new is not read. */
function keepAutoAnswers(stateDirectory: string, { before, after, now }: QueueMove): void {
  if (before === after) return;
  const held = new Map(before.entries.map((entry) => [entry.ticket.key, entry.autoAnswer]));
  const fresh = after.entries.flatMap((entry) => (entry.autoAnswer === held.get(entry.ticket.key) ? [] : keptOf(entry)));
  if (fresh.length === 0) return;
  const record = loadRecord(stateDirectory);
  let answers = record.answers;
  for (const each of fresh) answers = withAnswer(answers, each);
  saveRecord(stateDirectory, { ...record, answers: recent(answers, now) });
}

function keptOf({ ticket, autoAnswer }: Entry): KeptAnswer[] {
  if (autoAnswer === undefined) return [];
  const { question, answer, confidence, sources, at, pull, overruledAt } = autoAnswer;
  return [{ key: ticket.key, question, answer, confidence, sources: sources.map(({ label }) => label), at, pull, overruledAt }];
}

const isSameAnswer = (one: KeptAnswer, other: KeptAnswer): boolean => one.key === other.key && one.at === other.at;

/** `answers` with `fresh` in place of the same answer, or after them all. An overrule once recorded stays. PURE. */
function withAnswer(answers: readonly KeptAnswer[], fresh: KeptAnswer): KeptAnswer[] {
  const held = answers.find((each) => isSameAnswer(each, fresh));
  if (held === undefined) return [...answers, fresh];
  return answers.map((each) => (each === held ? { ...fresh, overruledAt: fresh.overruledAt ?? held.overruledAt } : each));
}

const recent = (answers: readonly KeptAnswer[], now: number): KeptAnswer[] => answers.filter(({ at }) => now - at < KEPT_MS);

/**
 * Marks overruled the newest answer of ticket `key` that the decision `text` overrules ({@link doesOverrule}), for one that no run on the board marks: the run has left it, or has answered a later question since.
 *
 * @param stateDirectory the board's state directory
 * @param key the ticket's key
 * @param decision the person's decision, and when it was recorded
 * @param decision.text the decision's text
 * @param decision.now when it was recorded
 */
export function markOverruled(stateDirectory: string, key: string, { text, now }: Overruling): void {
  const record = loadRecord(stateDirectory);
  const meant = record.answers.findLast((each) => each.key === key && doesOverrule(text, each.at));
  if (meant === undefined || meant.overruledAt !== undefined) return;
  saveRecord(stateDirectory, { ...record, answers: record.answers.map((each) => (each === meant ? { ...each, overruledAt: now } : each)) });
}

/**
 * The answers given since the last read, so each is listed once and none given between two reads is missed, and the time of this read stored. A `since` the caller asked for that is earlier opens the window there. Throws when the record cannot be read.
 *
 * @param stateDirectory the board's state directory
 * @param window where the caller's window starts, and whether it asked for that start
 * @param window.since where the window starts, which alone holds before the first read
 * @param window.isAsked whether the caller asked for it
 * @param now the time of this read
 */
export function readAutoAnswers(stateDirectory: string, { since, isAsked }: Window, now: number): AnswersSince {
  const record = loadRecord(stateDirectory);
  const last = record.readAt ?? since;
  const from = isAsked ? Math.min(since, last) : last;
  const answers = recent(record.answers, now);
  attempt(() => saveRecord(stateDirectory, { readAt: now, answers }));
  return { since: from, answers: answers.filter(({ at }) => at > from) };
}

/** The record under `stateDirectory`, empty when there is no file. Throws when the file is there and is not the record, which is then never written over. */
function loadRecord(stateDirectory: string): AnswerRecord {
  const read = attempt(() => readFileSync(recordPath(stateDirectory), "utf8"));
  if (!read.ok) {
    if ((read.error as NodeJS.ErrnoException).code === "ENOENT") return { answers: [] };
    throw read.error;
  }
  const record = JSON.parse(read.value) as AnswerRecord | null;
  if (!Array.isArray(record?.answers)) throw new TypeError(`${recordPath(stateDirectory)} holds no list of answers`);
  return record;
}

function saveRecord(stateDirectory: string, record: AnswerRecord): void {
  const path = recordPath(stateDirectory);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.next`, JSON.stringify(record));
  renameSync(`${path}.next`, path);
}
