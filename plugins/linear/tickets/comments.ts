/**
 * A ticket's comments and claims: the comments the board reads of a ticket's thread, its claim comments, and the comments it posts to a ticket.
 */
import { randomUUID } from "node:crypto";

import type { TicketComment, TicketComments } from "../../../src/plugins/contracts/tracker-records.types.ts";
import { createOnce, eachIssue, issue, markedIfMissing, noSuchTicket, PAGE, query } from "../calls/graphql-requests.ts";
import type { Client } from "../index.types.ts";
import type { Archivable, Claims, CommentCreateAnswer, CommentCreation, CommentLookup, CommentPage, CommentsCursor, IssueCommentsAnswer, IssueUnarchiveAnswer, IssueWithComments, ReadTicket, TicketRef } from "./comments.types.ts";

/** The words a claim comment starts with: `atomaut: claimed by <claimant>`. The tracker is asked only for comments that start with them. */
const CLAIM_PREFIX = "atomaut: claimed by ";

/** A ticket's claim comments with their times: Linear's first page of 50, which a ticket comes nowhere near, since a claim is written only when the claimant changes. */
const CLAIMS = `comments(first: 50, filter: { body: { startsWith: ${JSON.stringify(CLAIM_PREFIX)} } }) { nodes { body createdAt } }`;

/** What tells whether a ticket must be taken out of the archive before a comment is posted on it. */
const ARCHIVE = "archivedAt trashed state { type }";

/** The state types of a ticket that is at work or waits for it. */
const OPEN_TYPES: ReadonlySet<string> = new Set(["triage", "backlog", "unstarted", "started"]);

/** A page of a ticket's comments, each with whoever wrote it: a person of the workspace, a person outside it whose comment an integration synced, or the integration itself. */
const COMMENT_FIELDS = "nodes { body createdAt user { name } externalUser { name } botActor { name } } pageInfo { hasNextPage endCursor }";
/** The most pages of comments read for one ticket: a thread past them is answered as incomplete, and the brief says so. */
const COMMENT_PAGES = 10;

/** Who wrote a comment, as the brief names them. PURE.
 * @param comment the comment, as Linear answers it
 * @param comment.user the person of the workspace who wrote it, if any
 * @param comment.externalUser the person outside the workspace whose comment an integration synced, if any
 * @param comment.botActor the integration that wrote it, if any
 */
const authorOf = ({ user, externalUser, botActor }: CommentPage["nodes"][number]): string =>
  user?.name ?? (externalUser === null ? null : `${externalUser.name} (outside the workspace)`) ?? (botActor?.name ? `${botActor.name} (integration)` : "an unnamed integration");

/** A page's comments the person or an integration wrote: the board's claim records are left out. PURE.
 * @param page the page of comments, as Linear answers it
 */
const commentsOfPage = (page: CommentPage): TicketComment[] =>
  page.nodes.filter(({ body }) => !body.startsWith(CLAIM_PREFIX)).map((node) => ({ author: authorOf(node), createdAt: node.createdAt, body: node.body }));

/** Every comment on the ticket, a page at a time, at most {@link COMMENT_PAGES} pages. Throws for a ticket Linear has none of.
 * @param client the Linear client
 * @param identifier the ticket's key
 */
export async function commentsOn(client: Client, identifier: string): Promise<TicketComments> {
  const found = await issue<IssueWithComments>(client, identifier, `id comments(first: ${PAGE}) { ${COMMENT_FIELDS} }`);
  if (found === null) throw noSuchTicket(identifier);
  const comments = commentsOfPage(found.comments);
  let { pageInfo } = found.comments;
  for (let pages = 1; pageInfo.hasNextPage && pages < COMMENT_PAGES; pages += 1) {
    pageInfo = await collectComments(client, { id: found.id, identifier, after: pageInfo.endCursor }, comments);
  }
  return { comments, complete: !pageInfo.hasNextPage };
}

/** Reads with `client` the page of the `ticket`'s comments after its cursor, adds them to `comments`, and answers where that page ends. Throws when the ticket is gone.
 * @param client the Linear client
 * @param ticket the ticket's id, key and the cursor of the page to read
 * @param comments the list the page's comments are added to
 */
async function collectComments(client: Client, ticket: CommentsCursor, comments: TicketComment[]): Promise<CommentPage["pageInfo"]> {
  const { issue: next }: IssueCommentsAnswer = await query(client,
    `query($id: String!, $after: String) { issue(id: $id) { comments(first: ${PAGE}, after: $after) { ${COMMENT_FIELDS} } } }`, { id: ticket.id, after: ticket.after });
  if (next === null) throw new Error(`${ticket.identifier} was gone from Linear while its comments were read`);
  comments.push(...commentsOfPage(next.comments));
  return next.comments.pageInfo;
}

export async function claimsOf(client: Client, keys: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const found = await eachIssue<Claims>(client, keys, CLAIMS);
  return new Map([...found].flatMap(([key, node]) => {
    const claimant = latestClaimant(node);
    return claimant === undefined ? [] : [[key, claimant] as const];
  }));
}

/**
 * The claimant the latest claim comment names, or undefined when the ticket has none. The latest is found by its time, not by the order Linear lists them in, and a
 * comment that starts with the words but names no claimant is no claim. PURE.
 * @param claims the ticket's claim comments, as Linear answers them
 * @param claims.comments the ticket's comments, each with its body and time
 */
export function latestClaimant({ comments }: Claims): string | undefined {
  const named = comments.nodes.flatMap(({ body, createdAt }) => {
    const claimant = body.startsWith(CLAIM_PREFIX) ? body.slice(CLAIM_PREFIX.length).trim() : "";
    return claimant === "" || /\s/.test(claimant) ? [] : { claimant, at: Date.parse(createdAt) };
  });
  return named.toSorted((a, b) => b.at - a.at)[0]?.claimant;
}

/** Record that `claimant` holds the ticket, unless its latest claim already names them, so nine steps of one ticket make one comment.
 * @param client the Linear client
 * @param identifier the ticket's key
 * @param claimant the name of the claimant
 */
export async function claimTicket(client: Client, identifier: string, claimant: string): Promise<void> {
  const found = await issue<Archivable & Claims>(client, identifier, `id ${ARCHIVE} ${CLAIMS}`);
  if (found === null) throw noSuchTicket(identifier);
  if (latestClaimant(found) === claimant) return;
  await unarchiveOpen(client, identifier, found);
  await postComment(client, { identifier, id: found.id }, `${CLAIM_PREFIX}${claimant}`);
}

/** Post, through `client`, `body` as a comment on the ticket `id`, which is named `identifier` for the error that says so. The comment has an id of its own, so it is posted once however often the call is tried.
 * @param client the Linear client
 * @param ticket the ticket's key and id
 * @param ticket.identifier the ticket's key, for the error
 * @param ticket.id the ticket's id
 * @param body the comment's text
 */
export async function postComment(client: Client, { identifier, id }: TicketRef, body: string): Promise<void> {
  const comment = randomUUID();
  const posted = await createCommentOnce(client, { comment, issueId: id, body });
  if (posted === null) throw new Error(`Linear did not post a comment on ${identifier}`);
}

/** Asks through `client` once for the comment `comment` on the ticket `issueId`, answering true when Linear posted it and null when it did not, and says a missing ticket as `identifier`.
 * @param client the Linear client
 * @param creation the comment to post
 * @param creation.comment the comment's id
 * @param creation.issueId the ticket's id
 * @param creation.body the comment's text
  */
async function createCommentOnce(client: Client, { comment, issueId, body }: CommentCreation): Promise<true | null> {
  try {
    return await createOnce(client, {
      text: "mutation($id: String!, $issueId: String!, $body: String!) { commentCreate(input: { id: $id, issueId: $issueId, body: $body }) { success } }",
      variables: { id: comment, issueId, body },
      made: (data) => ((data as CommentCreateAnswer).commentCreate.success ? true : null),
      find: () => commentExists(client, comment),
    });
  } catch (error: unknown) {
    throw markedIfMissing(error);
  }
}

/** Whether Linear has the comment `comment`, answering true when it does and null when it does not.
 * @param client the Linear client
 * @param comment the comment's id
 */
async function commentExists(client: Client, comment: string): Promise<true | null> {
  const { comment: found } = await query<CommentLookup>(client, "query($id: String!) { comment(id: $id) { id } }", { id: comment });
  return found === null ? null : true;
}

/** Post `body` on the ticket `identifier`, in whatever state it is in.
 * @param client the Linear client
 * @param identifier the ticket's key
 * @param body the comment's text
 */
export async function commentOn(client: Client, identifier: string, body: string): Promise<void> {
  const found = await issue<Archivable>(client, identifier, `id ${ARCHIVE}`);
  if (found === null) throw noSuchTicket(identifier);
  await unarchiveOpen(client, identifier, found);
  await postOnRead(client, { identifier, found }, body);
}

/** Post `body` on the ticket as it was read: a refusal for a ticket left in the archive says it is archived, not missing.
 * @param client the Linear client
 * @param ticket the ticket's key and what was read of it
 * @param ticket.identifier the ticket's key
 * @param ticket.found the ticket as read
 * @param body the comment's text
 */
async function postOnRead(client: Client, { identifier, found }: ReadTicket, body: string): Promise<void> {
  try {
    await postComment(client, { identifier, id: found.id }, body);
  } catch (error: unknown) {
    throw isLeftInArchive(found) ? markedArchivedNotMissing(error) : error;
  }
}

/** Whether the ticket stays in the archive while it is written on: archived, not deleted (`trashed`), and closed. PURE.
 * @param found the ticket as read, with whether it is archived and its state
 * @param found.archivedAt when it was archived, or null
 * @param found.trashed whether it is deleted
 * @param found.state its state
 */
const isLeftInArchive = ({ archivedAt, trashed, state }: Archivable): boolean => Boolean(archivedAt) && !trashed && !OPEN_TYPES.has(state?.type ?? "");

/** `error`, with the marker of a missing ticket turned into that of an archived one: Linear says `Entity not found` for a comment on an archived ticket, which was just read and is there.
 * @param error the thing that was thrown
 */
function markedArchivedNotMissing(error: unknown): unknown {
  if (!Error.isError(error) || !("ticketMissing" in error)) return error;
  return Object.assign(error, { ticketMissing: false as const, ticketArchived: true as const });
}

/**
 * Take a ticket that is open and archived out of the archive (A11-345). Linear refuses a comment on an archived ticket with `Entity not found`, so a ticket the board reopened after archiving it could be
 * neither told why nor claimed, and after three refusals counted as gone. A closed ticket stays archived: the archive keeps it out of the plan's issue limit. So does a deleted one, which Linear also reads as
 * archived (`trashed`): taking it out would undo a person's delete.
 * @param client the Linear client
 * @param identifier the ticket's key, for the error
 * @param found the ticket as read, with whether it is archived and its state
 */
async function unarchiveOpen(client: Client, identifier: string, found: Archivable): Promise<void> {
  const { id, archivedAt, trashed } = found;
  if (!archivedAt || trashed || isLeftInArchive(found)) return;
  const { issueUnarchive }: IssueUnarchiveAnswer = await query<IssueUnarchiveAnswer>(client, "mutation($id: String!) { issueUnarchive(id: $id) { success } }", { id });
  if (!issueUnarchive.success) throw new Error(`Linear did not unarchive ${identifier}`);
}
