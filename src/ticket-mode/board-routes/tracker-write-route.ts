// @ts-check
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { LinkKind, Priority } from "../../plugins/contracts/tracker-records.ts";
import { LINK_KINDS, PRIORITIES } from "../../plugins/contracts/tracker-records.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { repeatedSince, retryLater } from "../accepted-writes/scope.ts";
import { coveredBy } from "../board-filing/covering.ts";
import type { Covering } from "../board-filing/covering.types.ts";
import { commentFoundOnce, coveringOf } from "../board-filing/same-defect.ts";
import type { Found } from "../board-filing/same-defect.types.ts";
import { WHO_CHARS, withDecision, wordsOf } from "../decisions/answer-decision.ts";
import { firstLine, recordDecision } from "../decisions/decision-route.ts";
import { LINK_MARK, UNLINK_MARK } from "../decisions/decisions-change.ts";
import { dateOf, isBadName, nameOf } from "../pool/pool-answer.ts";
import { ownerWanted } from "../repo-holds/owning-board.ts";
import type { OwnerAnswer } from "../repo-holds/owning-board.types.ts";
import type { Answer, Body } from "./index.types.ts";
import type { ActedWrite, DecidedWrite, MovedClone, RecordedDecision, RelationChange, RelationPair, RelationTarget, RelationWords, RepeatedComment, RepeatedFiling, TicketFiling, TitledTicket, TrackerWriteDependencies, TrackerWriteRequest, WhoField } from "./tracker-write-route.types.ts";

/** The words a tracker refuses a new ticket with when its plan's limit is reached: Linear's "usage limit exceeded" (2026-12-05). */
export const LIMIT_REFUSAL = /usage limit exceeded/i;

/** The most characters of a title (one line), and of a description or a comment. */
export const TITLE_CHARS = 200;
export const TEXT_CHARS = 50_000;
/** The most characters of the reason a state move, a link or an unlink is recorded with: a Decisions entry's limit. */
const REASON_CHARS = 4000;
const TICKET_KEY = /^[A-Za-z0-9_-]+$/;
/** A clone key as the host file names it: a repository's name, never a path. */
const CLONE_KEY = /^[A-Za-z0-9._-]+$/;

/** How a relation reads in a Decisions entry and an answer. */
export const LINK_WORDS: Readonly<Record<LinkKind, string>> = { blocks: "blocks", related: "is related to", duplicate: "is a duplicate of" };

const refuse = (status: number, error: string): Answer => [status, { error }];
const isText = (value: unknown, most: number): value is string => typeof value === "string" && value.trim() !== "" && value.length <= most;
const isLine = (value: unknown): value is string => isText(value, TITLE_CHARS) && !/[\r\n]/.test(value);

/**
 * `body.who` when it is given. PURE.
 * @param body the request's checked body
 */
export const whoOf = (body: Body): WhoField => (typeof body.who === "string" ? { who: body.who } : {});

/** Whether `value` is a ticket's key, or not given at all. PURE. */
const isKeyOrNone = (value: unknown): boolean => value === undefined || value === null || (typeof value === "string" && TICKET_KEY.test(value));

/** Whether `value` is a list of tickets' keys, or not given at all. PURE. */
const isKeyListOrNone = (value: unknown): boolean => value === undefined || (Array.isArray(value) && value.every((key) => typeof key === "string" && TICKET_KEY.test(key)));

/** Whether `value` is a clone key, or not given at all. PURE. */
const isCloneKeyOrNone = (value: unknown): boolean => value === undefined || (typeof value === "string" && CLONE_KEY.test(value));

/**
 * The tracker write routes: `POST /api/tracker/tickets` files a ticket, and `POST /api/tracker/<KEY>/comment`, `/state`, `/link` and `/unlink` comment on, move, relate and unrelate one. Undefined for any other request. A malformed
 * request, a missing `confirm: true` or a tracker without the write is a 400, a ticket the tracker does not have a 404, a ticket whose Decisions another write holds a 409, a write the tracker refuses a 502 with its
 * own sentence, and a tracker that cannot be read a 503.
 * The MCP server's writes come here and write through the enabled tracker's source, as the decision route does: atomaut is tracker-agnostic, and the MCP server holds no tracker key.
 * It lives under `/api/tracker/`, which the ticket hook refuses to every run (`BOARD_ROUTE_REFUSAL`): runs never write the tracker this way, and workers never call these routes, since the board files their findings through `fileWith`.
 * @param dependencies what the routes write through
 * @param request the request, with its method, path and parsed body
 * @param request.method the request's method
 * @param request.path the request's path
 * @param request.body the request's parsed body
 */
export async function trackerWriteRoute(dependencies: TrackerWriteDependencies, request: TrackerWriteRequest): Promise<Answer | undefined> {
  const { method, path, body } = request;
  if (method !== "POST" || !path.startsWith("/api/tracker/")) return undefined;
  if (path === "/api/tracker/tickets") return fileTicket(dependencies, body);
  const write = /^\/api\/tracker\/([A-Za-z0-9_-]+)\/(comment|state|link|unlink)$/.exec(path);
  if (write === null) return undefined;
  const [, key, verb] = write;
  if (verb === "comment") return commentOn(dependencies, key, body);
  if (verb === "state") return moveState(dependencies, key, body);
  if (verb === "unlink") return unlinkTickets(dependencies, key, body);
  return linkTickets(dependencies, key, body);
}

/**
 * `POST /api/tracker/<KEY>/unlink` with `body` `{ other, kind, reason, who?, confirm }` (A11-507): the removal recorded in `key`'s Decisions ({@link relationEntry}) through `dependencies`, then the
 * relation removed through its source. A relation the tracker does not have answers `removed: false`, with the decision still recorded.
 */
async function unlinkTickets(dependencies: TrackerWriteDependencies, key: string, body: Body): Promise<Answer> {
  const refusal = relationRefusal(body, `removing a relation of ${key}`);
  if (refusal !== null) return refuse(400, refusal);
  const { source } = dependencies;
  if (source.unlink === undefined) return refuse(400, `this instance's tracker cannot remove a relation: nothing was recorded or removed on ${key}`);
  const { other, kind } = body as RelationTarget;
  const unchecked = await relationOtherRefusal(source, { key, other }, "nothing was recorded or removed");
  if (unchecked !== null) return unchecked;
  const said = `${key} ${LINK_WORDS[kind]} ${other}`;
  return decidedThen({ dependencies, key, decision: { text: relationEntry(kind, { marked: `${UNLINK_MARK} ${said}`, plain: `Removed the relation: ${said}` }, body), ...whoOf(body) },
    act: () => removeRelation(dependencies, { key, other, kind }), refused: `did not remove the relation: ${said}` });
}

/** The tracker's answer to the removal of `relation` through `dependencies`, then, for a `blocks` relation, the board told that `relation.key` no longer blocks `relation.other` (HEY-248), also when the tracker answered `removed: false`. */
async function removeRelation(dependencies: TrackerWriteDependencies, relation: RelationChange): Promise<Record<string, unknown>> {
  const { key, other, kind } = relation;
  const answered = await dependencies.source.unlink!(key, other, kind);
  if (kind === "blocks") dependencies.unlinked?.(key, other);
  return { other, kind, ...answered };
}

/** Why a link's or an unlink's `body` is refused before anything is read: what {@link commonRefusal} refuses for `what`, an `other` that is no key, a kind not of {@link LINK_KINDS}, or no reason. Null when none. PURE. */
function relationRefusal(body: Body, what: string): string | null {
  return commonRefusal(body, what)
    ?? (typeof body.other === "string" && TICKET_KEY.test(body.other) ? null : "other must be a ticket's key, such as A11-475")
    ?? ((LINK_KINDS as readonly unknown[]).includes(body.kind) ? null : `kind must be one of ${LINK_KINDS.join(", ")}`)
    ?? (isText(body.reason, REASON_CHARS) ? null : `reason must say why, in at most ${REASON_CHARS} characters`);
}

/**
 * The refusal of a relation between the `pair`'s `key` and `other`, ending in `then`: `other` is `key` itself (400), or a ticket the tracker behind `source` lacks (404, or 503 when it cannot be read). Null when neither.
 */
async function relationOtherRefusal(source: TicketSource, { key, other }: RelationPair, then: string): Promise<Answer | null> {
  if (other.toUpperCase() === key.toUpperCase()) return refuse(400, `a ticket is not linked to itself: ${key}`);
  return refusalIfMissing(source, other, then);
}

/**
 * `POST /api/tracker/<KEY>/link` with `{ other, kind, reason, who?, confirm }`: the link recorded in the Decisions ({@link relationEntry}), then the relation made.
 * @param dependencies what the routes write through
 * @param key the ticket's key, from the path
 * @param body the request's checked body
 */
async function linkTickets(dependencies: TrackerWriteDependencies, key: string, body: Body): Promise<Answer> {
  const refusal = relationRefusal(body, `linking ${key}`);
  if (refusal !== null) return refuse(400, refusal);
  const { source } = dependencies;
  if (source.link === undefined) return refuse(400, `this instance's tracker cannot relate tickets: nothing was recorded or linked on ${key}`);
  const { other, kind } = body as RelationTarget;
  const absent = await relationOtherRefusal(source, { key, other }, "nothing was recorded or linked");
  if (absent !== null) return absent;
  const said = `${key} ${LINK_WORDS[kind]} ${other}`;
  return decidedThen({ dependencies, key, decision: { text: relationEntry(kind, { marked: `${LINK_MARK} ${said}`, plain: said }, body), ...whoOf(body) }, act: async () => ({ other, kind, ...(await source.link!(key, other, kind)) }), refused: `did not record that ${said}` });
}

/**
 * The Decisions entry of a link or of its removal. A `blocks` or `related` relation asks the ticket's worker for nothing, so its entry opens with the board's mark and is one line, since a later line would carry no mark
 * (HEY-365). A `duplicate` says whether the ticket's own work is wanted, so it is recorded as a decision, with no mark. PURE.
 * @param kind the relation
 * @param said the entry's words before the reason, with the board's mark (`marked`) and without it (`plain`)
 * @param body the request's checked body, whose `reason` says why
 */
function relationEntry(kind: LinkKind, said: RelationWords, body: Body): string {
  const reason = (body.reason as string).trim();
  return kind === "duplicate" ? `${said.plain}: ${reason}` : `${said.marked}: ${reason.replaceAll(/\s+/g, " ")}`;
}

/**
 * The refusal when the tracker lacks `key`, or null when it has it: the refusal (404 for no ticket, 503 for a tracker that cannot be read).
 * @param source the tracker's source, through which the ticket is read
 * @param key the ticket's key
 * @param then what the refusal says was not done, such as nothing was filed
 */
async function refusalIfMissing(source: TicketSource, key: string, then: string): Promise<Answer | null> {
  try {
    return (await source.read(key)) === null ? refuse(404, `the tracker has no ticket ${key}: ${then}`) : null;
  } catch (error) {
    return refuse(503, `could not read ${key} from the tracker (${firstLine(error)}): ${then}`);
  }
}

/**
 * The decision recorded in `key`'s Decisions, then `act`: what the decision route refused, else what `act` answered, else the tracker's refusal, saying the decision was written.
 * The person's decision is recorded before the write, so when recording it fails nothing acts.
 * @param write what the routes write through (dependencies), the ticket's key, the Decisions entry to record (decision: its text, and the name it is recorded under), the tracker write made once the decision is recorded (act), and the sentence that says the tracker did not make the write (refused)
 */
async function decidedThen(write: DecidedWrite): Promise<Answer> {
  const { dependencies, key, decision, act, refused } = write;
  const [status, written] = await recordDecision(dependencies, key, decision);
  if (status !== 200) return [status, written];
  const { heading } = written as RecordedDecision;
  return actedAnswer({ key, heading, act, refused });
}

async function actedAnswer({ key, heading, act, refused }: ActedWrite): Promise<Answer> {
  try {
    return [200, { key, heading, ...(await act()) }];
  } catch (error) {
    return refuse(502, `the decision was recorded in ${key}'s Decisions under "${heading}", but the tracker ${refused}: ${firstLine(error)}`);
  }
}

/**
 * Why `body` is refused before anything else is read: no `confirm: true`, or a `who` that is not one short line. Null when neither. PURE.
 * Each write needs `confirm: true`, checked here a second time behind the MCP's own check, so a script that calls the route by hand cannot write on a default.
 * @param body the request's body
 * @param what the action the refusal names, such as linking a ticket
 */
export function commonRefusal(body: Body, what: string): string | null {
  if (body.confirm !== true) return `refused: ${what} needs confirm: true, so it is never done by a default or a guess`;
  const whoRefused = body.who !== undefined && (typeof body.who !== "string" || isBadName(body.who));
  if (whoRefused) return `who is one line of at most ${WHO_CHARS} characters`;
  return null;
}

/**
 * `POST /api/tracker/<KEY>/state` with `{ state, reason, who?, confirm }`: `Moved to <state>: <reason>` recorded in the Decisions, then the ticket moved.
 * @param dependencies what the routes write through
 * @param key the ticket's key, from the path
 * @param body the request's checked body
 */
async function moveState(dependencies: TrackerWriteDependencies, key: string, body: Body): Promise<Answer> {
  const refusal = commonRefusal(body, `moving ${key}`)
    ?? (isLine(body.state) ? null : "state must be the name of a state of the ticket's team, on one line")
    ?? (isText(body.reason, REASON_CHARS) ? null : `reason must say why, in at most ${REASON_CHARS} characters`);
  if (refusal !== null) return refuse(400, refusal);
  const { source } = dependencies;
  if (source.setState === undefined) return refuse(400, `this instance's tracker cannot move a ticket to a named state: nothing was recorded or moved on ${key}`);
  const state = (body.state as string).trim();
  return decidedThen({ dependencies, key, decision: { text: `Moved to ${state}: ${(body.reason as string).trim()}`, ...whoOf(body) }, act: () => moveTicket(dependencies, key, state), refused: `did not move ${key} to ${state}` });
}

/** The tracker's answer to the move of `key` to `state` through `dependencies`, then the board told of it. A refused move rejects and tells nothing. */
async function moveTicket(dependencies: TrackerWriteDependencies, key: string, state: string): Promise<Record<string, unknown>> {
  const answered = await dependencies.source.setState!(key, state);
  dependencies.moved?.(key.toUpperCase());
  return { ...answered };
}

/**
 * `POST /api/tracker/<KEY>/comment` with `{ body, confirm }`: one comment posted on the ticket.
 * A comment is its own record on the ticket and writes no Decisions entry; a reviewer may change that by calling `recordDecision`.
 * @param dependencies what the routes write through
 * @param key the ticket's key, from the path
 * @param body the request's checked body
 */
async function commentOn(dependencies: TrackerWriteDependencies, key: string, body: Body): Promise<Answer> {
  const refusal = commonRefusal(body, `commenting on ${key}`) ?? (isText(body.body, TEXT_CHARS) ? null : `body must be the comment, of at most ${TEXT_CHARS} characters, and it is empty or longer`);
  if (refusal !== null) return refuse(400, refusal);
  const { source } = dependencies;
  if (source.comment === undefined) return refuse(400, `this instance's tracker cannot post comments: nothing was posted on ${key}`);
  const absent = await refusalIfMissing(source, key, "nothing was posted");
  if (absent !== null) return absent;
  return (await earlierComment(source, key, body.body as string)) ?? postComment(dependencies, key, body.body as string);
}

/** The comment `body` posted on `key` through `dependencies`' tracker, or its refusal. */
async function postComment(dependencies: TrackerWriteDependencies, key: string, body: string): Promise<Answer> {
  return (await postRefusal(dependencies, key, body)) ?? [200, { key }];
}

async function postRefusal(dependencies: TrackerWriteDependencies, key: string, body: string): Promise<Answer | null> {
  try {
    await writeComment(dependencies, key, body);
    return null;
  } catch (error) {
    return refuse(502, `the tracker did not post the comment on ${key}: ${firstLine(error)}`);
  }
}

async function writeComment(dependencies: TrackerWriteDependencies, key: string, body: string): Promise<void> {
  await dependencies.source.comment!(key, body);
  dependencies.commented?.(key.toUpperCase());
}

/** How far the tracker's clock may be behind the board's when a comment or ticket is dated against it. */
const CLOCK_SLACK_MS = 10_000;

/** Whether `made`, a tracker's ISO time, is at or after `since`, allowing for its clock. PURE. */
const isSince = (made: string | undefined, since: number): boolean => made !== undefined && Date.parse(made) >= since - CLOCK_SLACK_MS;

/**
 * For a repeat of a write that may have landed (HEY-272): the answer when `key` already has the comment `body` made since it was first asked for, or when `source` cannot say, and then the repeat is tried later.
 * Null when the comment is to be posted.
 */
async function earlierComment(source: TicketSource, key: string, body: string): Promise<Answer | null> {
  const since = repeatedSince();
  if (since === null) return null;
  const unknown = refuse(502, `could not tell whether the comment was posted on ${key}, so it was not posted again: read the ticket`);
  return source.readComments === undefined ? unknown : postedSince(source, key, { body, since, unknown });
}

/** {@link earlierComment}'s read of `key`'s comments from `source`: the `unknown` answer `asked` holds when they cannot be read, to be tried later. */
async function postedSince(source: TicketSource, key: string, asked: RepeatedComment): Promise<Answer | null> {
  try {
    const { comments } = await source.readComments!(key);
    return comments.some((each) => isSince(each.createdAt, asked.since) && wordsOf(each.body) === wordsOf(asked.body)) ? [200, { key }] : null;
  } catch {
    retryLater();
    return asked.unknown;
  }
}

/**
 * `POST /api/tracker/tickets` with `{ title, description, priority?, parent?, repo?, unlessCovered?, foundBy?, who?, confirm }`: the ticket filed, its Decisions entry already in its description, or sent to the board that owns `repo` when it moved.
 * With `unlessCovered: true` (HEY-218: the board's own sweep sends it for a finding of a moved repository) a ticket filed here is filed only when this tracker has no open ticket, nor one closed in the last 7 days, that names the title: else nothing is
 * filed and the answer is `[200, { key, covered: true }]`. With `foundBy` as well (HEY-420: the keys of the runs whose workers found it), an open ticket whose title is only like it covers it too, and the finding is kept there as a comment.
 * @param dependencies what the routes write through
 * @param body the request's checked body
 */
async function fileTicket(dependencies: TrackerWriteDependencies, body: Body): Promise<Answer> {
  const refusal = commonRefusal(body, "filing a ticket") ?? ticketRefusal(body);
  if (refusal !== null) return refuse(400, refusal);
  const moved = movedRepositoryOf(dependencies, body);
  if (moved !== undefined) return fileOnOwner(dependencies, body, moved);
  return body.unlessCovered === true ? fileUnlessCovered(dependencies, body) : fileHere(dependencies, body);
}

/**
 * Filed through this board's tracker unless it already has a ticket that covers it: `[200, { key, covered: true }]` for the covering ticket, a 503 when the search failed, a 502 when a ticket that is only alike could not be commented on, and a 400
 * when the tracker cannot search, all filing nothing.
 *
 * @param dependencies what the routes write through
 * @param body the request's checked body
 */
async function fileUnlessCovered(dependencies: TrackerWriteDependencies, body: Body): Promise<Answer> {
  if (dependencies.source.search === undefined) return refuse(400, "this instance's tracker cannot search, so a filing that asks unlessCovered is not filed");
  const covering = await coveringOfFiling(dependencies, body);
  if (covering.state === "covered") return covering.alike === true ? coveredByAlike(dependencies, body, covering.key) : [200, { key: covering.key, covered: true }];
  if (covering.state === "unknown") return refuse(503, "the tracker could not be searched for the title, so nothing was filed: see the board's log for why");
  return fileHere(dependencies, body);
}

/**
 * What the tracker says of the filing `body` asks: a ticket covers it by naming its title, and, for one that says who found it, by a title like it where the tracker takes comments and reads them back, which is what keeps the finding there once.
 *
 * @param dependencies what the routes write through
 * @param body the request's checked body
 */
function coveringOfFiling(dependencies: TrackerWriteDependencies, body: Body): Promise<Covering> {
  const { source, now, recentlyArchived, say = (): void => {} } = dependencies;
  const tracker = { source, at: now(), recentlyArchived };
  const title = (body.title as string).trim();
  const foundBy = body.foundBy as readonly string[] | undefined;
  if (foundBy === undefined || source.comment === undefined || source.readComments === undefined) return coveredBy(tracker, say, title);
  return coveringOf(tracker, say, { title, runKeys: foundBy, heldTitles: [] });
}

/**
 * Keep the text of a finding on the ticket `key`, whose title is like its own, and only then answer that `key` covers it.
 *
 * @param dependencies what the routes write through
 * @param body the request's checked body
 * @param key the ticket
 */
async function coveredByAlike(dependencies: TrackerWriteDependencies, body: Body, key: string): Promise<Answer> {
  const found = { title: (body.title as string).trim(), description: body.description as string, who: whoOf(body).who ?? "" };
  return (await commentRefusal(dependencies.source, key, found)) ?? [200, { key, covered: true }];
}

/**
 * The 502 when `found` could not be written on the ticket `key`, or null once it is there.
 *
 * @param source the tracker's source
 * @param key the ticket
 * @param found the finding, and who found it
 */
async function commentRefusal(source: TicketSource, key: string, found: Found): Promise<Answer | null> {
  try {
    await commentFoundOnce(source, key, found);
    return null;
  } catch (error) {
    return refuse(502, `${key} has a title like this one and could not be commented on, so nothing was filed: ${firstLine(error)}`);
  }
}

/**
 * The clone `body` names and where its repository went, when the board holds it because it moved.
 *
 * @param dependencies what says where a clone's repository went
 * @param body the request's body
 */
function movedRepositoryOf(dependencies: TrackerWriteDependencies, body: Body): MovedClone | undefined {
  const repository = body.repo as string | undefined;
  const moved = repository === undefined ? undefined : dependencies.movedRepo?.(repository);
  return moved === undefined ? undefined : { repo: repository as string, movedTo: moved.movedTo };
}

/**
 * The ticket of a checked `body`, filed through this board's tracker.
 *
 * @param dependencies what the routes write through
 * @param body the request's body
 */
async function fileHere(dependencies: TrackerWriteDependencies, body: Body): Promise<Answer> {
  const { source } = dependencies;
  if (source.createTicket === undefined) return refuse(400, NO_FILING);
  const parent = typeof body.parent === "string" ? body.parent : null;
  const absent = parent === null ? null : await refusalIfMissing(source, parent, "nothing was filed");
  if (absent !== null) return absent;
  return fileWith(dependencies, { title: (body.title as string).trim(), description: body.description as string, priority: (body.priority as Priority | undefined) ?? "none", parent,
    who: await nameOf(source, whoOf(body).who), decision: "filed this ticket through atomaut mcp" });
}

/**
 * The ticket of `body`, for a clone whose repository moved: filed on the board that owns it and answered `[200, { key, url, board, movedTo }]`. Nothing is filed here. A `parent`, a ticket of this board's tracker,
 * is a 409, as is a repository no connection owns; an owning board that could not be reached or refused is a 502.
 *
 * @param dependencies what files on the owning board
 * @param body the request's body
 * @param moved the clone and where its repository went
 */
async function fileOnOwner(dependencies: TrackerWriteDependencies, body: Body, moved: MovedClone)
: Promise<Answer> {
  const { repo, movedTo } = moved;
  const notHere = `${repo} moved to ${movedTo}: this board does not file its tickets`;
  if (typeof body.parent === "string") return refuse(409, `${notHere}, and ${body.parent} is a ticket of this board's tracker: file it without a parent`);
  const answer = await dependencies.fileElsewhere?.(movedTo, { title: (body.title as string).trim(), description: body.description as string,
    priority: (body.priority as Priority | undefined) ?? "none", who: await nameOf(dependencies.source, whoOf(body).who) });
  return elsewhereAnswer(answer, movedTo, notHere);
}

/**
 * The route's answer for what filing on the owning board came to. PURE.
 *
 * @param answer what it came to, undefined for a board that files on no other
 * @param movedTo where the repository went
 * @param notHere the start of a refusal: why this board does not file it
 */
function elsewhereAnswer(answer: OwnerAnswer | undefined, movedTo: string, notHere: string): Answer {
  if (answer !== undefined && "filed" in answer) return [200, { ...answer.filed, movedTo }];
  if (answer !== undefined && "covered" in answer) return [200, { ...answer.covered, movedTo, covered: true }];
  const unowned = answer === undefined || answer.unowned;
  return unowned ? refuse(409, `${notHere}; ${ownerWanted(movedTo)}`) : refuse(502, `${notHere}, and ${answer.refused}`);
}

/** The sentence for a tracker whose plugin cannot file. */
const NO_FILING = "this instance's tracker cannot file tickets (its plugin does not implement createTicket, tracker contract 1.10): nothing was filed";

/**
 * File `filing` through `dependencies`' tracker, the one write behind `file_ticket` and the board's own filings (A11-554): the ticket is created with its Decisions entry in its description, and with the instance's ticket label, which
 * `createTicket` gives it. A refusal for the plan's limit is told to `dependencies.noteRefused`, and a ticket filed to `dependencies.noteFiled`, as the tracker's full report needs (A11-535). Answers `[200, { key, url, team, label, title, heading }]` for the
 * ticket filed, `[400, { error }]` for a tracker that cannot file, and `[502, { error }]` for one that refused.
 */
export async function fileWith(dependencies: TrackerWriteDependencies, filing: TicketFiling): Promise<Answer> {
  const { source } = dependencies;
  if (source.createTicket === undefined) return refuse(400, NO_FILING);
  return (await earlierTicket(source, filing)) ?? createFiled(dependencies, filing);
}

/** The ticket of `filing` created through `dependencies`' tracker, which can create, and dated as they say. */
async function createFiled(dependencies: TrackerWriteDependencies, filing: TicketFiling): Promise<Answer> {
  const { source, now } = dependencies;
  const entered = withDecision(filing.description, { text: filing.decision, who: filing.who, date: dateOf(now()) });
  const { title, priority, parent } = filing;
  try {
    return filedAnswer(dependencies, { ...(await source.createTicket!({ title, description: entered.description, priority, parent })), title }, entered.heading);
  } catch (error) {
    return refusedFiling(dependencies, firstLine(error));
  }
}

/**
 * For a repeat of a filing that may have landed (HEY-272): the answer for the ticket with the same title and description as `filing`, created since it was first asked for, closed ones included, or for a
 * `source` that cannot be searched, which files nothing. Null when the ticket is to be filed.
 */
async function earlierTicket(source: TicketSource, filing: TicketFiling): Promise<Answer | null> {
  const since = repeatedSince();
  if (since === null) return null;
  const unsearched = refuse(502, `the tracker could not be searched for "${filing.title}", so it was not filed again: look for the ticket`);
  return source.search === undefined ? unsearched : filedSince(source, filing, { since, unsearched });
}

/** {@link earlierTicket}'s search of `source` for `filing`: the `unsearched` answer `asked` holds when the search fails, to be tried later. */
async function filedSince(source: TicketSource, filing: TicketFiling, asked: RepeatedFiling): Promise<Answer | null> {
  try {
    return answerFrom(await source.search!(filing.title, { closed: true }), filing, asked);
  } catch {
    retryLater();
    return asked.unsearched;
  }
}

/** What the `tickets` a search found say of `filing`: its own ticket, the `unsearched` answer `asked` holds when one alike is not dated, else null, and it is to be filed. PURE. */
function answerFrom(tickets: readonly Ticket[], filing: TicketFiling, asked: RepeatedFiling): Answer | null {
  const alike = tickets.filter((each) => each.title === filing.title && wordsOf(each.description).startsWith(wordsOf(filing.description)));
  const found = alike.find((each) => isSince(each.createdAt, asked.since));
  if (found !== undefined) return [200, { key: found.key, url: found.url, team: found.team, label: "", title: found.title }];
  return alike.some((each) => each.createdAt === undefined) ? asked.unsearched : null;
}

/** The answer to a ticket the tracker filed, `filed` with its title, under the Decisions `heading`: told to `dependencies`, which ends a report of a full tracker, and with a note when that could not be recorded. */
function filedAnswer(dependencies: TrackerWriteDependencies, filed: TitledTicket, heading: string): Answer {
  const unrecorded = dependencies.noteFiled?.() ?? null;
  return [200, { ...filed, heading, ...(unrecorded !== null && { note: unrecorded }) }];
}

/** The answer to a ticket the tracker refused with `words`: a refusal for its plan's limit is told to `dependencies`, which reports it at once, and the answer says when that could not be recorded. */
function refusedFiling(dependencies: TrackerWriteDependencies, words: string): Answer {
  const unrecorded = LIMIT_REFUSAL.test(words) ? dependencies.noteRefused?.(words) ?? null : null;
  return refuse(502, `the tracker did not file the ticket: ${words}${unrecorded === null ? "" : `; ${unrecorded}`}`);
}

/**
 * Why a new ticket's fields are refused, or null. PURE.
 * @param body the request's body
 */
function ticketRefusal(body: Body): string | null {
  if (!isLine(body.title)) return `title must be one line of at most ${TITLE_CHARS} characters`;
  if (typeof body.description !== "string" || body.description.length > TEXT_CHARS) return `description must be text of at most ${TEXT_CHARS} characters`;
  if (body.priority !== undefined && !(PRIORITIES as readonly unknown[]).includes(body.priority)) return `priority must be one of ${PRIORITIES.join(", ")}`;
  if (!isKeyOrNone(body.parent)) return "parent must be a ticket's key, such as A11-475";
  if (body.unlessCovered !== undefined && typeof body.unlessCovered !== "boolean") return "unlessCovered must be true or false";
  if (!isKeyListOrNone(body.foundBy)) return "foundBy must be a list of tickets' keys, such as A11-475";
  if (!isCloneKeyOrNone(body.repo)) return "repo must be a clone key, such as agent-org";
  return null;
}
