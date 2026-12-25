// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a class file: it builds a question and maps an answer to port changes; it spawns nothing and reaches no tracker.
import { homeProjectDeclaration } from "../../project/project-config.ts";
import type { ItemRef, TicketItem } from "../../ticket-port/port.ts";
import type { BriefQuestion } from "../brief.types.ts";
import type { DecisionAction, DecisionClass, DecisionOrder } from "../registry.types.ts";

export const CAUSE = "unclaimed-blocker-cleared";
export const PROMOTE = "promote";
export const HOLD = "hold";
export const ESCALATE = "escalate";
export const ALLOWED = [PROMOTE, HOLD, ESCALATE] as const;

/** The tiers. The thresholds are the provider's and `serveByRun`'s: a provider pick of Sonnet, or an answer under its confidence floor, starts Sonnet; no provider is Haiku. */
export const TIER_DEFAULT = "haiku";
export const TIER_LARGER = "sonnet";

/** The most the role excerpt may weigh, in bytes. The shared prefix is never trimmed, so the class bounds its own part of it. */
export const ROLE_EXCERPT_CAP_BYTES = 1400;

export const ROLE_EXCERPT = [
  "## unclaimed-blocker-cleared: ONE unclaimed row whose blocker closed",
  "- Decide one thing: promote it to `ready`, or hold it and say why. HOLD is the default and a complete answer.",
  "- `promote` only if you re-read the row's Open-check at the head you were given, its premise still holds, and every edge is closed. Put that head in `openCheckHead`.",
  "- A premise you cannot confirm, a label still hiding the row, a `Not-before` ahead or a wait on a ruling is `hold`, with the reason in `text`.",
  "- `escalate`: the row needs a person's judgment beyond that. The standing seat then has the order.",
  "- If you are unsure, hold. A wrong promotion starts an engineer; a hold costs one row one tick.",
].join("\n");

const SCHEMA = {
  type: "object",
  required: ["answer", "text"],
  additionalProperties: false,
  properties: {
    answer: { type: "string", enum: [...ALLOWED] },
    text: { type: "string" },
    openCheckHead: { type: "string" },
  },
} as const;

/**
 * The repository each key of an order's subject (`row-7`, `row-agent-org#7`) names, read from the project's declaration. An unknown key is no item, and so no action.
 *
 * @param key the project key the subject names, such as `agent-org` in `row-agent-org#7`, or empty when it names none
 */
export const scopeOf = (key: string): string | undefined => homeProjectDeclaration().code.find((repository) => repository.key === key)?.repo;

/** The head the order hands the run: a `Head: <sha>` line in its prompt. An order that names none leaves `promote` unavailable. */
export const HEAD_PATTERN = /^\s*(?:main\s+)?head:\s*`?([0-9a-f]{7,40})`?\s*$/im;

/** A body that carries the premise's re-read: an `Open-check` heading or label. */
export const OPEN_CHECK_PATTERN = /^\s*(?:#+\s*)?open-check\b/im;

/** The states a row may be promoted from: the gap is a row that is still shelved. */
const SHELVED = new Set<TicketItem["state"]>(["backlog", null]);

/** What `buildQuestion` learned about an order, for `actionsFor`, which is not given the item. Keyed by the order, overwritten each time it is asked. */
type Read = Readonly<{ ref: ItemRef | null; gap: boolean; head: string | null; promotable: boolean }>;
const read = new Map<string, Read>();

const headOf = (order: DecisionOrder): string | null => HEAD_PATTERN.exec(order.prompt ?? "")?.[1]?.toLowerCase() ?? null;

/**
 * The default is `hold`: a run that cannot decide leaves the row where it is, and the order is not asked again until another clearing, a new `causeKey`.
 *
 * @param order the decision order for one row whose blocker closed
 * @param port the ticket port the row is read through
 * @param nowMs the time the row's edges are judged at, in milliseconds since the epoch
 */
export function buildQuestion(order: DecisionOrder, port: Parameters<DecisionClass["buildQuestion"]>[1], nowMs: number = Date.now()): BriefQuestion {
  const ref = itemOf(order);
  const item = ref === null ? null : port.readItem(ref);
  const gap = item !== null && SHELVED.has(item.state);
  const head = headOf(order);
  const promotable = item !== null && gap && head !== null && OPEN_CHECK_PATTERN.test(item.body) && edgesClosed(item, nowMs)
    && !item.flags.some((f) => f === "hold" || f.startsWith("answer-owed:"));
  read.set(order.causeKey, { ref, gap, head, promotable });
  const why = whyOf({ promotable, gap, head });
  const allowed: readonly string[] = promotable ? ALLOWED : gap ? [HOLD, ESCALATE] : [ESCALATE];
  return { text: questionText(order, why), default: HOLD, allowed };
}

/** Why the row cannot be promoted now, per `ask`: null when it can, else the one reason the question must say. */
function whyOf(ask: { promotable: boolean; gap: boolean; head: string | null }): string | null {
  return ask.promotable ? null
    : ask.gap && ask.head === null ? "the order names no head to re-read the Open-check at."
    : ask.gap ? "the row's Open-check, an edge, a hold or a wait still stands in the way of a promotion."
    : "the row is no longer unclaimed in the backlog, so there is nothing to decide.";
}

/** The question `order`'s row is asked with: what it said, the three answers, the default, and `why` when the row cannot be promoted now. */
function questionText(order: DecisionOrder, why: string | null): string {
  return [
    `An unclaimed row's blocker closed. The order said: ${order.prompt ?? "(no text)"}`,
    `Promote it (\`promote\`, with the head you re-read its Open-check at in \`openCheckHead\`), hold it with the reason (\`hold\`), or return it to the standing seat (\`escalate\`).`,
    "The default is `hold`: promote only when you re-read the premise at the head you were given and it still holds.",
    ...(why === null ? [] : [`This row cannot be promoted now: ${why}`]),
  ].join("\n");
}

/**
 * Whether the item's edges are all closed. The adapter lists only OPEN `blockedBy`, so an entry there is an edge that holds.
 *
 * @param item the row whose edges are read
 * @param nowMs the time a `Not-before` is judged against, in milliseconds since the epoch
 */
function edgesClosed(item: TicketItem, nowMs: number): boolean {
  const relations = item.relations;
  if (relations.blockedBy.length > 0 || relations.waitingFor.length > 0) return false;
  if (relations.notBefore === null) return true;
  const at = Date.parse(relations.notBefore);
  return !Number.isNaN(at) && at <= nowMs;
}

export function itemOf(order: Pick<DecisionOrder, "subject" | "causeKey">): ItemRef | null {
  const found = [order.causeKey, `${order.subject ?? ""}`].map((text) => /(?:^|\/)row-(?:([a-z0-9-]+)#)?(\d+)(?:\/|$)/.exec(text)).find((m) => m !== null) ?? null;
  const scope = found === null ? undefined : scopeOf(found[1] ?? "");
  return found === null || scope === undefined ? null : { tracker: "github", scope, id: Number(found[2]) };
}

/** The question that picks the tier. The default is Haiku; `serveByRun` moves to Sonnet when the provider picks it or answers under its confidence floor. */
export function tierQuestion(): BriefQuestion {
  return {
    text: "Which model should decide one unclaimed row's promotion? Choose `haiku` unless the row's premise needs re-reading against several changes, then `sonnet`.",
    default: TIER_DEFAULT,
    allowed: [TIER_DEFAULT, TIER_LARGER],
  };
}

/**
 * An `escalate` answer, or any name outside `allowed`, writes nothing, so the standing seat is prompted with the order.
 *
 * @param answer the model's answer as the schema reads it
 * @param order the decision order the answer is for
 */
export function actionsFor(answer: unknown, order: DecisionOrder): readonly DecisionAction[] {
  if (typeof answer !== "object" || answer === null) return [];
  const { answer: chosen, text, openCheckHead } = answer as { answer?: unknown; text?: unknown; openCheckHead?: unknown };
  if (typeof chosen !== "string" || typeof text !== "string" || text.trim() === "") return [];
  const seen = read.get(order.causeKey);
  if (seen === undefined || seen.ref === null || !seen.gap) return [];
  const item = seen.ref;
  if (chosen === HOLD) return [{ type: "post", item, kind: "hold", text }];
  if (chosen !== PROMOTE) return [];
  return promoteActions({ seen, openCheckHead, item, text });
}

/**
 * What `ask`'s promote answer writes: the promote post and the row moved to `ready`. A row no longer promotable, a head the answer's `openCheckHead` does not match, or no head at all is no action. `promote` starts an engineer, so the code guards it rather than trusting the excerpt, which only repeats the guard.
 *
 * @param ask the question's read of the row, the head the answer names, the row ref and the answer's text
 * @param ask.seen what the question's build learned about the order
 * @param ask.openCheckHead the head the answer says it re-read the Open-check at
 * @param ask.item the row the answer is about
 * @param ask.text the answer's text, which the post carries
 */
function promoteActions(ask: { seen: Read; openCheckHead: unknown; item: ItemRef; text: string }): readonly DecisionAction[] {
  if (!ask.seen.promotable || ask.seen.head === null) return [];
  if (typeof ask.openCheckHead !== "string" || !ask.openCheckHead.trim()) return [];
  const said = ask.openCheckHead.trim().toLowerCase().replace(/`/g, "");
  if (!ask.seen.head.startsWith(said) && !said.startsWith(ask.seen.head)) return [];
  return [
    { type: "post", item: ask.item, kind: "promote", text: ask.text },
    { type: "change", item: ask.item, change: { state: "ready" } },
  ];
}

const unclaimedBlockerCleared: DecisionClass = { cause: CAUSE, schema: SCHEMA, allowed: ALLOWED, buildQuestion, tierQuestion, actionsFor };
export default unclaimedBlockerCleared;
