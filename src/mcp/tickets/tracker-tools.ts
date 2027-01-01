// @ts-check
import { LINK_KINDS, PRIORITIES } from "../../plugins/contracts/tracker-records.ts";
import { LINK_WORDS } from "../../ticket-mode/board-routes/tracker-write-route/relations.ts";
import type { BlockersUnread } from "../../ticket-mode/queue/waits/queue-start-reads.types.ts";
import { retryTime } from "../../ticket-mode/queue/waits/start-reads.ts";
import { actionTool } from "../action-tools/action-tool.ts";
import { oneLine } from "../cap.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, KEY_SCHEMA, keyArgument, objectSchema, optionalText, textArgument, WHO_SCHEMA } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import { FINDINGS_SCHEMA, findingsArgument, takenWords } from "../tool-findings.ts";
import type { TakenAnswer } from "../tool-findings.types.ts";
import type { ChoiceSpec, Filed, FiledOnOwner, Linked, Moved, TrackerToolDependencies, Unlinked } from "./tracker-tools.types.ts";

/** How long a filing that names a repository may take: the board may send it on to another board, which the usual limit would give up on while it files. */
const ELSEWHERE_MS = 90_000;

/** The writes change the tracker, which is outside the board; `set_state` can cancel a ticket and `unlink` removes a relation, so each is marked destructive. */
const WRITES_TRACKER = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;
const DESTRUCTIVE_WRITE = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;

const OTHER_SCHEMA = { ...KEY_SCHEMA, description: "the other ticket's key" } as const;
const KIND_SCHEMA = { type: "string", enum: [...LINK_KINDS], description: "blocks: key blocks other; related; duplicate: key is a duplicate of other" } as const;
const REASON_SCHEMA = { type: "string", description: "why, in the person's words: recorded in the ticket's Decisions before the write (at most 4000 characters)" } as const;

/**
 * `body` with `who` when the call gave one.
 * @param arguments_ the tool arguments, whose `who` is read
 * @param body the request body the `who` is added to
 */
const withWho = (arguments_: Arguments, body: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> => {
  const who = optionalText(arguments_, "who");
  return who === undefined ? body : { ...body, who };
};

/** The tracker path of `key`'s write `verb`. */
const pathOf = (key: string, verb: string): string => `/api/tracker/${encodeURIComponent(key)}/${verb}`;

/**
 * The tracker tools, over `dependencies`. Each write goes through the board's tracker adapter, since atomaut is tracker-agnostic and this server holds no tracker key, and the route checks `confirm: true` again.
 * A run never reaches these tools, since the server refuses to start under `ATOMAUT_TICKET` and the hook refuses them.
 * @param dependencies the board the writes are sent to
 */
export function trackerTools(dependencies: TrackerToolDependencies): Tool[] {
  return [
    fileTicketTool(dependencies),
    commentTool(dependencies),
    setStateTool(dependencies),
    linkTool(dependencies),
    unlinkTool(dependencies),
  ];
}

function fileTicketTool(dependencies: TrackerToolDependencies): Tool {
  return actionTool({ name: "file_ticket", title: "File a ticket", annotations: WRITES_TRACKER,
    inputSchema: objectSchema({ title: { type: "string", description: "the ticket's title, one line of at most 200 characters" }, description: { type: "string", description: "the ticket's description, in markdown; may be left out with findings" }, findings: FINDINGS_SCHEMA,
      priority: { type: "string", enum: [...PRIORITIES], description: "the ticket's priority; none when left out" }, parent: { ...KEY_SCHEMA, description: "the key of the ticket this one is part of, such as A11-475" },
      repo: { type: "string", description: "the clone key of the repository the ticket is for, such as atomaut: give it when you know it, so a ticket for a repository that moved is not filed on this board" },
      who: WHO_SCHEMA, confirm: CONFIRM_SCHEMA }, ["title", "confirm"]),
    description: "File a ticket in the tracker through the board's tracker adapter, in the parent's team (else tickets.pick's team, else the workspace's only one), with the instance's ticket label "
      + "(tickets.providers.tracker.ticketLabel) and a Decisions entry saying it was filed here. Refused, filing nothing, when that label is unset or the team lacks it. When repo names a clone whose repository moved, it is filed on the "
      + "board that owns that repository (the connection in connections.json that lists it in repos), or refused naming where it went. With findings, one ticket is filed from those held filings, and is refused with a repo that moved. Needs confirm: true." }, (arguments_) => fileTicket(dependencies, arguments_));
}

function commentTool(dependencies: TrackerToolDependencies): Tool {
  return actionTool({ name: "comment", title: "Comment on a ticket", annotations: WRITES_TRACKER,
    inputSchema: objectSchema({ key: KEY_SCHEMA, body: { type: "string", description: "the comment, in markdown" }, confirm: CONFIRM_SCHEMA }, ["key", "body", "confirm"]),
    description: "Post a comment on a ticket through the board's tracker adapter. The comment is its own record, so no Decisions entry is written. Needs confirm: true." }, (arguments_) => commentOn(dependencies, arguments_));
}

function setStateTool(dependencies: TrackerToolDependencies): Tool {
  return actionTool({ name: "set_state", title: "Move a ticket", annotations: DESTRUCTIVE_WRITE,
    inputSchema: objectSchema({ key: KEY_SCHEMA, state: { type: "string", description: "the name of a state of the ticket's team, such as Todo, In Progress or Canceled" },
      reason: REASON_SCHEMA, who: WHO_SCHEMA, confirm: CONFIRM_SCHEMA }, ["key", "state", "reason", "confirm"]),
    description: "Move a ticket to the state of that name in its team, through the board's tracker adapter. Records \"Moved to <state>: <reason>\" in the ticket's Decisions first; if that cannot be written, "
      + "nothing moves. A name the team lacks is refused with the team's state names. Needs confirm: true." }, (arguments_) => setState(dependencies, arguments_));
}

function linkTool(dependencies: TrackerToolDependencies): Tool {
  return actionTool({ name: "link", title: "Link two tickets", annotations: WRITES_TRACKER,
    inputSchema: objectSchema({ key: KEY_SCHEMA, other: OTHER_SCHEMA, kind: KIND_SCHEMA, reason: REASON_SCHEMA, who: WHO_SCHEMA, confirm: CONFIRM_SCHEMA }, ["key", "other", "kind", "reason", "confirm"]),
    description: "Relate two tickets through the board's tracker adapter: key blocks other, they are related, or key is a duplicate of other. Records the relation and the reason in key's Decisions first; "
      + "a blocks or related link asks key's worker for nothing, so an instruction belongs in add_decision. A relation the tracker already has is not written again. Needs confirm: true." }, (arguments_) => link(dependencies, arguments_));
}

function unlinkTool(dependencies: TrackerToolDependencies): Tool {
  return actionTool({ name: "unlink", title: "Remove a relation between two tickets", annotations: DESTRUCTIVE_WRITE,
    inputSchema: objectSchema({ key: KEY_SCHEMA, other: OTHER_SCHEMA, kind: KIND_SCHEMA, reason: REASON_SCHEMA, who: WHO_SCHEMA, confirm: CONFIRM_SCHEMA }, ["key", "other", "kind", "reason", "confirm"]),
    description: "Remove a relation link made, through the board's tracker adapter, such as a stale blocker: kind means what it means to link (blocks: key blocks other). Records \"Unlinked: ...\" (a duplicate: \"Removed the relation: ...\") and the reason "
      + "in key's Decisions first; if that cannot be written, nothing is removed. Says so when the tracker had no such relation. Needs confirm: true." }, (arguments_) => unlink(dependencies, arguments_));
}

/** `unlink(key, other, kind, reason, who?, confirm)` of `arguments_`, sent to the board of `dependencies`: the decision recorded, then the relation removed, or the answer that there was none. */
async function unlink(dependencies: TrackerToolDependencies, arguments_: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(arguments_);
  const other = keyArgument(arguments_, "other");
  const kind = choiceArgument({ args: arguments_, name: "kind", names: LINK_KINDS });
  const reason = textArgument(arguments_, "reason");
  const said = `${key} ${LINK_WORDS[kind]} ${other}`;
  const unconfirmed = confirmRefusal(arguments_, `removing the relation ${said}`);
  if (unconfirmed !== null) return unconfirmed;
  const unlinked = (await dependencies.board.send(pathOf(key, "unlink"), withWho(arguments_, { other, kind, reason, confirm: true }), { accepts: true })) as Unlinked;
  const done = unlinked.removed ? `removed: ${said}; recorded the decision` : `no relation: ${said} was not in the tracker, so nothing was removed; recorded the decision`;
  return { text: `${done}${unreadWords(other, unlinked.blockersUnread)}` };
}

/** What a tool's answer adds after a link write when the board could not read `waiter`'s blockers again, as `unread` says: the error, when it asks again, and that the run is held until then. PURE. */
function unreadWords(waiter: string, unread: BlockersUnread | undefined): string {
  if (unread === undefined) return "";
  const { error, retryAt, isHeld } = unread;
  const held = isHeld === true ? `, and ${waiter} does not start before that read` : "";
  const again = retryAt === undefined ? "" : `: it asks again at ${retryTime(retryAt)}${held}`;
  return `; the board could not read ${waiter}'s blockers again (${error})${again}`;
}

/**
 * `link(key, other, kind, reason, who?, confirm)`: the decision recorded, then the relation made, unless the tracker has it already.
 * @param dependencies the board the link is sent to
 * @param arguments_ the tool arguments: key, other, kind, reason, who and confirm
 */
async function link(dependencies: TrackerToolDependencies, arguments_: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(arguments_);
  const other = keyArgument(arguments_, "other");
  const kind = choiceArgument({ args: arguments_, name: "kind", names: LINK_KINDS });
  const reason = textArgument(arguments_, "reason");
  const said = `${key} ${LINK_WORDS[kind]} ${other}`;
  const unconfirmed = confirmRefusal(arguments_, `recording that ${said}`);
  if (unconfirmed !== null) return unconfirmed;
  const linked = (await dependencies.board.send(pathOf(key, "link"), withWho(arguments_, { other, kind, reason, confirm: true }), { accepts: true })) as Linked;
  if (linked.archived === true) return { text: "not linked: one of them is archived, so the tracker takes no relation; recorded the decision" };
  return { text: `${linked.added ? "" : "already linked: "}${said}; recorded the decision${unreadWords(other, linked.blockersUnread)}` };
}

/**
 * `arguments_[name]` when it is one of `names`, else `fallback` when it is not given. THROWS a sentence naming the choices otherwise.
 * @param spec what to read
 * @param spec.args the tool arguments
 * @param spec.name the name of the argument to read
 * @param spec.names the values the argument may take
 * @param spec.fallback the value used when the argument is not given, if there is one
 */
function choiceArgument<T extends string>(spec: ChoiceSpec<T>): T {
  const { args: arguments_, name, names, fallback } = spec;
  const value = arguments_[name];
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== "string" || !(names as readonly string[]).includes(value)) throw new Error(`${name} must be one of ${names.join(", ")}`);
  return value as T;
}

/**
 * `set_state(key, state, reason, who?, confirm)`: the decision recorded, then the ticket moved to the state of that name.
 * @param dependencies the board the move is sent to
 * @param arguments_ the tool arguments: key, state, reason, who and confirm
 */
async function setState(dependencies: TrackerToolDependencies, arguments_: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(arguments_);
  const state = textArgument(arguments_, "state");
  const reason = textArgument(arguments_, "reason");
  const unconfirmed = confirmRefusal(arguments_, `moving ${key} to ${oneLine(state, 40)}`);
  if (unconfirmed !== null) return unconfirmed;
  const moved = (await dependencies.board.send(pathOf(key, "state"), withWho(arguments_, { state, reason, confirm: true }), { accepts: true })) as Moved;
  return { text: moved.from === moved.to ? `${key} is already in ${moved.to}: nothing was moved; recorded the decision` : `moved ${key} from ${moved.from} to ${moved.to}; recorded the decision` };
}

/**
 * `comment(key, body, confirm)`: one comment posted on the ticket.
 * @param dependencies the board the comment is sent to
 * @param arguments_ the tool arguments: key, body and confirm
 */
async function commentOn(dependencies: TrackerToolDependencies, arguments_: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(arguments_);
  const body = textArgument(arguments_, "body");
  const unconfirmed = confirmRefusal(arguments_, `commenting on ${key}`);
  if (unconfirmed !== null) return unconfirmed;
  await dependencies.board.send(pathOf(key, "comment"), { body, confirm: true }, { accepts: true });
  return { text: `commented on ${key}` };
}

/**
 * `file_ticket(title, description, priority?, parent?, repo?, who?, confirm)`: a ticket filed in the instance's team with its ticket label, or on the board that owns `repo` when it moved.
 * @param dependencies the board the ticket is sent to
 * @param arguments_ the tool arguments: title, description, priority, parent, repo, who and confirm
 */
async function fileTicket(dependencies: TrackerToolDependencies, arguments_: Arguments): Promise<ToolAnswer> {
  const title = textArgument(arguments_, "title");
  const findings = findingsArgument(arguments_);
  const description = findings === undefined ? textArgument(arguments_, "description") : optionalText(arguments_, "description");
  const priority = choiceArgument({ args: arguments_, name: "priority", names: PRIORITIES, fallback: "none" });
  const parent = arguments_.parent === undefined ? undefined : keyArgument(arguments_, "parent");
  const repository = optionalText(arguments_, "repo");
  const taking = findings === undefined ? "" : ` from ${findings.length} named finding${findings.length === 1 ? "" : "s"} and the others of each group`;
  const unconfirmed = confirmRefusal(arguments_, `filing "${oneLine(title, 80)}"${taking}`);
  return unconfirmed ?? sendTicket(dependencies, withWho(arguments_, { title, ...(description !== undefined && { description }), priority, ...(parent !== undefined && { parent }), ...(repository !== undefined && { repo: repository }), ...(findings !== undefined && { findings }), confirm: true }));
}

/**
 * Send the new ticket's `body` to the board, and say where it was filed.
 *
 * @param dependencies the board
 * @param body the ticket as the route takes it
 */
async function sendTicket(dependencies: TrackerToolDependencies, body: Readonly<Record<string, unknown>>): Promise<ToolAnswer> {
  const { repo } = body;
  const filed = (await dependencies.board.send("/api/tracker/tickets", body, { accepts: true, ...(repo !== undefined && { timeoutMs: ELSEWHERE_MS }) })) as (Filed & TakenAnswer) | FiledOnOwner;
  if ("movedTo" in filed) return { text: `filed ${filed.key} on ${filed.board} (${String(repo)} moved to ${filed.movedTo}): ${filed.url}` };
  return { text: `filed ${filed.key} "${oneLine(filed.title, 90)}" in ${filed.team}${filed.label === "" ? "" : ` with label ${filed.label}`}: ${filed.url}${takenWords(filed)}` };
}
