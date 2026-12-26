/** Which `answer:<session>` labels on closed rows name a session that has ended, read from herdr's live workspaces and the teardown ledgers. */
import { readFileSync } from "node:fs";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { herdrRun } from "../reads.ts";
import { REVIEWER_REGISTRY_FILE, REVIEWER_STATE_DIR, labelsOf } from "../vocabulary.ts";
import type { LineSink } from "../index.types.ts";
import type { EndedAnswerOptions, EndedLedgerOptions, EndedSessions, EndedSessionsReader, EndedTestInput, LabelledSession, SessionEndedTest } from "./ended-session-labels.types.ts";

/**
 * #2609: A CLOSED ROW'S `answer:<session>` FOR A SESSION THAT HAS ENDED HAS NO ADDRESSEE (#2459's second producer).
 * The close path keeps the label on purpose (#2202), so a question closed unanswered still wakes the session that owes
 * the answer -- and that is right for a LIVE session and wrong for one torn down with its row: engineer instances are
 * one per row, and `worker-8` on #2116 was ordered `UNDELIVERED ... no workspace labelled` seven ticks running.
 *
 * WHAT ESTABLISHES `ended`, AND WHAT IT COSTS. The label is absent from `herdr workspace list` AND a teardown wrote it
 * down: `endedSessionLabels` reads the spare-cycle ledger and the reviewer-endings ledger, two local files and no API
 * call. Absent WITHOUT that record is not ended (`reviewer-<n>` is started after its order can exist, #2459 done-when 4),
 * and a herdr that does not answer classifies NOTHING: a blip read as every session gone would silence every question.
 * The herdr call is made only when a closed row carries an `answer:` label at all, so a quiet tracker pays nothing.
 *
 * Only the ENDED session's label is taken off the row COPY; another session's `answer:` on the same row still orders.
 * @param rows the closed rows, with their labels
 * @param options the herdr listing, the ended-session reader and where a note is written
 * @param options.agents the labels herdr lists, `null` when it will not say
 * @param options.ended the sessions the ledgers say ended, with the time each ended
 * @param options.say where a note is written
 */
export function withoutEndedAnswerSessions(rows: any[], { agents = liveWorkspaceLabels, ended = endedSessionLabels,
  say = (line) => process.stderr.write(line) }: EndedAnswerOptions = {}): any[] {
  const owed = rows.filter((r) => labelsOf(r).some((n) => n.startsWith(ANSWER_PREFIX)));
  if (owed.length === 0) return rows;
  const isGone = endedSessionTest({ agents, ended }, say);
  return isGone === null ? rows : rows.map((row) => dropGoneLabels(row, isGone, say));
}

/**
 * `endedSessionTest` said nowhere: the read of the rows asks only for the labels of sessions this does not name. `listing` is a herdr listing the caller already holds (the gate reads
 * herdr ONCE per tick, so the follow-ups hand theirs and this does not read it again, nor from another moment); without one it reads the live herdr. `null` is a listing that failed.
 * @param listing herdr's listing of the live sessions, read here when omitted, `null` when it failed
 * @param ended the sessions the ledgers say ended, with the time each ended
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the follow-ups hand over a null listing when herdr fails (row-follow-up-reads.ts), and the same file calls it with none, which reads herdr here.
export const endedAnswerSessionTest = (listing?: LabelledSession[] | null, ended: EndedSessionsReader = endedSessionLabels) =>
  endedSessionTest({ agents: listing === undefined ? liveWorkspaceLabels : () => (listing === null ? null : listing.map((a) => a.label)), ended }, () => {});

/**
 * Has this session ENDED (see above)? `null` when herdr or the ledgers will not say, which classifies NOTHING as gone and says so through `say`.
 * @param options the herdr listing and the ended-session reader
 * @param options.agents the labels herdr lists, `null` when it will not say
 * @param options.ended the sessions the ledgers say ended, with the time each ended
 * @param say where a note is written
 */
function endedSessionTest({ agents, ended }: EndedTestInput, say: LineSink): SessionEndedTest | null {
  const live = agents();
  if (live === null) {
    say(`NOTE: herdr did not answer, so no closed row's \`${ANSWER_PREFIX}\` label was classed as gone this tick -- every one `
      + "still orders (#2609).\n");
    return null;
  }
  const gone = endedSessionsOrNote(ended, say);
  if (gone === null) return null;
  return (session) => session !== "engineers" && !live.includes(session) && gone.has(session);
}

function endedSessionsOrNote(ended: EndedSessionsReader, say: LineSink): EndedSessions | null {
  try {
    return ended();
  } catch (error) {
    say(`NOTE: the ended-session ledgers could not be read (${String((error as any)?.message ?? error).split("\n", 1)[0]}) -- no closed row's \`${ANSWER_PREFIX}\` label was classed as gone this tick (#2609).\n`);
    return null;
  }
}

/**
 * `row` without its `answer:<session>` labels for sessions `isGone` names, saying each one -- as GONE, never as busy.
 * @param row the closed row, with its labels
 * @param isGone whether a session has ended
 * @param say where each dropped label is said
 */
function dropGoneLabels(row: any, isGone: SessionEndedTest, say: LineSink) {
  const goneLabels = labelsOf(row).filter((n) => n.startsWith(ANSWER_PREFIX) && isGone(n.slice(ANSWER_PREFIX.length)));
  for (const label of goneLabels) {
    say(`SKIPPED answer-owed for ${label.slice(ANSWER_PREFIX.length)} on closed row #${row.number}: that session has ENDED `
      + "(it is absent from herdr and a teardown recorded its ending), so the order would have no addressee (#2609).\n");
  }
  return goneLabels.length === 0 ? row
    : { ...row, labels: (row.labels ?? []).filter((label: any) => !goneLabels.includes(label?.name ?? label)) };
}

/**
 * Every workspace label herdr knows, or `null` when it would not say -- never `[]`, which would read as "nobody is
 * live" and class every session gone.
 */
export function liveWorkspaceLabels(): string[] | null {
  try {
    const workspaces = JSON.parse(herdrRun(["--session", "org", "workspace", "list"]))?.result?.workspaces;
    return Array.isArray(workspaces) ? workspaces.map((w: any) => String(w.label ?? "")) : null;
  } catch {
    return null;
  }
}

/**
 * WHICH LABELS A TEARDOWN RECORDED AS ENDED, and when (ms) -- the same reading as `wake.ts`'s `endedSessions`, which this
 * file cannot import (it imports this one). Two ledgers name an ending (`spare-cycles`, one line per engineer instance
 * closed; `reviewer-endings`) and two registries name what STARTED and has not ended: an entry stamped at or after the
 * ending is a later instance under the same name, and the label is not ended. THROWS on a file that exists and cannot be
 * read, so the caller drops nothing on a reading it could not make.
 * @param options the state directory and the file reader
 * @param options.dir the directory the ledgers and registries are in, the reviewer state directory by default
 * @param options.read the file reader, `readFileSync` by default
 */
export function endedSessionLabels({ dir: directory = REVIEWER_STATE_DIR, read = readFileSync }: EndedLedgerOptions = {}): EndedSessions {
  const ended: EndedSessions = new Map();
  for (const cycle of evidenceLines(`${directory}/spare-cycles`, read)) noteEnding(ended, cycle.role, Number(cycle.at));
  for (const ending of evidenceLines(`${directory}/reviewer-endings`, read)) noteEnding(ended, ending.session, Date.parse(ending.at));
  for (const file of ["spare-instances.json", REVIEWER_REGISTRY_FILE]) forgetRestartedLabels(ended, `${directory}/${file}`, read);
  return ended;
}

function noteEnding(ended: EndedSessions, label: unknown, at: number): void {
  if (typeof label !== "string" || label === "?" || !Number.isFinite(at)) return;
  if (at > (ended.get(label) ?? -Infinity)) ended.set(label, at);
}

function forgetRestartedLabels(ended: EndedSessions, path: string, read: typeof readFileSync): void {
  const text = evidenceText(path, read);
  const registry = text === "" ? {} : JSON.parse(text);
  const entries = Object.entries(registry ?? {}) as [string, any][];
  for (const [label, started] of entries) {
    if (Number(started?.spawnedAt) >= (ended.get(label) ?? Infinity)) ended.delete(label);
  }
}

/**
 * @param path the file to read
 * @param read the file reader
 * @returns `""` for a file that is not there; THROWS otherwise
 */
function evidenceText(path: string, read: typeof readFileSync): string {
  try {
    return String(read(path, "utf8"));
  } catch (error) {
    if ((error as any)?.code === "ENOENT") return "";
    throw error;
  }
}

/**
 * @param path the file whose lines are read
 * @param read the file reader
 * @returns an unparseable line is skipped: it cannot establish an ending
 */
function evidenceLines(path: string, read: typeof readFileSync): any[] {
  return evidenceText(path, read).split("\n").filter((line) => line.trim() !== "").flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}
