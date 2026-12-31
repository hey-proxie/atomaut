/** `dismiss`: take a finished run, or a failed new-ticket request, off the board. */
import { readEntry, readQueue } from "../board/board-reads.ts";
import type { QueueRead } from "../board/board-reads.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, keyArgument, objectSchema } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import { actionTool, DESTROYS, refused } from "./action-tool.ts";
import type { ActionDependencies } from "./action-tool.types.ts";
import { openPullRefusal, takenOff } from "./taken-off.ts";

const DISMISS_INPUT = objectSchema({ key: { type: "string", description: "a ticket's key, such as A11-467, or a new-ticket request's id" },
  requests: { type: "array", items: { type: "string" }, minItems: 1, description: "new-ticket request ids to dismiss together, instead of key" }, confirm: CONFIRM_SCHEMA }, ["confirm"]);

/** A new-ticket request's id: `w`, a time in base 36, and what tells a retry or a second one apart. A tracker's key can read so too, so the queue is asked. */
const REQUEST_ID = /^w[a-z0-9]{3,}(?:-[a-z0-9]+)*$/;

export function dismissTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "dismiss", title: "Dismiss a finished run", annotations: DESTROYS, inputSchema: DISMISS_INPUT,
    description: "Take a finished run off the board, as the card's Dismiss does: its ticket is put back where the board found it and a parked workspace is closed; the ticket, branch and pull requests stay. "
      + "key takes a ticket's key or a new-ticket request's id, and requests a list of request ids, to clear request-failed items. Needs confirm: true, and is refused while the ticket has an open pull request, one only the code host knows of too, or when the code host cannot be asked." }, (toolArguments) => dismiss(dependencies, toolArguments));
}

/**
 * `dismiss(key, confirm)`: take a finished run off the board, as the card's Dismiss does; refused while its ticket has an open pull request, which the run is the board's way to answer, and for a run that is not finished.
 * The record is read here; the board is asked to read the code host too, since a crash may have emptied the record (`refuseOpenPull`).
 *
 * @param dependencies the board
 * @param toolArguments the call's arguments
 */
async function dismiss(dependencies: ActionDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const requests = await requestIds(dependencies, toolArguments);
  if (requests !== null) return dismissRequests(dependencies, toolArguments, requests);
  const key = keyArgument(toolArguments);
  const unconfirmed = confirmRefusal(toolArguments, `dismissing ${key}`);
  if (unconfirmed !== null) return unconfirmed;
  const { entry } = await readEntry(dependencies.board, key);
  const open = openPullRefusal(entry, "dismissing", "close or merge it first");
  if (open !== null) return open;
  if (entry.phase !== "finished") return refused(`refused: ${key} is ${entry.phase}, not finished: use remove for a queued run, or stop a running one first`);
  return takenOff(dependencies, entry, { verb: "dismiss", body: { refuseOpenPull: true } });
}

/**
 * The new-ticket request ids `dismiss` was given, or null when it names a ticket: a `key` that reads as a request id is one only when the queue holds no ticket by it, since a tracker's key may read so too. THROWS for a
 * `requests` that is not a list of ids, or one given beside `key`.
 * @param dependencies the board
 * @param toolArguments the call's arguments
 * @param toolArguments.key the ticket's key or one request's id
 * @param toolArguments.requests the requests' ids
 */
async function requestIds(dependencies: ActionDependencies, { key, requests }: Arguments): Promise<readonly string[] | null> {
  if (requests === undefined) return keyAsRequest(dependencies, key);
  if (key !== undefined) throw new Error("give key or requests, not both");
  if (!Array.isArray(requests) || requests.length === 0 || !requests.every((id): id is string => typeof id === "string" && /^[A-Za-z0-9_-]+$/.test(id))) throw new Error("requests must be a list of new-ticket request ids");
  return [...new Set(requests)];
}

/**
 * The `key` as a new-ticket request's id, when it reads as one and the queue holds no ticket by it; null otherwise.
 * @param dependencies the board
 * @param key the `key` argument
 */
async function keyAsRequest(dependencies: ActionDependencies, key: unknown): Promise<readonly string[] | null> {
  if (typeof key !== "string" || !REQUEST_ID.test(key)) return null;
  return isListedBy(await readQueue(dependencies.board), key) ? null : [key];
}

/** Whether `queue` holds a ticket by `key`. PURE. */
const isListedBy = (queue: QueueRead, key: string): boolean => queue.entries.some(({ ticket }) => ticket.key === key);

/**
 * Dismiss each of the new-ticket requests, and say which went and why each other did not, in the board's own words.
 * @param dependencies the board
 * @param toolArguments the call's arguments
 * @param ids the requests' ids
 */
async function dismissRequests(dependencies: ActionDependencies, toolArguments: Arguments, ids: readonly string[]): Promise<ToolAnswer> {
  const unconfirmed = confirmRefusal(toolArguments, `dismissing ${ids.join(", ")}`);
  if (unconfirmed !== null) return unconfirmed;
  const failures: (string | null)[] = [];
  for (const id of ids) failures.push(await dismissalFailure(dependencies, id));
  return dismissedAnswer(ids.filter((_, index) => failures[index] === null), failures.filter((failure): failure is string => failure !== null));
}

/**
 * Null when the board dismissed the request, else its id with the board's words.
 * @param dependencies the board
 * @param id the request's id
 */
async function dismissalFailure(dependencies: ActionDependencies, id: string): Promise<string | null> {
  try {
    await dependencies.board.send(`/api/writer/${encodeURIComponent(id)}/dismiss`, {});
    return null;
  } catch (error) {
    return `${id}: ${(error as Error).message}`;
  }
}

/**
 * What `dismiss` says of the requests that went and those that did not. PURE.
 * @param gone the ids dismissed
 * @param kept each other with why
 */
function dismissedAnswer(gone: readonly string[], kept: readonly string[]): ToolAnswer {
  const text = [...(gone.length === 0 ? [] : [`dismissed ${gone.join(", ")}`]), ...(kept.length === 0 ? [] : [`not dismissed: ${kept.join("; ")}`])].join(". ");
  return kept.length === 0 ? { text } : refused(text);
}
