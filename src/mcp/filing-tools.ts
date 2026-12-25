// @ts-check
/**
 * `atomaut mcp`'s tools for held filings (HEY-160): filings, filing_release, filing_dismiss and filing_merge.
 *
 * A FILING IS HELD when a guard rail stops the board filing what a worker found: the daily cap of agent-filed tickets, a tracker at its issue limit, a finding in an escalation item's area, or a finding about another board's repository
 * (`ticket-mode/board-filing/`). These tools are the person's way to act on one. They call the board's routes (`board-filing/route.ts`), which only write the person's marks: THE BOARD'S FILING PASS IS THE ONE FILER, and files what was
 * released at its next tracker refresh, so nothing is filed twice. A refusal is the route's own sentence, unchanged. They are the person's, so the ticket hook refuses them to every run under any server name (`tool-names.ts`).
 */
import { foundByWords, moreLikeIt, whyWords } from "../ticket-mode/board-filing/held-words.ts";
import type { FilingActionView, FilingGroupView, FilingState } from "../ticket-mode/board-filing/route.ts";
import { actionTool, CHANGES } from "./action-tools.ts";
import type { ActionDependencies } from "./action-tools.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, DETAIL_SCHEMA, objectSchema, optionalText, textArgument, isDetailWanted } from "./tool-arguments.ts";
import type { Args } from "./tool-arguments.types.ts";
import { agoWords, CONCISE_BYTES, detailText, fitLines, oneLine } from "./cap.ts";
import type { TrimmableList } from "./cap.types.ts";
import { readFilings } from "./board-reads.ts";
import { readTool } from "./read-tools.ts";
import type { Tool, ToolAnswer } from "./protocol.ts";

/** What the tools need: the board, and the clock for how long ago a mark was made. */
export type FilingDependencies = ActionDependencies & Readonly<{ now?: () => number }>;

const ID_SCHEMA = { type: "string", description: "a held filing's id as `filings` lists it (found:<run>:<64 hex>), or a prefix of it of at least 12 characters that names only one" } as const;
const DISMISS_ID_SCHEMA = { type: "string", description: `${ID_SCHEMA.description}; or the id of a detector item as its \`needs_attention\` act shows it (<kind>:<target>), or such a prefix of it` } as const;
const IDS_SCHEMA = { type: "array", items: ID_SCHEMA, minItems: 1, maxItems: 50, description: "several held filings, in place of id: all are done, or none when one is refused" } as const;
const STATES = ["held", "released", "dismissed", "all"] as const;
const GROUPS: TrimmableList = { path: ["groups"], drop: "back", get: () => "filings with a state, or filing_dismiss on the ones that are not wanted" };

/**
 * The filing tools.
 * @param dependencies the board, and the clock
 */
export function filingTools(dependencies: FilingDependencies): Tool[] {
  const now = dependencies.now ?? Date.now;
  return [filingsTool(dependencies, now), releaseTool(dependencies), dismissTool(dependencies), mergeTool(dependencies)];
}

/**
 * The tool that lists the filings.
 * @param dependencies the board
 * @param now the clock
 */
function filingsTool(dependencies: FilingDependencies, now: () => number): Tool {
  return readTool({ board: dependencies.board, now }, { name: "filings", title: "Held filings", inputSchema: objectSchema({ state: { type: "string", enum: STATES, description: "held (the default), released, dismissed or all" }, detail: DETAIL_SCHEMA }),
    description: "The tickets the board would file for what its workers found but holds back: because the daily cap of agent-filed tickets is reached, the tracker is near its issue limit, the finding is in an escalation item's area "
      + "(a person decides), or it is about another board's repository. The same defect found by several workers is one group, listed once with the others named. They are listed in the order they are filed. Each line starts with the id that filing_release, "
      + "filing_dismiss and filing_merge take." }, (_, commandArguments) => filings(dependencies, now(), commandArguments));
}

/**
 * The tool that releases a held filing.
 * @param dependencies the board
 */
function releaseTool(dependencies: FilingDependencies): Tool {
  return actionTool({ name: "filing_release", title: "Release a held filing", annotations: CHANGES, inputSchema: objectSchema({ id: ID_SCHEMA, ids: IDS_SCHEMA, confirm: CONFIRM_SCHEMA }, ["confirm"]),
    description: "Give id, or ids for up to 50 at once. File a held filing now, past the daily cap, with the others of its group (the same defect found by other workers) related to it. The board files it at its next tracker refresh, not inside this call, and the tracker's "
      + "issue limit still holds what is past the room left under it, which the answer says, and a request to the ticket writer waits until the writer has room, listed by `filings` as waiting for it. Releasing a finding in an escalation item's area is the person's yes to it: call this only on their decision. The board refuses a filing about another board's repository. Needs confirm: true." }, (commandArguments) => release(dependencies, commandArguments));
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
    inputSchema: objectSchema({ ids: { type: "array", items: ID_SCHEMA, minItems: 2, maxItems: 20 }, into: { type: "string", description: "one of ids, which is then filed with a line for each of the others, or the key of a ticket that already covers them, such as HEY-160" } }, ["ids", "into"]),
    description: "File one ticket for held filings that say the same thing, which the board's own grouping missed. With `into` one of ids, that filing is filed (past the daily cap) with a line for each of the others; with `into` a ticket's key, nothing new is "
      + "filed and each is recorded as filed there. Each one's run ticket is related to it. This files only what you name, at the board's next tracker refresh." }, (commandArguments) => merge(dependencies, commandArguments));
}

/**
 * `filings(state?)`: one line for each group.
 * @param dependencies the board
 * @param now the time (ms) the ages are told from
 * @param commandArguments the call's arguments
 */
async function filings(dependencies: FilingDependencies, now: number, commandArguments: Args): Promise<ToolAnswer> {
  const state = stateArgument(commandArguments);
  const view = await readFilings(dependencies.board, state);
  if (isDetailWanted(commandArguments)) return { text: detailText(view, [GROUPS], "filings without detail: true") };
  const head = view.groups.length === 0 ? `No ${state === "all" ? "" : `${state} `}filings.` : `${view.groups.length} ${state === "all" ? "" : `${state} `}filing group${view.groups.length === 1 ? "" : "s"}:`;
  return { text: fitLines(head, view.groups.map((group) => groupLine(group, now)), { limit: CONCISE_BYTES }) };
}

/**
 * The state `filings` is asked for: held when none is named. THROWS for another word.
 * @param commandArguments the call's arguments
 */
function stateArgument(commandArguments: Args): FilingState {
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
async function release(dependencies: FilingDependencies, commandArguments: Args): Promise<ToolAnswer> {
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
async function dismiss(dependencies: FilingDependencies, commandArguments: Args): Promise<ToolAnswer> {
  const named = namedArgument(commandArguments);
  const reason = textArgument(commandArguments, "reason");
  const unconfirmed = confirmRefusal(commandArguments, `dismissing ${namedWords(named)}`);
  if (unconfirmed !== null) return unconfirmed;
  return { text: ((await dependencies.board.send("/api/filings/dismiss", { ...named, reason })) as FilingActionView).sentence };
}

/** The held filings a call names, as the routes take them: one `id`, which a board older than HEY-265 also takes, or several `ids`. */
type Named = Readonly<{ id: string }> | Readonly<{ ids: readonly string[] }>;

/**
 * The held filings `commandArguments` names. THROWS when it gives both `id` and `ids`, neither, or a list that is not 1 to 50 ids.
 * @param commandArguments the call's arguments
 */
function namedArgument(commandArguments: Args): Named {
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
const namedWords = (named: Named): string => ("id" in named ? `the held filing ${named.id}` : `${named.ids.length} held filings`);

/**
 * `filing_merge(ids, into)`: the route's sentence.
 * @param dependencies the board
 * @param commandArguments the call's arguments
 */
async function merge(dependencies: FilingDependencies, commandArguments: Args): Promise<ToolAnswer> {
  const ids = idsArgument(commandArguments);
  const into = textArgument(commandArguments, "into");
  return { text: ((await dependencies.board.send("/api/filings/merge", { ids, into })) as FilingActionView).sentence };
}

/**
 * The list of ids `commandArguments.ids` names, each a string. THROWS when it is not a list of them.
 * @param commandArguments the call's arguments
 */
function idsArgument(commandArguments: Args): string[] {
  const { ids } = commandArguments;
  if (!Array.isArray(ids) || !isIdCount(ids.length) || !ids.every(isId)) throw new Error("ids must be a list of 2 to 20 held filings' ids");
  return ids as string[];
}

/**
 * Whether `count` ids are as many as a merge takes.
 * @param count how many ids
 */
const isIdCount = (count: number): boolean => count >= 2 && count <= 20;

/**
 * Whether `id` is a held filing's id as text.
 * @param id a list item
 */
const isId = (id: unknown): boolean => typeof id === "string" && id !== "";
