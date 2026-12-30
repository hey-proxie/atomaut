/** `needs_attention`: the list of what to act on, under a heading for each lane. */
import { ATTENTION_LANES, countsOf } from "../attention/lanes.ts";
import type { AttentionLane } from "../attention/lanes.types.ts";
import { readAsks, readBoardSignals, readFilings, readHealth, readQueue } from "../board/board-reads.ts";
import { agoWords, detailText, fitLines, oneLine } from "../cap.ts";
import type { TrimmableList } from "../cap.types.ts";
import { attentionItems } from "../needs-attention.ts";
import type { LanedItem } from "../needs-attention.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { DETAIL_SCHEMA, isDetailWanted, objectSchema } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import { readTool } from "./read-tool.ts";
import type { ReadDependencies } from "./read-tool.types.ts";
import { settled } from "./settled-reads.ts";

/**
 * One item as a line: kind, ticket, reason, how long, and what acts on it. PURE.
 * @param item an attention item, with its lane, key and reason
 * @param now the time (ms) the age is told from
 */
const itemLine = (item: LanedItem, now: number): string =>
  `- [${item.kind}] ${item.key ?? "board"}: ${oneLine(item.reason, 220)}${item.since === null ? "" : ` (${agoWords(item.since, now)})`} -> ${item.act}`;

const ATTENTION_ITEMS: TrimmableList = {
  path: ["items"], drop: "back", keyOf: (item) => (item as LanedItem).key ?? undefined, get: () => "ticket with each key under keys; an item with no key is about the board itself, which board_status reads",
};

export function needsAttentionTool(dependencies: ReadDependencies): Tool {
  return readTool(dependencies, { name: "needs_attention", title: "Needs attention", inputSchema: objectSchema({ detail: DETAIL_SCHEMA }),
      description: "Everything on the board to act on, most urgent first: session asks, Needs-you cards, crashed runs and the tickets they hold, approved pull requests stuck out of the merge queue (green and unqueued, armed and BLOCKED, or not armed, for more than 20 minutes), a board that starts nothing it could, a new-ticket, check, publish or deciding run that has waited more than 20 minutes, a board that holds every queued run on purpose for longer than the watchdog's no-start window, a queue held behind a run waiting on a person, a repository the board holds, with the queued runs it holds, a tracker near or at its issue limit, a workflow whose runs never start, an open pull request no ticket holds that a review or a red check has blocked for more than 20 minutes, a pull request approved at an older commit whose head no reviewer has started on, for more than 20 minutes, any run or open pull request with no new event for longer than its stall timeout (3 h by default), a running run, idle in a wait it declared, whose wait ends more than 60 minutes from now, a ticket the board or a worker would file that a guard rail holds, and open pull requests that conflict or are red. Each item names the tool that acts on it." }, needsAttention);
}

/**
 * `needs_attention`: the list of what to act on, most urgent first.
 * @param dependencies the board and the clock
 * @param commandArguments the tool's arguments
 */
async function needsAttention(dependencies: ReadDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const [asks, queue, health, signals, filings] = await Promise.all([readAsks(dependencies.board), readQueue(dependencies.board), settled(readHealth(dependencies.board)), settled(readBoardSignals(dependencies.board)), settled(readFilings(dependencies.board))]);
  const now = dependencies.now();
  const items = attentionItems({ asks: asks.asks, queue, health: health.value, signals: signals.value?.signals, filings: filings.value ?? undefined }, now);
  const counts = countsOf(items);
  if (isDetailWanted(commandArguments)) return { text: detailText({ counts, items, healthFailure: health.failure, signalsFailure: signals.failure, filingsFailure: filings.failure }, [ATTENTION_ITEMS], "needs_attention without detail") };
  const countsLine = `needs you: ${counts["needs-you"]} · findings waiting: ${counts["findings-waiting"]} · watching: ${counts.watching} · health: ${counts.health}${gatheredWords(counts.gathered)}${unreadWords(health.failure, signals.failure, filings.failure)}`;
  return { text: fitLines(countsLine, [...(items.length === 0 ? ["Nothing needs attention."] : []), ...laneLines(items, now)]) };
}

/**
 * The count of the gathered findings in a line of lane counts, or nothing for none, so a host without the setting reads as before (HEY-609). PURE.
 * @param count how many are gathered
 */
export const gatheredWords = (count: number): string => (count === 0 ? "" : ` · gathered: ${count}`);

/** The title of each lane's heading. */
const LANE_HEADINGS: Readonly<Record<AttentionLane, string>> = { "needs-you": "Needs you", "findings-waiting": "Findings waiting", watching: "Watching", health: "Health", gathered: "Gathered for a rule" };

/**
 * The lines of `items`, in lane order, a heading before each lane that has items and its items after it, most urgent first. PURE.
 * @param items the items, each in its lane
 * @param now the time (ms) the ages are told from
 */
const laneLines = (items: readonly LanedItem[], now: number): string[] => ATTENTION_LANES.flatMap((lane) => {
  const inLane = items.filter((item) => item.lane === lane);
  return inLane.length === 0 ? [] : [`${LANE_HEADINGS[lane]} (${inLane.length}):`, ...inLane.map((item) => itemLine(item, now))];
});

/**
 * What `needs_attention` could not check: a clause per failed read, or nothing. PURE.
 * @param healthFailure why the health read failed, or null
 * @param signalsFailure why the signals read failed, or null
 * @param filingsFailure why the held filings read failed, or null
 */
export function unreadWords(healthFailure: string | null, signalsFailure: string | null, filingsFailure: string | null): string {
  const health = healthFailure === null ? "" : ` (board health unread, so a board that starts nothing is not checked: ${oneLine(healthFailure, 100)})`;
  const signals = signalsFailure === null ? "" : ` (board signals unread: ${oneLine(signalsFailure, 100)})`;
  const filings = filingsFailure === null ? "" : ` (held filings unread, so each is listed as the board's signal says it: ${oneLine(filingsFailure, 100)})`;
  return `${health}${signals}${filings}`;
}
