// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a class file: it builds a question and maps an answer to port changes; it spawns nothing and reaches no tracker.
/**
 * Nothing here switches the class on: `seatModeOf("answer-owed")` stays `seat`.
 */
import { homeProjectDeclaration } from "../../project/project-config.ts";
import type { ItemRef, TicketItem } from "../../ticket-port/port.ts";
import type { BriefQuestion } from "../brief.types.ts";
import type { DecisionAction, DecisionClass, DecisionOrder } from "../registry.types.ts";

export const CAUSE = "answer-owed";
export const ANSWERED = "answered";
export const RELABEL = "relabel";
export const ESCALATE = "escalate";
export const ALLOWED = [ANSWERED, RELABEL, ESCALATE] as const;

/** The sessions a `relabel` may name: the three managers an `answer-owed` order is addressed to. A name outside it is no action. */
export const RELABEL_SESSIONS = ["product-manager", "ceo", "orchestrator"] as const;

/** Haiku unless the provider's pick or its confidence says otherwise; Sonnet is never a standing seat. `serveByRun` reads these through the question below. */
export const TIER_DEFAULT = "haiku";
export const TIER_LARGER = "sonnet";

/** The most the role excerpt may weigh, in bytes. The shared prefix is never trimmed, so the class bounds its own part of it. */
export const ROLE_EXCERPT_CAP_BYTES = 1600;

export const ROLE_EXCERPT = [
  "## answer-owed: a worker asked ONE question on ONE row",
  "- Read the newest comments for the question. Answer only what is asked, in a few sentences, from the row body and the rules you were given.",
  "- `answered`: you have the answer. Put it in `text`. The order is then closed.",
  "- `relabel`: the question is another session's to answer. Name that session in `session`; it must be one of the listed names.",
  "- `escalate`: you cannot answer from what is here, or the question asks for a RULING, a RULE CHANGE, an ADMIN WRITE or a CHAIRMAN decision. Never answer those. Escalating is a complete answer.",
  "- If you are unsure, escalate. A wrong answer on a row costs more than waking the standing seat.",
].join("\n");

const SCHEMA = {
  type: "object",
  required: ["answer", "text"],
  additionalProperties: false,
  properties: {
    answer: { type: "string", enum: [...ALLOWED] },
    text: { type: "string" },
    session: { type: "string", enum: [...RELABEL_SESSIONS] },
  },
} as const;

/**
 * Questions that are not a run's to answer. Deliberately broad: a false match costs one wake of the seat, a miss lets a run rule on a rule.
 * `buildQuestion` applies it to the title and the newest events, never to the order's own boilerplate.
 */
export const RULING_PATTERN = /\b(rulings?|rule change|change the rule|amend(?:ment)?|admin|chairman|branch protection|settings?|secrets?|permissions?)\b/i;

/**
 * The repository a tracker key of an order's subject (`row-7`, `row-agent-org#7`) names, from the project's declaration. An undeclared key is `null`: no item, and so no action.
 * @param key the tracker key that names the order's subject
 */
const scopeOf = (key: string): string | null => homeProjectDeclaration().tracker.find((tracker) => tracker.key === key)?.repo ?? null;

/** What `buildQuestion` learned about an order, for `actionsFor`, which is not given the item. Keyed by the order, overwritten each time it is asked. */
type Read = Readonly<{ ref: ItemRef | null; flagHeld: boolean; ruling: boolean }>;
const read = new Map<string, Read>();

const flagOf = (order: DecisionOrder): `answer-owed:${string}` | null =>
  order.session === undefined || order.session === "" ? null : `answer-owed:${order.session}`;

/**
 * The default is `escalate`: a run that cannot decide returns the order, so the standing seat is not woken twice.
 * @param order the order to answer, which names its row by the cause key
 * @param port the tracker port the row is read through
 */
export function buildQuestion(order: DecisionOrder, port: Parameters<DecisionClass["buildQuestion"]>[1]): BriefQuestion {
  const ref = itemOf(order);
  const item = ref === null ? null : port.readItem(ref);
  const flag = flagOf(order);
  const flagHeld = item !== null && flag !== null && item.flags.includes(flag);
  const ruling = asksForRuling(item);
  read.set(order.causeKey, { ref, flagHeld, ruling });
  const forced = !flagHeld || ruling;
  return { text: questionText(order, { flag, flagHeld, forced }), default: ESCALATE, allowed: forced ? [ESCALATE] : [...ALLOWED] };
}

function asksForRuling(item: TicketItem | null): boolean {
  const scanned = [item?.title ?? "", ...(item?.events.slice(-3).map((e) => e.detail ?? "") ?? [])].join("\n");
  return RULING_PATTERN.test(scanned);
}

function questionText(order: DecisionOrder, { flag, flagHeld, forced }: { flag: string | null; flagHeld: boolean; forced: boolean }): string {
  return [
    `A worker asked a question on this row and \`${flag ?? "answer-owed:<session>"}\` is on it. The order said: ${order.prompt ?? "(no text)"}`,
    "Answer it from the row if you can (`answered`, with the answer in `text`), pass it to another session (`relabel`, naming `session` from " +
      `${RELABEL_SESSIONS.join(", ")}), or return it to the standing seat (\`escalate\`).`,
    "A question that asks for a ruling, a rule change, an admin write or a chairman decision is `escalate`, always.",
    ...(forced ? ["This item must be `escalate`: " + (flagHeld ? "its text asks for a ruling or an admin step." : "the order's flag is no longer on it, so there is nothing to decide.")] : []),
  ].join("\n");
}

export function itemOf(order: Pick<DecisionOrder, "causeKey">): ItemRef | null {
  const found = /(?:^|\/)row-(?:([a-z0-9-]+)#)?(\d+)$/.exec(order.causeKey);
  const scope = found === null ? null : scopeOf(found[1] ?? "");
  return found === null || scope === null ? null : { tracker: "github", scope, id: Number(found[2]) };
}

/** The question that picks the tier. The default is Haiku; `serveByRun` moves to Sonnet when the provider picks it or answers under its confidence floor. */
export function tierQuestion(): BriefQuestion {
  return {
    text: "Which model should answer one worker's question on one row? Choose `haiku` unless the question needs judgment over several comments or a rule's wording, then `sonnet`.",
    default: TIER_DEFAULT,
    allowed: [TIER_DEFAULT, TIER_LARGER],
  };
}

/**
 * A run may never answer a ruling: the question allows only `escalate`, and this yields nothing for any other answer, because a prompt alone is a guard the run can talk past. An order never asked, unreadable, no longer flagged or about a ruling gets no action, and the standing seat keeps it.
 * @param answer the run's answer, of a shape not yet checked
 * @param order the order the answer is for
 */
export function actionsFor(answer: unknown, order: DecisionOrder): readonly DecisionAction[] {
  if (typeof answer !== "object" || answer === null) return [];
  const { answer: chosen, text, session } = answer as { answer?: unknown; text?: unknown; session?: unknown };
  if (typeof chosen !== "string") return [];
  const owed = owedRow(order);
  if (owed === null) return [];
  if (typeof text !== "string" || text.trim() === "") return [];
  if (chosen === ANSWERED) return answeredActions({ ...owed, text });
  if (chosen !== RELABEL) return [];
  return relabelActions({ session, ...owed, text });
}

function owedRow(order: DecisionOrder): { item: ItemRef; flag: `answer-owed:${string}` } | null {
  const seen = read.get(order.causeKey);
  const flag = flagOf(order);
  const nothingOwed = seen === undefined || seen.ref === null || !seen.flagHeld || seen.ruling || flag === null;
  if (nothingOwed) return null;
  return { item: seen.ref, flag };
}

function answeredActions({ item, flag, text }: { item: ItemRef; flag: `answer-owed:${string}`; text: string }): readonly DecisionAction[] {
  return [
    { type: "post", item, kind: "answer", text },
    { type: "change", item, change: { removeFlags: [flag] } },
  ];
}

/** What `ask`'s relabel answer writes: the relabel post and the flag moved to the session's own. A session outside `RELABEL_SESSIONS`, or the flag the answer would move to the session's own, is no action. */
function relabelActions(ask: { session: unknown; flag: `answer-owed:${string}`; item: ItemRef; text: string }): readonly DecisionAction[] {
  if (typeof ask.session !== "string" || !(RELABEL_SESSIONS as readonly string[]).includes(ask.session) || `answer-owed:${ask.session}` === ask.flag) return [];
  return [
    { type: "post", item: ask.item, kind: "relabel", text: ask.text },
    { type: "change", item: ask.item, change: { removeFlags: [ask.flag], addFlags: [`answer-owed:${ask.session}`] } },
  ];
}

const answerOwed: DecisionClass = { cause: CAUSE, schema: SCHEMA, allowed: ALLOWED, buildQuestion, tierQuestion, actionsFor };
export default answerOwed;
