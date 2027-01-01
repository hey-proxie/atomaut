// @ts-check
/**
 * The board carries out the model's answer (A11-555), entry by entry, in order, UNDER HARD CAPS THE MODEL CANNOT MOVE. An entry is refused, with a line `operator: <key>: refused <do>: <why>`, when it:
 *
 * - names an item that was not offered, or a `do` outside that item's allowed set (so an item the board routed to the chairman, which the model is never shown, can never be acted on, whatever the model says);
 * - repeats an action already taken on the item in this answer;
 * - comes after `actionsPerRun` actions have been taken (`leave` is no action and does not count).
 *
 * EACH ACTION IS THE CHAIRMAN'S OWN TOOL, over the board's own API (`BoardClient`): `respond`, `retry` and `queue` (the saved choice: no model or effort named, so `keepExisting`) are `action-tools.ts`'s; `link` and `comment` are
 * `tracker-tools.ts`'s, with `who: "operator"` and `confirm: true` so the Decisions entry a link writes names the operator; `rerun` and `rebase` are `pull-rerun-tools.ts`'s. A refusal is the board's own sentence. So the operator can
 * do nothing the chairman's session cannot, and nothing a person's click would not do.
 *
 * `leave` takes no action. `deciding-agent` and `filer` are recorded and logged only: the deciding agent is started by the board's own stand-off triggers (A11-553) and the filer by A11-554's detectors, each with its own dedupe and
 * guards, so the operator opens no second path into either.
 */
import { levelLine } from "../../lib/text/level-line.ts";
import { actionTools } from "../../mcp/action-tools.ts";
import type { BoardClient } from "../../mcp/board/board-client.types.ts";
import type { Tool, ToolAnswer } from "../../mcp/protocol.types.ts";
import { pullRerunTools } from "../../mcp/pull-requests/pull-rerun-tools.ts";
import { trackerTools } from "../../mcp/tickets/tracker-tools.ts";
import type { Calls, Caps, EntryCalls, KeyCalls, PullCalls, Refusal, Step, Taking } from "./carry-out.types.ts";
import type { Carried, Entry, ItemRef, Offered } from "./index.types.ts";
import { type Action, nameOf, refOf } from "./items.ts";
import { BODY_CHARS } from "./order.ts";

/** The identity the operator's Decisions entries and log lines carry. */
export const OPERATOR = "operator";

/** The item an entry names that was not offered, in the ledger. */
const NOT_OFFERED: ItemRef = { kind: "not-offered", key: null };

/** The tool each action calls. */
const TOOL_OF: Readonly<Record<Action, string>> = { respond: "respond", retry: "retry", queue: "queue", link: "link", comment: "comment", rerun: "rerun_checks", rebase: "ask_rebase" };

const oneLine = (text: string): string => text.replaceAll(/\s+/g, " ").trim();

/** `build` over the ticket key of `offered`, or why there is none. PURE. */
const withKey = (offered: Offered, build: KeyCalls): Calls => (offered.item.key === null ? "the item names no ticket" : build(offered.item.key));

/** `build` over the pull requests of `offered`, or why there are none for the `word` the action is called. PURE. */
const withPulls = (offered: Offered, word: string, build: PullCalls): Calls =>
  (offered.pulls.length === 0 ? `the item names no pull request to ${word}` : build(offered.pulls));

/** The calls of each action: a run action needs the item's ticket key, `rerun` and `rebase` a pull request to name. */
const CALLS_OF: Readonly<Record<Action, EntryCalls>> = {
  respond: (_entry, offered) => withKey(offered, (key) => [{ key }]),
  retry: (_entry, offered) => withKey(offered, (key) => [{ key }]),
  queue: (_entry, offered) => withKey(offered, (key) => [{ keys: [key] }]),
  rerun: (_entry, offered) => withPulls(offered, "rerun", (pulls) => pulls.map((pull) => ({ pull }))),
  rebase: (_entry, offered) => withPulls(offered, "rebase", (pulls) => [{ pull: pulls[0] }]),
  link: (entry, offered) => withKey(offered, (key) => [{ key, other: entry.other, kind: entry.kind, reason: entry.why, who: OPERATOR, confirm: true }]),
  comment: (entry, offered) => withKey(offered, (key) => commentCall(entry, key)),
};

/** The requests that say who sends them: a queue (HEY-324), and a run's retry or respond (HEY-636). */
const SAYS_ITS_SENDER = /^\/api\/queue(\/[^/]+\/(retry|respond))?$/;

/** `board`, with each such request saying the operator sends it: the board queued or retried the run, not a person. */
const asOperator = (board: BoardClient): BoardClient => ({
  read: (path, options) => board.read(path, options),
  send: (path, body, options) => board.send(path, SAYS_ITS_SENDER.test(path) ? { ...body, by: OPERATOR } : body, options),
});

/** The chairman's tools the operator calls, by name, over `board`. */
export function toolsOver(board: BoardClient): ReadonlyMap<string, Tool> {
  const own = { board: asOperator(board) };
  return new Map([...actionTools(own), ...trackerTools(own), ...pullRerunTools(own)].map((tool) => [tool.name, tool]));
}

/**
 * Carry out `entries` for `offered` within `caps`. Never throws: a tool's refusal is the board's sentence, recorded as an attempt on the item.
 */
export async function carryOut(entries: readonly Entry[], offered: readonly Offered[], caps: Caps): Promise<Carried> {
  const done: Carried = { actions: [], refused: [], left: [], lines: [] };
  for (const entry of entries) await carryOne(done, { entry, offered, caps });
  return done;
}

/** One entry of `step`: left, refused or acted on, recorded in `done`. */
async function carryOne(done: Carried, step: Step): Promise<void> {
  const item = step.offered.find(({ n }) => n === step.entry.item);
  if (item === undefined) return refuse(done, { ref: NOT_OFFERED, entry: step.entry, why: `item ${step.entry.item} was not offered` });
  if (step.entry.do === "leave") return leave(done, item, step.entry);
  const why = refusalOf(done, item, step);
  return why === null ? act(done, item, step) : refuse(done, { ref: refOf(item.item), entry: step.entry, why });
}

/** Why the entry of `step` for `item` may not be acted on, given what `done` holds: not allowed, already taken, or over the cap. Null when it may. PURE. */
function refusalOf(done: Carried, item: Offered, step: Step): string | null {
  const { entry, caps } = step;
  const ref = refOf(item.item);
  if (!(item.allowed as readonly string[]).includes(entry.do)) return `${entry.do} is not allowed for a ${item.item.kind} item (allowed: ${[...item.allowed, "leave"].join(", ")})`;
  if (done.actions.some((taken) => taken.kind === ref.kind && taken.key === ref.key && taken.do === entry.do)) return `${entry.do} was already taken on it in this run`;
  return done.actions.length >= caps.actionsPerRun ? `over the cap of ${caps.actionsPerRun} actions a run` : null;
}

/** The action of `step`'s entry on `item`, recorded in `done`: its tool called for each of its calls, taken when any call was accepted, else refused with the board's own sentence and counted as an attempt. */
async function act(done: Carried, item: Offered, step: Step): Promise<void> {
  const { entry, caps } = step;
  const ref = refOf(item.item);
  const calls = CALLS_OF[entry.do as Action](entry, item);
  const tool = caps.tools.get(TOOL_OF[entry.do as Action]);
  if (typeof calls === "string" || tool === undefined) return refuse(done, { ref, entry, why: typeof calls === "string" ? calls : `the board has no ${TOOL_OF[entry.do as Action]} tool` });
  const answers = await callEach(tool, calls);
  if (answers.some(({ isError }) => isError !== true)) return take(done, { ref, entry, answers });
  return refuse(done, { ref, entry, why: sentenceOf(answers), tried: true });
}

/** The answers of `tool` called once for each of `calls`, in order. */
async function callEach(tool: Tool, calls: readonly Readonly<Record<string, unknown>>[]): Promise<ToolAnswer[]> {
  const answers: ToolAnswer[] = [];
  for (const toolArguments of calls) answers.push(await tool.call(toolArguments));
  return answers;
}

/** The `answers` of a tool's calls as one line. PURE. */
const sentenceOf = (answers: readonly ToolAnswer[]): string => oneLine(answers.map(({ text }) => text).join("; "));

/** `taking` recorded in `done` and said. */
function take(done: Carried, taking: Taking): void {
  const { ref, entry, answers } = taking;
  done.actions.push({ ...ref, do: entry.do });
  done.lines.push(levelLine(`operator: ${nameOf(ref)}: ${entry.do}: ${oneLine(entry.why)}: ${sentenceOf(answers)}`, "info"));
}

/** The call of a comment `entry` on ticket `key`, or why not: a body within {@link BODY_CHARS}. The comment says it is the operator's, since the tracker's comment has no author of its own to name. PURE. */
function commentCall(entry: Entry, key: string): Calls {
  const body = entry.body ?? "";
  if (body.trim() === "") return "the comment is empty";
  return body.length > BODY_CHARS ? `the comment is over ${BODY_CHARS} characters` : [{ key, body: `Operator run: ${body}`, confirm: true }];
}

/** The refusal `refusal` describes, recorded in `done` and said. */
function refuse(done: Carried, refusal: Refusal): void {
  const { ref, entry, why } = refusal;
  done.refused.push({ ...ref, do: String(entry.do), why, tried: refusal.tried === true });
  done.lines.push(`operator: ${ref === NOT_OFFERED ? `item ${entry.item}` : nameOf(ref)}: refused ${entry.do}: ${why}`);
}

/** `leave` of `entry` for `item`: nothing is done; the route is recorded in `done` and said. */
function leave(done: Carried, item: Offered, entry: Entry): void {
  const ref = refOf(item.item);
  const to = entry.route ?? "chairman";
  done.left.push({ ...ref, to, why: oneLine(entry.why) });
  done.lines.push(`operator: ${nameOf(ref)}: left for ${to}: ${oneLine(entry.why)}`);
}
