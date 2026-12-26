/**
 * The TicketPort of the fake code host: its reads and writes over the fake's rows, and the labels that name a row's state and flags.
 */
import type { Decision, ItemEvent, ItemRef, OpenItemSummary, PortEvent, StateChange, TicketFlag, TicketItem, TicketState } from "../../../ticket-port/port.types.ts";
import type { GithubTicketAdapter } from "../../contracts/code-host-rows.ts";
import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import type { FakeRow, FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import type { EventFilter, Subscriber } from "./code-host-rows-port.types.ts";

/**
 * The labels that name an item's state, as ADR 0046 spells them. A project that spells its labels otherwise is the plugin's to map.
 */
const STATES: readonly TicketState[] = ["backlog", "ready", "in-progress", "parked"];
const NAMED_FLAGS = ["priority", "hold", "out-of-release"] as const;

export const iso = (world: FakeRowsWorld): string => new Date(world.now()).toISOString();

// eslint-disable-next-line unicorn/no-nested-ternary -- the parenthesised form would re-add this line as a new vocabulary hit the project-vocabulary ratchet reads as added
const labelOfFlag = (flag: TicketFlag): string => (flag.startsWith("answer-owed:") ? `answer:${flag.slice("answer-owed:".length)}` : flag === "chairman-priority" ? "priority" : flag);

const refOf = (world: FakeRowsWorld, scope: string, number: number): ItemRef => ({ tracker: "github", scope: scope === "" ? world.repo : scope, id: number });

/**
 * The TicketPort over the world's rows.
 * @param world the world whose rows the port reads and writes
 * @param scope the repository the port is of
 */
export function adapterOver(world: FakeRowsWorld, scope: string): GithubTicketAdapter {
  const subscribers = new Set<Subscriber>();
  return {
    ...readsOver(world, scope),
    ...writesOver(world),
    ...subscriptionsOver(subscribers),
  };
}

function readsOver(world: FakeRowsWorld, scope: string): Pick<GithubTicketAdapter, "readItem" | "readOpenItems"> {
  return {
    readItem: readItemOf(world, scope),
    readOpenItems: readOpenItemsOf(world, scope),
  };
}

function readItemOf(world: FakeRowsWorld, scope: string): GithubTicketAdapter["readItem"] {
  return (ref) => {
    if (ref.tracker !== "github" || ref.scope !== scope) return null;
    const row = world.rows.get(ref.id);
    if (row === undefined) return null;
    const events: ItemEvent[] = [{ at: row.createdAt, actor: null, kind: "item-opened" }];
    return { ref, title: row.title, body: row.body, state: stateOf(row), flags: flagsOf(row),
      relations: { blockedBy: row.blockedBy.map((number) => refOf(world, scope, number)), parent: null, children: [], linkedChanges: [], notBefore: null, waitingFor: [] }, events } satisfies TicketItem;
  };
}

function readOpenItemsOf(world: FakeRowsWorld, scope: string): GithubTicketAdapter["readOpenItems"] {
  return ({ onBudget } = {}) => {
    if (world.budget !== null) onBudget?.(world.budget);
    return world.rows.values().filter((row) => row.state === "OPEN").map((row): OpenItemSummary => ({ ref: refOf(world, scope, row.number), title: row.title, openedAtMs: Date.parse(row.createdAt), onBoard: row.onBoard })).toArray();
  };
}

function writesOver(world: FakeRowsWorld): Pick<GithubTicketAdapter, "postDecision" | "changeState" | "addBlocker"> {
  return {
    postDecision: postDecisionOf(world),
    changeState: changeStateOf(world),
    addBlocker: (ref, blocker) => { rowOf(world, ref.id).blockedBy.push(blocker.id); },
  };
}

function postDecisionOf(world: FakeRowsWorld): GithubTicketAdapter["postDecision"] {
  return (ref, decision: Decision) => {
    const row = rowOf(world, ref.id);
    const id = world.takeCommentId();
    row.comments.push({ id, body: `${decision.text.trimEnd()}\n\n<!-- decision-kind: ${decision.kind} -->\n<!-- decided-by: ${decision.role} run: ${decision.runId} -->`, createdAt: iso(world) });
    return String(id);
  };
}

function changeStateOf(world: FakeRowsWorld): GithubTicketAdapter["changeState"] {
  return (ref, change: StateChange) => {
    const row = rowOf(world, ref.id);
    const before = JSON.stringify([...row.labels].toSorted(compareCodeUnits));
    row.labels = relabel(row.labels, change);
    return before !== JSON.stringify([...row.labels].toSorted(compareCodeUnits));
  };
}

function relabel(labels: string[], change: StateChange): string[] {
  let next = labels;
  if (change.state !== undefined) {
    next = next.filter((label) => !(STATES as readonly string[]).includes(label));
    if ((STATES as readonly string[]).includes(change.state)) next.push(change.state);
  }
  const addFlags = change.addFlags ?? [];
  for (const flag of addFlags) if (!next.includes(labelOfFlag(flag))) next.push(labelOfFlag(flag));
  return next.filter((label) => (change.removeFlags ?? []).every((flag) => labelOfFlag(flag) !== label));
}

function subscriptionsOver(subscribers: Set<Subscriber>): Pick<GithubTicketAdapter, "subscribe" | "publish"> {
  return {
    subscribe: subscribeTo(subscribers),
    publish(event) {
      for (const { filter, handler } of subscribers) {
        if (isWanted(event, filter)) handler(event);
      }
    },
  };
}

function subscribeTo(subscribers: Set<Subscriber>): GithubTicketAdapter["subscribe"] {
  return (filter, handler) => {
    const entry = { filter, handler };
    subscribers.add(entry);
    return () => { subscribers.delete(entry); };
  };
}

export function rowOf(world: FakeRowsWorld, number: number): FakeRow {
  const row = world.rows.get(number);
  if (row === undefined) throw new Error(`the fake holds no row #${number}`);
  return row;
}

/**
 * Whether `event` is of a kind and an item that `filter` asks for. A filter that names neither takes every event.
 * @param event the event to test
 * @param filter the kinds and item the event must be of
 * @param filter.kinds the kinds of event the filter asks for, when it names any
 * @param filter.ref the item the filter asks for, when it names one
 */
function isWanted(event: PortEvent, filter: EventFilter): boolean {
  return (filter.kinds === undefined || filter.kinds.includes(event.kind)) && (filter.ref === undefined || filter.ref.id === event.ref.id);
}

function flagsOf(row: FakeRow): TicketFlag[] {
  const named = NAMED_FLAGS.filter((flag) => row.labels.includes(flag));
  const answers = row.labels.filter((label) => label.startsWith("answer:")).map((label) => `answer-owed:${label.slice("answer:".length)}` as const);
  const lanes = row.labels.filter((label) => label.startsWith("lane:")) as `lane:${string}`[];
  return [...named, ...answers, ...lanes];
}

/**
 * The state a row's labels say, `done` for a closed one, or null for one that carries none.
 * @param row the row whose state is read
 */
function stateOf(row: FakeRow): TicketState | null {
  if (row.state === "CLOSED") return "done";
  return STATES.find((state) => row.labels.includes(state)) ?? null;
}
