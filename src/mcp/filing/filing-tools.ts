// @ts-check
/**
 * `atomaut mcp`'s tools for held filings (HEY-160): filings, filing_release, filing_dismiss, filing_merge and filing_reopen.
 *
 * A FILING IS HELD when a guard rail stops the board filing what a worker found: the daily cap of agent-filed tickets, a tracker at its issue limit, a finding in an escalation item's area, or a finding about another board's repository
 * (`ticket-mode/board-filing/`). These tools are the person's way to act on one. They call the board's routes (`board-filing/route.ts`), which only write the person's marks: THE BOARD'S FILING PASS IS THE ONE FILER, and files what was
 * released at its next tracker refresh, so nothing is filed twice. A refusal is the route's own sentence, unchanged. They are the person's, so the ticket hook refuses them to every run under any server name (`tool-names.ts`).
 */
import { foundByWords, moreLikeIt, whyWords } from "../../ticket-mode/board-filing/held/held-words.ts";
import { isTicketKey } from "../../ticket-mode/board-filing/held/marks.ts";
import type { FilingActionView, FilingGroupView } from "../../ticket-mode/board-filing/route.types.ts";
import type { FilingState } from "../../ticket-mode/board-filing/route/listing.ts";
import { actionTool, CHANGES } from "../action-tools/action-tool.ts";
import { readFilings } from "../board/board-reads.ts";
import { agoWords, CONCISE_BYTES, detailText, fitLines, oneLine } from "../cap.ts";
import type { TrimmableList } from "../cap.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { readTool } from "../read-tools/read-tool.ts";
import { CONFIRM_SCHEMA, confirmRefusal, DETAIL_SCHEMA, isDetailWanted, objectSchema, optionalText, textArgument } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { Clock, FilingDependencies, FilingReference } from "./filing-tools.types.ts";

const ID_SCHEMA = { type: "string", description: "a held filing's id as `filings` lists it (found:<run>:<64 hex>), or a prefix of it of at least 12 characters that names only one" } as const;
const DISMISS_ID_SCHEMA = { type: "string", description: `${ID_SCHEMA.description}; or the id of a detector item as its \`needs_attention\` act shows it (<kind>:<target>), or such a prefix of it` } as const;
const IDS_SCHEMA = { type: "array", items: ID_SCHEMA, minItems: 1, maxItems: 50, description: "several held filings, in place of id: all are done, or none when one is refused" } as const;
const STATES = ["held", "released", "dismissed", "all", "gathered"] as const;
const GROUPS: TrimmableList = { path: ["groups"], drop: "back", keyOf: (group) => (group as FilingGroupView).id, get: () => "filings with detail: true and ids: the ids under keys, at most 50 a call" };
const FILTER_SCHEMA = { type: "array", items: ID_SCHEMA, minItems: 1, maxItems: 50, description: "list only the groups that hold one of these, within the state asked for" } as const;

/**
 * The filing tools.
 * @param dependencies the board, and the clock
 */
export function filingTools(dependencies: FilingDependencies): Tool[] {
  const now = dependencies.now ?? Date.now;
  return [filingsTool(dependencies, now), releaseTool(dependencies), dismissTool(dependencies), mergeTool(dependencies), reopenTool(dependencies)];
}

/**
 * The tool that lists the filings.
 * @param dependencies the board
 * @param now the clock
 */
function filingsTool(dependencies: FilingDependencies, now: Clock): Tool {
  return readTool({ board: dependencies.board, now }, { name: "filings", title: "Held filings", inputSchema: objectSchema({ state: { type: "string", enum: STATES, description: "held (the default), released, dismissed, all, or gathered: those held for a rule of tickets.filing.gather" }, ids: FILTER_SCHEMA, detail: DETAIL_SCHEMA }),
    description: "The tickets the board would file for what its workers found but holds back: because the daily cap of agent-filed tickets is reached, the tracker is near its issue limit, the finding is in an escalation item's area "
      + "(a person decides), it names no rule and was seen on one page or in one reading only (a person decides), or it is about another board's repository. A finding a rule of tickets.filing.gather matches is gathered: listed under the rule's name, and never filed by the board, so one ticket for the rule can settle several with filing_merge. The same defect found by several workers is one group, listed once with the others named. They are listed in the order they are filed. Each line starts with the id that filing_release, "
      + "filing_dismiss and filing_merge take, as do the findings of file_ticket and add_decision. With detail: true each finding has its whole text, its severity, its repository and the run that found it; a text that cannot be read is null and textMissing says why." }, (_, commandArguments) => filings(dependencies, now(), commandArguments));
}

/**
 * The tool that releases a held filing.
 * @param dependencies the board
 */
function releaseTool(dependencies: FilingDependencies): Tool {
  return actionTool({ name: "filing_release", title: "Release a held filing", annotations: CHANGES, inputSchema: objectSchema({ id: ID_SCHEMA, ids: IDS_SCHEMA, confirm: CONFIRM_SCHEMA }, ["confirm"]),
    description: "Give id, or ids for up to 50 at once. File a held filing now, past the daily cap, with the others of its group (the same defect found by other workers) related to it. The board files it at its next tracker refresh, not inside this call, and the tracker's "
      + "issue limit still holds what is past the room left under it, which the answer says, and a request to the ticket writer waits until the writer has room, listed by `filings` as waiting for it. Releasing a finding in an escalation item's area, or one seen on one page or in one reading only, is the person's yes to it: call this only on their decision. The board refuses a filing about another board's repository. Needs confirm: true." }, (commandArguments) => release(dependencies, commandArguments));
}

/**
 * The tool that dismisses a held filing.
 * @param dependencies the board
 */
function dismissTool(dependencies: FilingDependencies): Tool {
  return actionTool({ name: "filing_dismiss", title: "Dismiss a held filing", annotations: CHANGES, inputSchema: objectSchema({ id: DISMISS_ID_SCHEMA, ids: { ...IDS_SCHEMA, items: DISMISS_ID_SCHEMA, description: "several filings or detector items, in place of id: all are done, or none when one is refused" }, reason: { type: "string", description: "why it is dropped, on one line (at most 500 characters)" }, confirm: CONFIRM_SCHEMA }, ["reason", "confirm"]),
    description: "Give id, or ids for up to 50 at once, with one reason for all. Drop a held filing, with the others of its group, or a detector item that `needs_attention` lists, held or not, for good: it is never filed, and `filings` with state dismissed lists it with the reason. A detector item is dropped alone. Needs confirm: true." }, (commandArguments) => dismiss(dependencies, commandArguments));
}

/**
 * The tool that merges held filings.
 * @param dependencies the board
 */
function mergeTool(dependencies: FilingDependencies): Tool {
  return actionTool({ name: "filing_merge", title: "Merge held filings", annotations: CHANGES,
    inputSchema: objectSchema({ ids: { type: "array", items: ID_SCHEMA, minItems: 1, maxItems: 20 }, into: { type: "string", description: "one of ids, which is then filed with a line for each of the others, or the key of a ticket that already covers them, such as HEY-160" } }, ["ids", "into"]),
    description: "File one ticket for held filings that say the same thing, which the board's own grouping missed. With `into` one of ids, that filing is filed (past the daily cap) with a line for each of the others; with `into` a ticket's key, nothing new is "
      + "filed and each is recorded as filed there, and one id is then enough. Each one's run ticket is related to it. This files only what you name, at the board's next tracker refresh." }, (commandArguments) => merge(dependencies, commandArguments));
}

/**
 * The tool that opens a note triage closed.
 * @param dependencies the board
 */
function reopenTool(dependencies: FilingDependencies): Tool {
  return actionTool({ name: "filing_reopen", title: "Reopen a note triage closed", annotations: CHANGES, inputSchema: objectSchema({ id: ID_SCHEMA, confirm: CONFIRM_SCHEMA }, ["id", "confirm"]),
    description: "Open again a note the board's triage closed in the last 30 days; `filings` with state dismissed lists it with a reason that starts `triage`. It is held again at the board's next tracker refresh, and triage does not close it a second time. A person's own dismissal "
      + "is refused. When the run's files are gone, the answer gives the note's stored text to file with file_ticket. Needs confirm: true." }, (commandArguments) => reopen(dependencies, commandArguments));
}

/**
 * `filing_reopen(id, confirm)`: the route's sentence.
 * @param dependencies the board
 * @param commandArguments the call's arguments
 */
async function reopen(dependencies: FilingDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const id = textArgument(commandArguments, "id");
  const unconfirmed = confirmRefusal(commandArguments, `reopening the note ${id}`);
  if (unconfirmed !== null) return unconfirmed;
  return { text: ((await dependencies.board.send("/api/filings/reopen", { id, confirm: true })) as FilingActionView).sentence };
}

/**
 * `filings(state?)`: one line for each group.
 * @param dependencies the board
 * @param now the time (ms) the ages are told from
 * @param commandArguments the call's arguments
 */
async function filings(dependencies: FilingDependencies, now: number, commandArguments: Arguments): Promise<ToolAnswer> {
  const state = stateArgument(commandArguments);
  const isDetail = isDetailWanted(commandArguments);
  const view = await readFilings(dependencies.board, { state, ids: filterArgument(commandArguments), text: isDetail });
  if (isDetail) return { text: detailText(view, [GROUPS], "filings without detail: true") };
  const gathered = view.groups.filter(isGathered);
  const listed = view.groups.filter((group) => !isGathered(group));
  const lines = [...listed.map((group) => groupLine(group, now)), ...gatheredLines(gathered, now)];
  return { text: fitLines(headOf(state, listed.length, gathered.length), lines, { limit: CONCISE_BYTES }) };
}

/**
 * The ids `filings` is asked for, none when not given. THROWS when it is not a list of 1 to 50.
 * @param commandArguments the call's arguments
 */
function filterArgument(commandArguments: Arguments): readonly string[] {
  const { ids } = commandArguments;
  if (ids === undefined) return [];
  if (!isIdList(ids)) throw new Error("ids must be a list of 1 to 50 held filings' ids");
  return ids;
}

/**
 * Whether `group` waits as gathered for a rule: a decided one is listed with the decisions. PURE.
 * @param group the held filings that say one thing
 */
const isGathered = (group: FilingGroupView): boolean => group.state === "held" && group.why === "gathered";

/**
 * The first line of `filings`: how many groups are listed, and how many findings are gathered. PURE.
 * @param state the state asked for
 * @param listed how many groups are not gathered
 * @param gathered how many are
 */
function headOf(state: FilingState, listed: number, gathered: number): string {
  if (state === "gathered") return gathered === 0 ? "No gathered filings." : `${gathered} gathered filing${gathered === 1 ? "" : "s"}:`;
  const named = state === "all" ? "" : `${state} `;
  const groups = `${listed} ${named}filing group${listed === 1 ? "" : "s"}`;
  if (gathered > 0) return `${groups}, and ${gathered} gathered:`;
  return listed === 0 ? `No ${named}filings.` : `${groups}:`;
}

/**
 * The gathered findings, a heading for each rule and its findings under it, the oldest first. PURE.
 * @param groups the gathered findings, each a group of its own
 * @param now the time (ms) the ages are told from
 */
function gatheredLines(groups: readonly FilingGroupView[], now: number): string[] {
  const oldestFirst = groups.toSorted((a, b) => (a.since ?? now) - (b.since ?? now));
  return [...Map.groupBy(oldestFirst, ({ rule = "a rule" }) => rule)].flatMap(([rule, members]) => [`Gathered for "${rule}" (${members.length}), not filed by the board:`, ...members.map((group) => groupLine(group, now))]);
}

/**
 * The state `filings` is asked for: held when none is named. THROWS for another word.
 * @param commandArguments the call's arguments
 */
function stateArgument(commandArguments: Arguments): FilingState {
  const state = optionalText(commandArguments, "state") ?? "held";
  if (!(STATES as readonly string[]).includes(state)) throw new Error(`state must be one of ${STATES.join(", ")}`);
  return state as FilingState;
}

/**
 * One group as a line: its id, why it is held or what was decided, its title, who found it, and the others like it. PURE.
 * @param group the held filings that say one thing
 * @param now the time (ms) the ages are told from
 */
function groupLine(group: FilingGroupView, now: number): string {
  const decided = group.state === "dismissed" ? `dismissed ${agoWords(group.at ?? now, now)} ago: ${oneLine(group.reason ?? "", 120)}` : (group.state === "released" ? `released ${agoWords(group.at ?? now, now)} ago` : null);
  const held = [group.severity, whyWords(group.why, group.escalation)].filter((part) => part !== undefined).join("; ");
  const found = `found by ${foundByWords(group.members[0]?.runKey ?? null)}`;
  const more = moreLikeIt(group.members);
  return `- ${group.id} [${decided ?? held}] ${oneLine(group.title, 140)} (${[found, more].filter((part) => part !== "").join("; ")})`;
}

/**
 * `filing_release(id or ids, confirm)`: the route's sentences.
 * @param dependencies the board
 * @param commandArguments the call's arguments
 */
async function release(dependencies: FilingDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const named = namedArgument(commandArguments);
  const unconfirmed = confirmRefusal(commandArguments, `releasing ${namedWords(named)}`);
  if (unconfirmed !== null) return unconfirmed;
  return { text: ((await dependencies.board.send("/api/filings/release", named)) as FilingActionView).sentence };
}

/**
 * `filing_dismiss(id or ids, reason, confirm)`: the route's sentences.
 * @param dependencies the board
 * @param commandArguments the call's arguments
 */
async function dismiss(dependencies: FilingDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const named = namedArgument(commandArguments);
  const reason = textArgument(commandArguments, "reason");
  const unconfirmed = confirmRefusal(commandArguments, `dismissing ${namedWords(named)}`);
  if (unconfirmed !== null) return unconfirmed;
  return { text: ((await dependencies.board.send("/api/filings/dismiss", { ...named, reason })) as FilingActionView).sentence };
}

/**
 * The held filings `commandArguments` names. THROWS when it gives both `id` and `ids`, neither, or a list that is not 1 to 50 ids.
 * @param commandArguments the call's arguments
 */
function namedArgument(commandArguments: Arguments): FilingReference {
  const { id, ids } = commandArguments;
  if (ids === undefined) return { id: textArgument(commandArguments, "id") };
  if (id !== undefined) throw new Error("name either id or ids, not both");
  if (!isIdList(ids)) throw new Error("ids must be a list of 1 to 50 held filings' ids");
  return ids.length === 1 ? { id: ids[0] } : { ids };
}

/**
 * Whether `value` is a list of 1 to 50 ids. PURE.
 * @param value what a call gave as `ids`
 */
function isIdList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 50 && value.every(isId);
}

/**
 * The filings of `named`, as a refusal says them. PURE.
 * @param named the held filings a call names
 */
const namedWords = (named: FilingReference): string => ("id" in named ? `the held filing ${named.id}` : `${named.ids.length} held filings`);

/**
 * `filing_merge(ids, into)`: the route's sentence.
 * @param dependencies the board
 * @param commandArguments the call's arguments
 */
async function merge(dependencies: FilingDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const ids = idsArgument(commandArguments);
  const into = textArgument(commandArguments, "into");
  return { text: ((await dependencies.board.send("/api/filings/merge", { ids, into })) as FilingActionView).sentence };
}

/**
 * The list of ids `commandArguments.ids` names, each a string. THROWS when it is not a list of them.
 * @param commandArguments the call's arguments
 */
function idsArgument(commandArguments: Arguments): string[] {
  const { ids } = commandArguments;
  if (!Array.isArray(ids) || !isIdCount(ids.length, commandArguments.into) || !ids.every(isId)) throw new Error("ids must be a list of 2 to 20 held filings' ids");
  return ids as string[];
}

/**
 * Whether `count` ids are as many as a merge takes.
 * @param count how many ids
 * @param into what they are merged into: one id is enough into a ticket's key (HEY-674)
 */
const isIdCount = (count: number, into: unknown): boolean => count >= (typeof into === "string" && isTicketKey(into) ? 1 : 2) && count <= 20;

/**
 * Whether `id` is a held filing's id as text.
 * @param id a list item
 */
const isId = (id: unknown): boolean => typeof id === "string" && id !== "";
