// @ts-check
/** module: relating and unrelating two tickets (`/link` and `/unlink`) */
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { LinkKind } from "../../../plugins/contracts/tracker-records.ts";
import { LINK_KINDS } from "../../../plugins/contracts/tracker-records.ts";
import { hasFeatures } from "../../../plugins/has-features.ts";
import { LINK_MARK, UNLINK_MARK } from "../../decisions/decisions-change.ts";
import { isTicketArchived } from "../../missing-tickets/archived.ts";
import type { LinkWrite } from "../../queue/waits/queue-start-reads.types.ts";
import type { Answer, Body } from "../index.types.ts";
import type { RelatingDependencies, RelationChange, RelationPair, RelationTarget, RelationWords, TrackerWriteDependencies, UnlinkingDependencies } from "../tracker-write-route.types.ts";
import { decidedThen } from "./decided-write.ts";
import { refusalIfMissing } from "./missing-ticket.ts";
import { commonRefusal, isText, REASON_CHARS, refuse, TICKET_KEY, whoOf } from "./request-checks.ts";

/** How a relation reads in a Decisions entry and an answer. */
export const LINK_WORDS: Readonly<Record<LinkKind, string>> = { blocks: "blocks", related: "is related to", duplicate: "is a duplicate of" };

/**
 * `POST /api/tracker/<KEY>/unlink` with `body` `{ other, kind, reason, who?, confirm }` (A11-507): the removal recorded in `key`'s Decisions ({@link relationEntry}) through `dependencies`, then the
 * relation removed through its source. A relation the tracker does not have answers `removed: false`, with the decision still recorded.
 */
export async function unlinkTickets(dependencies: TrackerWriteDependencies, key: string, body: Body): Promise<Answer> {
  const refusal = relationRefusal(body, `removing a relation of ${key}`);
  if (refusal !== null) return refuse(400, refusal);
  const { source } = dependencies;
  if (!hasFeatures(source, "unlink")) return refuse(400, `this instance's tracker cannot remove a relation: nothing was recorded or removed on ${key}`);
  const { other, kind } = body as RelationTarget;
  const unchecked = await relationOtherRefusal(source, { key, other }, "nothing was recorded or removed");
  if (unchecked !== null) return unchecked;
  const said = `${key} ${LINK_WORDS[kind]} ${other}`;
  return decidedThen({ dependencies, key, decision: { text: relationEntry(kind, { marked: `${UNLINK_MARK} ${said}`, plain: `Removed the relation: ${said}` }, body), ...whoOf(body) },
    act: () => removeRelation({ ...dependencies, source }, { key, other, kind }), refused: `did not remove the relation: ${said}` });
}

/** The tracker's answer to the removal of `relation` through `dependencies`, then, for a `blocks` relation, the board told that `relation.key` no longer blocks `relation.other` (HEY-248) and to read `relation.other`'s blockers again (HEY-588), also when the tracker answered `removed: false`. */
async function removeRelation(dependencies: UnlinkingDependencies, relation: RelationChange): Promise<Record<string, unknown>> {
  const { key, other, kind } = relation;
  const answered = await dependencies.source.unlink(key, other, kind);
  if (kind !== "blocks") return { other, kind, ...answered };
  dependencies.unlinked?.(key, other);
  return { other, kind, ...answered, ...(await unreadAfter(dependencies, { blocker: key, waiter: other, made: false })) };
}

/** What a route's answer adds once the board was told of the link `write` through `dependencies`: `blockersUnread` when the blockers could not be read again, else nothing. */
async function unreadAfter(dependencies: TrackerWriteDependencies, write: LinkWrite): Promise<Record<string, unknown>> {
  const unread = await dependencies.linkWritten?.(write) ?? null;
  return unread === null ? {} : { blockersUnread: unread };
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
export async function linkTickets(dependencies: TrackerWriteDependencies, key: string, body: Body): Promise<Answer> {
  const refusal = relationRefusal(body, `linking ${key}`);
  if (refusal !== null) return refuse(400, refusal);
  const { source } = dependencies;
  if (!hasFeatures(source, "link")) return refuse(400, `this instance's tracker cannot relate tickets: nothing was recorded or linked on ${key}`);
  const { other, kind } = body as RelationTarget;
  const absent = await relationOtherRefusal(source, { key, other }, "nothing was recorded or linked");
  if (absent !== null) return absent;
  const said = `${key} ${LINK_WORDS[kind]} ${other}`;
  return decidedThen({ dependencies, key, decision: { text: relationEntry(kind, { marked: `${LINK_MARK} ${said}`, plain: said }, body), ...whoOf(body) }, act: () => addRelation({ ...dependencies, source }, { key, other, kind }), refused: `did not record that ${said}` });
}

/** The answer of `dependencies`' tracker to the making of `relation`, then, for a `blocks` relation, the board told to read the blocked ticket's blockers again. One of an archived ticket is not made, and answers `added: false, archived: true`: the Decisions entry already names the other ticket (HEY-555).
 * @param dependencies what the routes write through
 * @param relation the relation to make
 * @param relation.key the ticket it is made on
 * @param relation.other the other ticket
 * @param relation.kind the kind of relation
 */
async function addRelation(dependencies: RelatingDependencies, { key, other, kind }: RelationChange): Promise<Record<string, unknown>> {
  try {
    const answered = await dependencies.source.link(key, other, kind);
    return { other, kind, ...answered, ...(kind === "blocks" && await unreadAfter(dependencies, { blocker: key, waiter: other, made: true })) };
  } catch (error) {
    if (!isTicketArchived(error)) throw error;
    return { other, kind, added: false, archived: true };
  }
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
