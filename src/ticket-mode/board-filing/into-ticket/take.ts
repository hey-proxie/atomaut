// @ts-check
/**
 * Taking held findings out of the queue for a write (HEY-674): check and take them, and once the ticket or the decision is written, mark them merged into its key. A refused or failed write marks nothing, so they stay held.
 */
import { messageOf } from "../../../lib/attempt.ts";
import { retryLater } from "../../accepted-writes/scope.ts";
import type { Answer } from "../../board-routes/index.types.ts";
import type { HeldMember } from "../held/held.types.ts";
import { loadMarks, saveMarks, withMerged } from "../held/marks.ts";
import { loadLedger } from "../ledger.ts";
import { settledWords } from "../listed-detectors.ts";
import type { NamedGroup, Read } from "../route.types.ts";
import { movedRefusal, refuse } from "../route/answers.ts";
import { readAll } from "../route/held-read.ts";
import { ACTION_MAX, namedGroups } from "../route/named.ts";
import type { Finder, FindingsBoard, NamedFindings, PartFinding, Reading, Refused, TakeAnswer, WholeText } from "./into-ticket.types.ts";
import { didTake, noteWritten, release, releasingOnThrow } from "./taken-ids.ts";
import { wholeTexts } from "./whole-text.ts";

/** The most ids one `filing_merge` takes. */
const MERGE_IDS = 20;

const STAY = "nothing was filed or recorded, and the findings stay held";

/**
 * The refusal of a call for `why`.
 * @param status the status of the refusal
 * @param why what is wrong
 */
export const refuseFindings = (status: number, why: string): Answer => refuse(status, `${why}; ${STAY}`);

/**
 * Whether `findings` is a list of as many ids as one call takes. PURE.
 * @param findings what the caller named
 */
export const isFindingList = (findings: unknown): findings is readonly string[] =>
  Array.isArray(findings) && findings.length > 0 && findings.length <= ACTION_MAX && findings.every((id) => typeof id === "string" && id !== "");

/**
 * Take the findings that `findings` name, each with its whole group, or refuse them all. What is taken must be given back with {@link markTaken} or `release`.
 * @param board the board's state, clock and queue
 * @param findings the ids or prefixes named
 */
export async function takeFindings(board: FindingsBoard, findings: unknown): Promise<TakeAnswer> {
  if (!isFindingList(findings)) return { refusal: refuseFindings(400, `findings must name 1 to ${ACTION_MAX} held filings`) };
  const read = readAll(board.stateDir);
  const named = namedAmong(board, read, findings);
  if ("refusal" in named) return named;
  const members = named.groups.map((group) => withMergedInto(read, namedFirst(group)));
  const ids = [...new Set(members.flatMap((group) => group.map(({ id }) => id)))];
  if (!didTake(board.stateDir, ids, "call")) return busy();
  return releasingOnThrow(board.stateDir, ids, () => withTexts(board, { read, members, ids }));
}

/**
 * The groups that `findings` name among the held filings, or the refusal.
 * @param board the board's state and clock
 * @param read the held filings and the marks
 * @param findings the ids or prefixes named
 */
function namedAmong(board: FindingsBoard, read: Read, findings: readonly string[]): NamedFindings {
  const settled = { marks: read.marks, ledger: loadLedger(board.stateDir), now: board.now() };
  const unknown = (id: string): string => `${id} ${settledWords(settled, id) ?? "is not a held filing: filings lists the held ones"}`;
  const named = namedGroups(read.held, { ids: findings }, { items: [], unknown });
  if ("refusal" in named) return { refusal: refuseFindings(named.refusal[0], (named.refusal[1] as Refused).error) };
  const members = new Set(named.groups.flatMap(({ group }) => group.members.map(({ id }) => id)));
  const moved = read.held.find(({ id, why }) => members.has(id) && why === "moved");
  if (moved !== undefined) return { refusal: refuseFindings(409, movedRefusal(moved)) };
  const filed = [...members].find((id) => Object.hasOwn(settled.ledger.filed, id));
  return filed === undefined ? named : { refusal: refuseFindings(409, `${filed} is filed already, as ${settled.ledger.filed[filed].key}`) };
}

/**
 * The members of a named group, the one named first. PURE.
 * @param named the group, and the id the caller gave
 */
const namedFirst = (named: NamedGroup) => named.group.members.toSorted((a, b) => Number(b.id === named.id) - Number(a.id === named.id));

/**
 * `members`, and after them each finding a person merged into one of them, itself or through another: no pass has named it in a ticket yet, so its text goes with theirs.
 * @param read the held filings and the marks
 * @param read.entries every held filing
 * @param read.marks the person's marks
 * @param members the members of one group
 */
function withMergedInto({ entries, marks }: Read, members: readonly HeldMember[]): readonly HeldMember[] {
  const ids = new Set(members.map(({ id }) => id));
  const more = entries.filter(({ id }) => !ids.has(id) && !Object.hasOwn(marks.dismissed, id) && ids.has(marks.merged[id]));
  return more.length === 0 ? members : withMergedInto({ entries, marks } as Read, [...members, ...more]);
}

/** The refusal of findings that are taken already. */
function busy(): TakeAnswer {
  retryLater();
  return { refusal: refuseFindings(409, "the board is filing one of these findings right now: ask again in a moment") };
}

/**
 * The taken findings with their whole texts; one that cannot be read refuses them all, and lets them go.
 * @param board the board's state and queue
 * @param reading what was read
 * @param reading.read the held filings and the marks
 * @param reading.members the members of each group
 * @param reading.ids every id taken
 */
async function withTexts(board: FindingsBoard, { read, members, ids }: Reading): Promise<TakeAnswer> {
  const texts = await wholeTexts(board, read.entries.filter(({ id }) => ids.includes(id)));
  const lost = ids.find((id) => texts.get(id)?.text === null);
  if (lost !== undefined) {
    release(board.stateDir, ids);
    return { refusal: refuseFindings(409, `the text of ${lost} cannot be read: ${texts.get(lost)?.textMissing}`) };
  }
  return { ids, groups: members.map((group) => group.map((member) => partFinding(member, texts.get(member.id) as WholeText))) };
}

/**
 * A member of a group as a part holds it, with its whole text. PURE.
 * @param member the member's title and run
 * @param member.title its title
 * @param member.runKey its run
 * @param whole what the run's file says of it
 */
const partFinding = ({ title, runKey }: Finder, whole: WholeText): PartFinding =>
  ({ title, runKey, severity: whole.severity, repository: whole.repository, text: whole.text as string });

/**
 * Mark the taken `ids` merged into the ticket `key`, which holds them. Null once marked; else why not, with the call that finishes it, and the ids stay taken so that no pass files them.
 * @param board the board's state
 * @param ids the ids taken
 * @param key the ticket's key
 */
export function markTaken(board: FindingsBoard, ids: readonly string[], key: string): string | null {
  try {
    return writeMarks(board, ids, key);
  } catch (error) {
    return `${key} holds the findings, but they could not be marked and are still listed (${messageOf(error)}): finish with ${merges(ids, key).join(" and ")}`;
  }
}

function writeMarks(board: FindingsBoard, ids: readonly string[], key: string): null {
  saveMarks(board.stateDir, withMerged(loadMarks(board.stateDir), ids, key));
  noteWritten(board.stateDir, ids);
  return null;
}

/** The `filing_merge` calls that mark `ids` merged into `key`. PURE. */
const merges = (ids: readonly string[], key: string): string[] =>
  Array.from({ length: Math.ceil(ids.length / MERGE_IDS) }, (_, at) => `filing_merge(ids: ${JSON.stringify(ids.slice(at * MERGE_IDS, (at + 1) * MERGE_IDS))}, into: "${key}")`);
