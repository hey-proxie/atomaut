// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a class file: it builds a question and maps an answer to port changes; it spawns nothing and reaches no tracker.
import type { ItemRef, TicketFlag, TicketItem } from "../../ticket-port/port.types.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { READY_LABEL } from "../../claims/claim-labels.ts";
import { hasTierDecision } from "../../untiered-ready-rows.ts";
import { HAIKU_TIER_LABEL } from "../../worker-profile.ts";
import type { BriefQuestion } from "../brief.types.ts";
import type { DecisionAction, DecisionClass, DecisionOrder } from "../registry.types.ts";
import type { ReadyRowsAnswer, ReadyRowsQuestion, ReadyRowsReading, ReadyRowsState, TierActionCall } from "./ready-rows-untiered.types.ts";

export const CAUSE = "ready-rows-untiered";
export const SONNET_LINE = "sonnet-line";
export const HAIKU_LABEL = "haiku-label";
export const ESCALATE = "escalate";
export const ALLOWED = [SONNET_LINE, HAIKU_LABEL, ESCALATE] as const;

/** The prefix the row's tier line must open with: `untiered-ready-rows.ts` counts a row as decided by exactly this, with a non-empty reason after it. */
export const SONNET_PREFIX = "Tier: sonnet -- ";

/** The tier a run starts at, and the one it moves to. Haiku unless the provider's pick or its confidence says otherwise; `serveByRun` applies the provider's floor. */
export const TIER_DEFAULT = "haiku";
export const TIER_LARGER = "sonnet";

/** The longest reason a line carries. A reason is one clause; a longer one is cut, never refused, so a verbose run still tiers the row. */
export const REASON_MAX_CHARS = 240;

/** The most the role excerpt may weigh, in bytes. The shared prefix is never trimmed, so the class bounds its own part of it. */
export const ROLE_EXCERPT_CAP_BYTES = 1400;

export const ROLE_EXCERPT = [
  `## ready-rows-untiered: a \`${READY_LABEL}\` row has made no tier decision`,
  "- You decide ONE row, the first listed. Put the reason in `text`, ONE clause, no code fence, no line break.",
  "- `sonnet-line`: the default. A row needs judgment, or its Acceptance is not a command. The reason is why.",
  "- `haiku-label`: ONLY a mechanical row whose Acceptance is a command you can read in its fenced block. `tier:haiku` is a reasoned override, never routine.",
  "- `escalate`: you cannot tell from the row. Escalating is a complete answer.",
  "- Never change the row's Region, Acceptance or state. You only tier it.",
].join("\n");

const SCHEMA = {
  type: "object",
  required: ["answer", "text"],
  additionalProperties: false,
  properties: {
    answer: { type: "string", enum: [...ALLOWED] },
    text: { type: "string" },
  },
} as const;

/** What `buildQuestion` learned about an order, for `actionsFor`, which is not given the item. Keyed by the order, overwritten each time it is asked. */
const read = new Map<string, ReadyRowsReading>();

/**
 * The port cannot show a `Tier:` comment or the `tier:haiku` label, so the gap is read from the state, the body and any flag the row does show; the apply's staleness check covers the rest.
 * @param order the decision order, whose first listed row is the one read.
 * @param port the ticket port the row is read through.
 */
export function buildQuestion(order: DecisionOrder, port: Parameters<DecisionClass["buildQuestion"]>[1]): BriefQuestion {
  const ref = itemOf(order);
  const item = ref === null ? null : port.readItem(ref);
  const isDecided = item !== null && isTierDecided(item);
  const isOpen = item !== null && item.state === READY_LABEL && !isDecided;
  const isCheckable = isOpen && isAcceptanceCommand(item.body);
  read.set(order.causeKey, { ref, open: isOpen, checkable: isCheckable });
  return { text: questionText(order, { item, open: isOpen, checkable: isCheckable }), default: SONNET_LINE, allowed: allowedAnswers({ open: isOpen, checkable: isCheckable }) };
}

function isTierDecided(item: TicketItem): boolean {
  return (item.flags as readonly string[]).includes(HAIKU_TIER_LABEL)
    || hasTierDecision({ number: item.ref.id, body: item.body, labels: [], comments: [] });
}

function allowedAnswers({ open, checkable }: ReadyRowsState): readonly string[] {
  return checkable ? [...ALLOWED] : (open ? [SONNET_LINE, ESCALATE] : [ESCALATE]);
}

function questionText(order: DecisionOrder, { item, open, checkable }: ReadyRowsQuestion): string {
  return [
    `A \`${READY_LABEL}\` row has made no tier decision. The order said: ${order.prompt ?? "(no text)"}`,
    "Decide the FIRST row listed only. Post `Tier: sonnet -- <reason>` (`sonnet-line`, the default; the reason, one clause, in `text`), or label it `tier:haiku` " +
      "(`haiku-label`, with the reason) when it is mechanical and its Acceptance is a command, or return it to the standing seat (`escalate`).",
    ...(open ? [] : ["This item must be `escalate`: " + (item === null ? "the row could not be read." : `it is no longer \`${READY_LABEL}\` without a tier decision, so there is nothing to decide.`)]),
    ...(open && !checkable ? ["`haiku-label` is not allowed: the row's Acceptance is not a command in a fenced block."] : []),
  ].join("\n");
}

/**
 * Whether the body's Acceptance section holds a fenced block with at least one command line. A block of comments only, or no block, is not machine-checkable: the Haiku label is
 * allowed on this test and not on a run's say-so.
 * @param body the row's markdown body.
 */
export function isAcceptanceCommand(body: string): boolean {
  const section = /^#{1,6}[ \t]*Acceptance\b[^\n]*\n([\s\S]*?)(?=^#{1,6}[ \t]|(?![\s\S]))/im.exec(body);
  if (section === null) return false;
  const block = /^[ \t]*(?:```|~~~)[^\n]*\n([\s\S]*?)^[ \t]*(?:```|~~~)/m.exec(section[1] ?? "");
  return block !== null && (block[1] ?? "").split(/\r?\n/).some((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));
}

/**
 * The first row the order lists, or `null` when none parses or its tracker is not declared here. A run decides one row, the first listed, and the sweep moves on once that row leaves the set.
 * @param order the decision order whose prompt lists the rows.
 */
export function itemOf(order: Pick<DecisionOrder, "prompt">): ItemRef | null {
  const found = /^[ \t]+([a-z0-9-]*)#(\d+)\b/m.exec(order.prompt ?? "");
  const scope = found === null ? null : scopeOf(found[1] ?? "");
  return found === null || scope === null ? null : { tracker: "github", scope, id: Number(found[2]) };
}

/**
 * The repository a listed row's tracker key (`agent-org#7`) names, read from the project's declaration and never written here. The empty key and the FIRST tracker's own key
 * are the primary's. An undeclared key, or a declaration that cannot be read, is `null`: no item, and so no action.
 * @param trackerKey the part of a listed row's key before `#`, such as `agent-org`, or empty for the primary.
 */
export function scopeOf(trackerKey: string): string | null {
  try {
    return trackerRepository(homeProjectDeclaration().tracker, trackerKey);
  } catch {
    return null;
  }
}

function trackerRepository(trackers: ReturnType<typeof homeProjectDeclaration>["tracker"], trackerKey: string): string | null {
  if (trackerKey === "" || trackerKey === trackers[0]?.key) return trackers[0]?.repo ?? null;
  return trackers.find((t) => t.key === trackerKey)?.repo ?? null;
}

/** The question that picks the tier. The default is Haiku; `serveByRun` moves to Sonnet when the provider picks it or answers under its confidence floor. */
export function tierQuestion(): BriefQuestion {
  return {
    text: "Which model should decide one ready row's tier? Choose `haiku` unless the row's Acceptance or Region must be read closely to tell whether it is mechanical, then `sonnet`.",
    default: TIER_DEFAULT,
    allowed: [TIER_DEFAULT, TIER_LARGER],
  };
}

/**
 * An order never asked, an unreadable row or one no longer open gets no action, so the standing seat has the order.
 * `tier:haiku` is a label the claim path reads and not yet a named port flag, so the adapter writes it as an unnamed flag of that name.
 * @param answer the run's answer, its `answer` and `text`.
 * @param order the decision order the answer is for.
 */
export function actionsFor(answer: unknown, order: DecisionOrder): readonly DecisionAction[] {
  if (typeof answer !== "object" || answer === null) return [];
  const { answer: chosen, text } = answer as ReadyRowsAnswer;
  if (typeof chosen !== "string") return [];
  const seen = read.get(order.causeKey);
  if (seen === undefined || seen.ref === null || !seen.open) return [];
  const reason = reasonOf(text);
  if (reason === "") return [];
  return tierActions({ chosen, reason, item: seen.ref, checkable: seen.checkable });
}

function tierActions({ chosen, reason, item, checkable }: TierActionCall): readonly DecisionAction[] {
  if (chosen === SONNET_LINE) return [{ type: "post", item, kind: "tier", text: `${SONNET_PREFIX}${reason}` }];
  if (chosen !== HAIKU_LABEL || !checkable) return [];
  return [
    { type: "post", item, kind: "tier", text: `${HAIKU_TIER_LABEL}: ${reason}` },
    { type: "change", item, change: { addFlags: [HAIKU_TIER_LABEL as TicketFlag] } },
  ];
}

/**
 * A run's reason as ONE line of at most {@link REASON_MAX_CHARS}: line breaks and fences collapsed, so the line stays outside any code fence. `""` is no reason.
 * @param text the run's reason, as it answered.
 */
export function reasonOf(text: unknown): string {
  if (typeof text !== "string") return "";
  const one = text.replaceAll(/```|~~~/g, " ").replaceAll(/\s+/g, " ").trim().replace(/^Tier:\s*sonnet\s*--\s*/i, "").trim();
  return one.length > REASON_MAX_CHARS ? `${one.slice(0, REASON_MAX_CHARS - 1).trimEnd()}…` : one;
}

const readyRowsUntiered: DecisionClass = { cause: CAUSE, schema: SCHEMA, allowed: ALLOWED, buildQuestion, tierQuestion, actionsFor };
export default readyRowsUntiered;
