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
export type FilingDeps = ActionDependencies & Readonly<{ now?: () => number }>;

const ID_SCHEMA = { type: "string", description: "a held filing's id as `filings` lists it (found:<run>:<64 hex>), or a prefix of it of at least 12 characters that names only one" } as const;
const DISMISS_ID_SCHEMA = { type: "string", description: `${ID_SCHEMA.description}; or the id of a detector item as its \`needs_attention\` act shows it (<kind>:<target>), or such a prefix of it` } as const;
const IDS_SCHEMA = { type: "array", items: ID_SCHEMA, minItems: 1, maxItems: 50, description: "several held filings, in place of id: all are done, or none when one is refused" } as const;
const STATES = ["held", "released", "dismissed", "all"] as const;
const GROUPS: TrimmableList = { path: ["groups"], drop: "back", get: () => "filings with a state, or filing_dismiss on the ones that are not wanted" };

/**
 * The filing tools.
 * @param deps the board, and the clock
 */
export function filingTools(deps: FilingDeps): Tool[] {
  const now = deps.now ?? Date.now;
  return [filingsTool(deps, now), releaseTool(deps), dismissTool(deps), mergeTool(deps)];
}

/**
 * The tool that lists the filings.
 * @param deps the board
 * @param now the clock
 */
function filingsTool(deps: FilingDeps, now: () => number): Tool {
  return readTool({ board: deps.board, now }, { name: "filings", title: "Held filings", inputSchema: objectSchema({ state: { type: "string", enum: STATES, description: "held (the default), released, dismissed or all" }, detail: DETAIL_SCHEMA }),
    description: "The tickets the board would file for what its workers found but holds back: because the daily cap of agent-filed tickets is reached, the tracker is near its issue limit, the finding is in an escalation item's area "
      + "(a person decides), or it is about another board's repository. The same defect found by several workers is one group, listed once with the others named. They are listed in the order they are filed. Each line starts with the id that filing_release, "
      + "filing_dismiss and filing_merge take." }, (_, args) => filings(deps, now(), args));
}

/**
 * The tool that releases a held filing.
 * @param deps the board
 */
function releaseTool(deps: FilingDeps): Tool {
  return actionTool({ name: "filing_release", title: "Release a held filing", annotations: CHANGES, inputSchema: objectSchema({ id: ID_SCHEMA, ids: IDS_SCHEMA, confirm: CONFIRM_SCHEMA }, ["confirm"]),
    description: "Give id, or ids for up to 50 at once. File a held filing now, past the daily cap, with the others of its group (the same defect found by other workers) related to it. The board files it at its next tracker refresh, not inside this call, and the tracker's "
      + "issue limit still holds what is past the room left under it, which the answer says, and a request to the ticket writer waits until the writer has room, listed by `filings` as waiting for it. Releasing a finding in an escalation item's area is the person's yes to it: call this only on their decision. The board refuses a filing about another board's repository. Needs confirm: true." }, (args) => release(deps, args));
}

/**
 * The tool that dismisses a held filing.
 * @param deps the board
 */
function dismissTool(deps: FilingDeps): Tool {
  return actionTool({ name: "filing_dismiss", title: "Dismiss a held filing", annotations: CHANGES, inputSchema: objectSchema({ id: DISMISS_ID_SCHEMA, ids: { ...IDS_SCHEMA, items: DISMISS_ID_SCHEMA, description: "several filings or detector items, in place of id: all are done, or none when one is refused" }, reason: { type: "string", description: "why it is dropped, on one line (at most 500 characters)" }, confirm: CONFIRM_SCHEMA }, ["reason", "confirm"]),
    description: "Give id, or ids for up to 50 at once, with one reason for all. Drop a held filing, with the others of its group, or a detector item that `needs_attention` lists, held or not, for good: it is never filed, and `filings` with state dismissed lists it with the reason. A detector item is dropped alone. Needs confirm: true." }, (args) => dismiss(deps, args));
}

/**
 * The tool that merges held filings.
 * @param deps the board
 */
function mergeTool(deps: FilingDeps): Tool {
  return actionTool({ name: "filing_merge", title: "Merge held filings", annotations: CHANGES,
    inputSchema: objectSchema({ ids: { type: "array", items: ID_SCHEMA, minItems: 2, maxItems: 20 }, into: { type: "string", description: "one of ids, which is then filed with a line for each of the others, or the key of a ticket that already covers them, such as HEY-160" } }, ["ids", "into"]),
    description: "File one ticket for held filings that say the same thing, which the board's own grouping missed. With `into` one of ids, that filing is filed (past the daily cap) with a line for each of the others; with `into` a ticket's key, nothing new is "
      + "filed and each is recorded as filed there. Each one's run ticket is related to it. This files only what you name, at the board's next tracker refresh." }, (args) => merge(deps, args));
}

/**
 * `filings(state?)`: one line for each group.
 * @param deps the board
 * @param now the time (ms) the ages are told from
 * @param args the call's arguments
 */
async function filings(deps: FilingDeps, now: number, args: Args): Promise<ToolAnswer> {
  const state = stateArg(args);
  const view = await readFilings(deps.board, state);
  if (isDetailWanted(args)) return { text: detailText(view, [GROUPS], "filings without detail: true") };
  const head = view.groups.length === 0 ? `No ${state === "all" ? "" : `${state} `}filings.` : `${view.groups.length} ${state === "all" ? "" : `${state} `}filing group${view.groups.length === 1 ? "" : "s"}:`;
  return { text: fitLines(head, view.groups.map((group) => groupLine(group, now)), { limit: CONCISE_BYTES }) };
}

/**
 * The state `filings` is asked for: held when none is named. THROWS for another word.
 * @param args the call's arguments
 */
function stateArg(args: Args): FilingState {
  const state = optionalText(args, "state") ?? "held";
  if (!(STATES as readonly string[]).includes(state)) throw new Error(`state must be one of ${STATES.join(", ")}`);
  return state as FilingState;
}

/**
 * One group as a line: its id, why it is held or what was decided, its title, who found it, and the others like it. PURE.
 * @param group the held filings that say one thing
 * @param now the time (ms) the ages are told from
 */
function groupLine(group: FilingGroupView, now: number): string {
  const decided = group.state === "dismissed" ? `dismissed ${agoWords(group.at ?? now, now)} ago: ${oneLine(group.reason ?? "", 120)}` : group.state === "released" ? `released ${agoWords(group.at ?? now, now)} ago` : null;
  const held = [group.severity, whyWords(group.why, group.escalation)].filter((part) => part !== undefined).join("; ");
  const found = `found by ${foundByWords(group.members[0]?.runKey ?? null)}`;
  const more = moreLikeIt(group.members);
  return `- ${group.id} [${decided ?? held}] ${oneLine(group.title, 140)} (${[found, more].filter((part) => part !== "").join("; ")})`;
}

/**
 * `filing_release(id or ids, confirm)`: the route's sentences.
 * @param deps the board
 * @param args the call's arguments
 */
async function release(deps: FilingDeps, args: Args): Promise<ToolAnswer> {
  const named = namedArg(args);
  const unconfirmed = confirmRefusal(args, `releasing ${namedWords(named)}`);
  if (unconfirmed !== null) return unconfirmed;
  return { text: ((await deps.board.send("/api/filings/release", named)) as FilingActionView).sentence };
}

/**
 * `filing_dismiss(id or ids, reason, confirm)`: the route's sentences.
 * @param deps the board
 * @param args the call's arguments
 */
async function dismiss(deps: FilingDeps, args: Args): Promise<ToolAnswer> {
  const named = namedArg(args);
  const reason = textArgument(args, "reason");
  const unconfirmed = confirmRefusal(args, `dismissing ${namedWords(named)}`);
  if (unconfirmed !== null) return unconfirmed;
  return { text: ((await deps.board.send("/api/filings/dismiss", { ...named, reason })) as FilingActionView).sentence };
}

/** The held filings a call names, as the routes take them: one `id`, which a board older than HEY-265 also takes, or several `ids`. */
type Named = Readonly<{ id: string }> | Readonly<{ ids: readonly string[] }>;

/**
 * The held filings `args` names. THROWS when it gives both `id` and `ids`, neither, or a list that is not 1 to 50 ids.
 * @param args the call's arguments
 */
function namedArg(args: Args): Named {
  const { id, ids } = args;
  if (ids === undefined) return { id: textArgument(args, "id") };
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
 * @param deps the board
 * @param args the call's arguments
 */
async function merge(deps: FilingDeps, args: Args): Promise<ToolAnswer> {
  const ids = idsArg(args);
  const into = textArgument(args, "into");
  return { text: ((await deps.board.send("/api/filings/merge", { ids, into })) as FilingActionView).sentence };
}

/**
 * The list of ids `args.ids` names, each a string. THROWS when it is not a list of them.
 * @param args the call's arguments
 */
function idsArg(args: Args): string[] {
  const { ids } = args;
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
