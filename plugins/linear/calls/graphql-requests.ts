/**
 * The requests the board makes to Linear: a query, a create made once, a ticket read by its key, the batched reads, and the move of a ticket's state.
 */
import type { TicketMissing } from "../../../src/plugins/contracts/tracker-records.types.ts";
import type { Client, Operation } from "../index.types.ts";
import type { Create } from "../tickets/tracker-writes.types.ts";
import { answered, post } from "./call-send.ts";
import type { BatchRead, CreateAttempt, GraphQLAnswer, IssueMove, IssuesNodes, IssueStateChange, IssueUpdateAnswer, Nodes } from "./graphql-requests.types.ts";

/** A tracker key, split into its team and number. */
export const TICKET_KEY = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/;
export const PAGE = 100;

/** Keys read in one batched request: each is an aliased query, and a long query text is one Linear may refuse. */
const STATE_BATCH = 25;

export const query = <T>(client: Client, text: string, variables: Record<string, unknown>): Promise<T> => operate<T>(client, { text, variables });

/**
 * The data of the `operation`'s answer from Linear, asked through `client`. THROWS what Linear answered when it is not data.
 * @param client the Linear client to ask
 * @param operation the GraphQL operation to post
 */
async function operate<T>(client: Client, operation: Operation): Promise<T> {
  const response = await post(client, operation);
  const body = await answerBody<T>(response);
  if (body === null || !response.ok || body.errors?.length) {
    throw markedIfArchived(answered(`Linear answered ${response.status}: ${body?.errors?.map((error) => error.message).join("; ") ?? "no JSON"}`, response.status));
  }
  return body.data as T;
}

/** Linear's whole answer when the only thing wrong with a write is that its ticket is archived. */
const ISSUE_ARCHIVED = /^Linear answered \d+: issue archived$/i;

/** `error`, marked `TicketArchived` when it is Linear's refusal of a write because its ticket is archived, and nothing else is wrong with it. Every mutation is refused here, so each carries the marker.
 * @param error the refusal
 */
const markedIfArchived = (error: Error): Error => (ISSUE_ARCHIVED.test(error.message) ? Object.assign(error, { ticketArchived: true as const }) : error);

/** The body of `response` as Linear's JSON answer, or null when it is not JSON. PURE-ish: reads the body once.
 * @param response the answer to read
 */
async function answerBody<T>(response: Response): Promise<GraphQLAnswer<T> | null> {
  try {
    return await response.json() as GraphQLAnswer<T> | null;
  } catch {
    return null;
  }
}

/**
 * Run through `client` a create whose input names its own id -- the mutation `text` with its `variables`, what its answer `made`, and how to `find` the thing by that id -- and answer what it made, or null when Linear did not make it. An attempt that got no answer may have been applied, so a create that then ends in any w
 * success, the same id refused as taken included, asks for the thing by that id: found, the create succeeded. A lookup that fails leaves the create's own end.
 * @param client the Linear client to ask
 * @param creation the create to run
 * @param creation.text the mutation text
 * @param creation.variables its variables
 * @param creation.made turns the answer into what was made, or null
 * @param creation.find looks the thing up by its id
 */
export async function createOnce<T>(client: Client, { text, variables, made, find }: Create<T>): Promise<T | null> {
  const attempt = await attemptCreate(client, { text, variables, made, find });
  if ("error" in attempt) return orThrow(await lookupIfLost(attempt, find), attempt.error);
  return attempt.made ?? lookupIfLost(attempt, find);
}

/** Runs the create once, answering what it made or the error it threw, and whether Linear did not answer it.
 * @param client the Linear client to ask
 * @param creation the create to run
 * @param creation.text the mutation text
 * @param creation.variables its variables
 * @param creation.made turns the answer into what was made, or null
 */
async function attemptCreate<T>(client: Client, { text, variables, made }: Create<T>): Promise<CreateAttempt<T>> {
  let isLost = false;
  try {
    const answer = made(await operate(client, { text, variables, unanswered: () => { isLost = true; } }));
    return { isLost, made: answer };
  } catch (error: unknown) {
    return { isLost, error };
  }
}

/** The thing a create's lookup found, when the create was lost, or null.
 * @param attempt the attempt at the create
 * @param find looks the thing up by its id
 */
async function lookupIfLost<T>(attempt: CreateAttempt<T>, find: Create<T>["find"]): Promise<T | null> {
  return attempt.isLost ? findOrNull(find) : null;
}

/** What `find` finds, or null when the lookup fails.
 * @param find looks the thing up by its id
 */
async function findOrNull<T>(find: Create<T>["find"]): Promise<T | null> {
  try {
    return await find();
  } catch {
    return null;
  }
}

/**
 * `found`, or a throw of `error` when nothing was.
 * @param found what the lookup found, or null
 * @param error the error to throw when nothing was found
 */
function orThrow<T>(found: T | null, error: unknown): T {
  if (found === null) throw error;
  return found;
}

/**
 * One ticket's `fields`, or `null` for a string that is no key or a key that matches no ticket, archived ones included. It reads by team and number, so a missing
 * ticket is an empty list: nothing hangs on the wording of an error.
 * @param client the Linear client to ask
 * @param identifier the ticket's key
 * @param fields the fields to read of the ticket
 */
export async function issue<T>(client: Client, identifier: string, fields: string): Promise<T | null> {
  const parts = TICKET_KEY.exec(identifier);
  if (parts === null) return null;
  const data: IssuesNodes<T> = await query(client,
    `query($team: String!, $number: Float!) { issues(first: 1, includeArchived: true, filter: { team: { key: { eq: $team } }, number: { eq: $number } }) { nodes { ${fields} } } }`,
    { team: parts[1].toUpperCase(), number: Number(parts[2]) });
  return data.issues.nodes[0] ?? null;
}

/** `message` as an error that says the ticket does not exist, which the board reads as data (`TicketMissing`).
 * @param message the text of the error
 */
const missingTicket = (message: string): TicketMissing => Object.assign(new Error(message), { ticketMissing: true as const });

/** The error of a by-key lookup of `identifier` that found nothing.
 * @param identifier the ticket's key
 */
export const noSuchTicket = (identifier: string): TicketMissing => missingTicket(noMatchFor(identifier));

/** Linear's refusal of a write whose ticket it does not have. A refusal that names another kind of record, such as a workflow state, is not one. */
const ENTITY_NOT_FOUND = /Entity not found(?!:)|Entity not found: Issue\b/;

/** `error`, marked as a missing ticket when it is Linear's refusal of a write for want of the ticket.
 * @param error the thing that was thrown
 */
export const markedIfMissing = (error: unknown): unknown => (Error.isError(error) && ENTITY_NOT_FOUND.test(error.message) ? Object.assign(error, { ticketMissing: true as const }) : error);

/**
 * What a by-key lookup that found nothing says: the filter it asked with, so a lookup that is wrong shows as the lookup and is not told as a ticket that does not exist.
 * Archived tickets are part of the filter: Linear leaves them out of `issues` unless asked, and a closed ticket is archived after a while.
 * @param identifier the key the lookup asked for
 */
export function noMatchFor(identifier: string): string {
  const parts = TICKET_KEY.exec(identifier);
  const filter = parts === null ? `${identifier} is not a ticket key` : `team key ${parts[1].toUpperCase()}, number ${Number(parts[2])}, archived tickets included`;
  return `Linear matched no ticket for ${identifier} (filter: ${filter})`;
}

/**
 * Set the ticket `id` to the state `stateId`, which is named `state` for the error that says so.
 * Linear can answer a mutation it did not carry out with success false and no error, so the answer is read, not assumed.
 * @param client the Linear client to ask
 * @param move the ticket and the state to set it to
 * @param move.identifier the ticket's key, for the error
 * @param move.id the ticket's id
 * @param move.stateId the id of the state to move to
 * @param move.state the name of that state, for the error
 */
export async function setState(client: Client, { identifier, id, stateId, state }: IssueMove): Promise<void> {
  const { issueUpdate } = await updateState(client, { id, stateId });
  if (!issueUpdate.success) throw new Error(`Linear did not move ${identifier} to ${state}`);
}

/** Asks through `client` for the move of ticket `id` to `stateId`, answering what Linear said. THROWS when Linear refuses.
 * @param client the Linear client
 * @param move the ticket and the state to move it to
 * @param move.id the ticket's id
 * @param move.stateId the id of the state
 */
async function updateState(client: Client, { id, stateId }: IssueStateChange): Promise<IssueUpdateAnswer> {
  try {
    return await query<IssueUpdateAnswer>(client,
      "mutation($id: String!, $stateId: String!) { issueUpdate(id: $id, input: { stateId: $stateId }) { success } }", { id, stateId });
  } catch (error: unknown) {
    throw markedIfMissing(error);
  }
}

/** `fields` of each ticket `keys` names, by key, in one request per batch, each key an aliased read by team and number as `issue` does it.
 * @param client the Linear client
 * @param keys the keys of the tickets to read
 * @param fields the fields to read of each ticket
 */
export async function eachIssue<T>(client: Client, keys: readonly string[], fields: string): Promise<Map<string, T>> {
  const found = new Map<string, T>();
  const parsed = keys.map((key) => [key, TICKET_KEY.exec(key)] as const).filter((pair): pair is readonly [string, RegExpExecArray] => pair[1] !== null);
  for (let start = 0; start < parsed.length; start += STATE_BATCH) await collectIssues(client, { batch: parsed.slice(start, start + STATE_BATCH), fields }, found);
  return found;
}

/** Reads with `client` the `fields` of every ticket of the `batch` in one request, and puts each one Linear has into `found` under its key.
 * @param client the Linear client
 * @param asked the batch of keys to read, and the fields to read of each
 * @param asked.batch the keys with their parsed team and number
 * @param asked.fields the fields to read of each ticket
 * @param found the map each ticket is put into under its key
 */
async function collectIssues<T>(client: Client, { batch, fields }: BatchRead, found: Map<string, T>): Promise<void> {
  const parameters = batch.map((_, slot) => `$t${slot}: String!, $n${slot}: Float!`).join(", ");
  const reads = batch.map((_, slot) => `k${slot}: issues(first: 1, includeArchived: true, filter: { team: { key: { eq: $t${slot} } }, number: { eq: $n${slot} } }) { nodes { ${fields} } }`).join(" ");
  const variables = Object.fromEntries(batch.flatMap(([, parts], slot) => [[`t${slot}`, parts[1].toUpperCase()], [`n${slot}`, Number(parts[2])]]));
  const data: Record<string, Nodes<T>> = await query(client, `query(${parameters}) { ${reads} }`, variables);
  for (const [slot, [key]] of batch.entries()) {
    const [node] = data[`k${slot}`]?.nodes ?? [];
    if (node !== undefined) found.set(key, node);
  }
}
