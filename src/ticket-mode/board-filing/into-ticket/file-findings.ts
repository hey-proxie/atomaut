// @ts-check
/**
 * `POST /api/tracker/tickets` with `findings` (HEY-674): one ticket whose parts are the held findings named, which then leave the queue naming it.
 */
import { repeatedSince } from "../../accepted-writes/scope.ts";
import type { Answer, Body } from "../../board-routes/index.types.ts";
import { earlierTicket } from "../../board-routes/repeated-writes.ts";
import type { TrackerWriteDependencies } from "../../board-routes/tracker-write-route.types.ts";
import { fileHere } from "../../board-routes/tracker-write-route/filing-here.ts";
import { movedRepositoryOf } from "../../board-routes/tracker-write-route/moved-repository.ts";
import { TEXT_CHARS } from "../../board-routes/tracker-write-route/request-checks.ts";
import { wordsOf } from "../../decisions/answer-decision.ts";
import type { HeldEntry } from "../held/held.types.ts";
import { readAll } from "../route/held-read.ts";
import { resolve } from "../route/named.ts";
import type { FiledKey, FindingsBoard, FirstTry, Refused, TakenFiling } from "./into-ticket.types.ts";
import { neutralised, noteOf, partTitle, PREFACE, withParts } from "./parts.ts";
import { isFindingList, markTaken, refuseFindings, takeFindings } from "./take.ts";
import { release, releasingOnThrow } from "./taken-ids.ts";
import { wholeTexts } from "./whole-text.ts";

/**
 * The ticket of a checked `body` that names `findings`.
 * @param dependencies what the routes write through
 * @param body the request's body, whose `description` may be left out
 */
export async function fileFindings(dependencies: TrackerWriteDependencies, body: Body): Promise<Answer> {
  const { stateDir, now, queue } = dependencies;
  if (stateDir === undefined) return refuseFindings(400, "this board keeps no held filings");
  if (movedRepositoryOf(dependencies, body) !== undefined) return refuseFindings(409, `repo ${String(body.repo)} moved to another board, which cannot take findings held here`);
  if (body.unlessCovered === true) return refuseFindings(400, "findings cannot be filed unlessCovered");
  const board = { stateDir, now, ...(queue !== undefined && { queue }) };
  const earlier = repeatedSince() === null ? null : await earlierFiling(dependencies, board, body);
  if (earlier !== null) return earlier;
  const taken = await takeFindings(board, body.findings);
  if ("refusal" in taken) return taken.refusal;
  return releasingOnThrow(stateDir, taken.ids, () => fileTaken(dependencies, { board, body, taken }));
}

/**
 * The taken findings filed as the ticket of the body, and marked. A ticket that is not filed lets them go.
 * @param dependencies what the routes write through
 * @param filing the board, the request's body and what was taken
 */
async function fileTaken(dependencies: TrackerWriteDependencies, filing: TakenFiling): Promise<Answer> {
  const { board, body, taken } = filing;
  const { ids, groups } = taken;
  const own = String(body.description ?? "");
  const description = withParts(own, groups, "heading");
  if (description.length > TEXT_CHARS) return letGo(board, ids, refuseFindings(400, `the description with the findings is ${description.length} characters, over the limit of ${TEXT_CHARS}: name fewer`));
  const [first] = groups[0];
  const [status, filed] = await fileHere(dependencies, { ...body, description }, { start: startOf(own, first.title), holds: neutralised(first.text) });
  if (status !== 200) return letGo(board, ids, [status, { error: `${(filed as Refused).error}; the findings stay held` }]);
  return marked(board, ids, filed as FiledKey);
}

/**
 * `answer`, with `ids` let go.
 * @param board the board's state
 * @param ids the ids taken
 * @param answer what is answered
 */
function letGo(board: FindingsBoard, ids: readonly string[], answer: Answer): Answer {
  release(board.stateDir, ids);
  return answer;
}

/**
 * The answer for the ticket `filed`, with `ids` marked as in it, or why they could not be.
 * @param board the board's state
 * @param ids the ids taken
 * @param filed the ticket that holds them
 */
function marked(board: FindingsBoard, ids: readonly string[], filed: FiledKey): Answer {
  const unmarked = markTaken(board, ids, filed.key);
  return [200, { ...filed, findings: ids, ...(unmarked !== null && { unmarked }) }];
}

/**
 * How the description of a ticket made of findings starts: the person's words, and the first part's title. PURE.
 * @param own the person's description
 * @param title the first finding's title
 */
const startOf = (own: string, title: string): string => [own.trim(), PREFACE, partTitle(1, title, "heading")].filter((each) => each !== "").join("\n\n");

/**
 * For a repeat of a filing that may have landed (HEY-272): the answer for the ticket that the first try filed, with each named finding marked, and each other one whose text the ticket holds, else null and the filing goes on as a first one. The ticket is
 * known by the person's words and the first named finding's, since a group can gain a member between two tries.
 * @param dependencies what the routes write through
 * @param board the board's state
 * @param body the request's body
 */
async function earlierFiling(dependencies: TrackerWriteDependencies, board: FindingsBoard, body: Body): Promise<Answer | null> {
  const read = readAll(board.stateDir);
  const entries = allNamed(read.entries, body.findings);
  if (entries === null) return null;
  const texts = await wholeTexts(board, read.entries);
  const first = texts.get(entries[0].id)?.text;
  if (typeof first !== "string") return null;
  const found = await ticketLike(dependencies, body, { start: startOf(String(body.description ?? ""), entries[0].title), holds: neutralised(first) });
  if (found === null || found[0] !== 200) return found;
  const filed = found[1] as FiledKey;
  return finished(board, filed, { read, entries, texts, key: filed.key, ticketWords: await ticketWordsOf(dependencies, filed) });
}

/**
 * The words of the description of a filed ticket.
 * @param dependencies what the routes write through
 * @param filed the ticket
 * @param filed.key its key
 */
async function ticketWordsOf(dependencies: TrackerWriteDependencies, { key }: FiledKey): Promise<string> {
  const ticket = await dependencies.source.read(key);
  return wordsOf(ticket?.description ?? "");
}

/**
 * The entry that each of `findings` names among `entries`, or null when one names none.
 * @param entries every held entry
 * @param findings the ids named
 */
function allNamed(entries: readonly HeldEntry[], findings: unknown): readonly HeldEntry[] | null {
  if (!isFindingList(findings)) return null;
  const named = findings.flatMap((each) => entriesNamed(entries, each));
  return named.length === findings.length ? named : null;
}

/**
 * The entry of `entries` that `named` names, in a list, or none.
 * @param entries every held entry
 * @param named an id or a prefix
 */
function entriesNamed(entries: readonly HeldEntry[], named: string): readonly HeldEntry[] {
  const resolved = resolve(entries, named, String);
  return "id" in resolved ? entries.filter(({ id }) => id === resolved.id) : [];
}

const ticketLike = (dependencies: TrackerWriteDependencies, body: Body, sameAs: Readonly<Record<"start" | "holds", string>>): Promise<Answer | null> =>
  earlierTicket(dependencies.source, { title: String(body.title).trim(), description: String(body.description ?? ""), priority: "none", parent: null, who: "", decision: "", sameAs });

/**
 * The first try's ticket answered, its findings marked; null when a named one has been decided otherwise since.
 * @param board the board's state
 * @param found the first try's ticket
 * @param first what is known of the first try
 */
function finished(board: FindingsBoard, found: FiledKey, first: FirstTry): Answer | null {
  if (first.entries.some((entry) => !isFree(first, entry))) return null;
  const ids = first.read.entries.filter((entry) => isInTicket(first, entry) && isFree(first, entry)).map(({ id }) => id);
  return marked(board, ids, found);
}

const isFree = ({ read, key }: FirstTry, { id }: HeldEntry): boolean => !Object.hasOwn(read.marks.dismissed, id) && (read.marks.merged[id] ?? key) === key;

/**
 * Whether the ticket holds a finding as a part: its note line with its whole text under it, since the same words elsewhere in the ticket are no part of it.
 * @param first what is known of the first try
 * @param first.entries the findings the call named
 * @param first.texts what the runs' files say of each filing
 * @param first.ticketWords the words of the ticket's description
 * @param entry the finding asked about
 * @param entry.id its id
 * @param entry.runKey its run
 */
function isInTicket({ entries, texts, ticketWords }: FirstTry, { id, runKey }: HeldEntry): boolean {
  if (entries.some((entry) => entry.id === id)) return true;
  const whole = texts.get(id);
  if (typeof whole?.text !== "string") return false;
  return ticketWords.includes(wordsOf(`${noteOf({ runKey, severity: whole.severity, repository: whole.repository })}\n\n${neutralised(whole.text)}`));
}
