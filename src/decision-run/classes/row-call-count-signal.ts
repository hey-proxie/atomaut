// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions of the order and the item the port reads; nothing here spawns a process or writes anything.
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { homeProjectDeclaration, toolRepoIn as toolRepositoryIn } from "../../project/project-config.ts";
import { formatRowCallCountAssessment } from "../../work-gate/row-call-count-assessment.ts";
import type { ItemRef, TicketFlag, TicketItem, TicketPort } from "../../ticket-port/port.ts";
import type { BriefQuestion } from "../brief.types.ts";
import type { DecisionAction, DecisionClass, DecisionOrder } from "../registry.types.ts";

export const CAUSE = "row-call-count-signal";
export const ROW_TRACKER = "github";
/** Null on a project that declares no tool repository: no order then names a row of it, and every one is the standing seat's. */
export const ROW_SCOPE = toolRepositoryIn(homeProjectDeclaration().code);

/** The answers, and the one given when the run has nothing to add: the seat's own default. */
export const ONE_UNIT = "one-unit";
export const SPLIT = "split";
export const ESCALATE = "escalate";
export const ALLOWED = [ONE_UNIT, SPLIT, ESCALATE] as const;
/** `one-unit` is the default, because the sampled cases were all "don't split": a run that cannot decide returns the order, and the seat is not woken twice. */
export const DEFAULT_ANSWER = ONE_UNIT;

/** The state a claimed row is in (the port names it as the claim label does): the order's gap is a claim, and a row that left it has nothing to decide. */
export const CLAIMED_STATE: string = CLAIM_LABEL;

/** The tiers, and the one a run starts at when the tier question is not asked or not answered. A run is never a standing seat, so nothing is above Sonnet. */
export const TIER_DEFAULT = "haiku";
export const TIER_LARGER = "sonnet";
/** From this many calls the tier question says a wrong `one-unit` leaves a very long claim alone, so a low-confidence pick is worth the larger model. */
export const CALLS_FOR_LARGER_TIER = 300;
/** The most of a run's reason that is posted, in characters: a verdict is a sentence or two, and the row is read by a person. */
export const REASON_CAP_CHARS = 1200;

/** What this class adds to the shared prefix, from the product-manager brief's "sized to finish" section, and the most it may be in bytes. */
export const ROLE_EXCERPT_CAP_BYTES = 1024;
export const ROLE_EXCERPT = [
  "## row-call-count-signal: split the row, or say it is one unit",
  "A claimed row past about 100 calls is a split CANDIDATE, never an automatic split. Answer `one-unit` when the work is genuinely one thing (its Region is",
  "one module and its Acceptance one command); answer `split` only when the row names two deliverables that could merge apart; answer `escalate` when",
  "you cannot tell from the row. Scope added mid-claim is a new row, never a reason to split the old one. A split is a Region and Acceptance rewrite",
  "that the seat does: you never file rows. Give the reason in one or two sentences.",
].join("\n");

/** The gap is gone: the row is no longer a claim, so there is nothing to decide. */
export class GapGoneError extends Error {
  constructor(item: ItemRef, why: string) {
    super(`row-call-count-signal: ${item.scope}#${item.id} ${why}`);
    this.name = "GapGoneError";
  }
}

/**
 * The row an order names by the number at the end of its key. The class shape hands over no repository, so the row's tracker and scope are ROW_TRACKER and ROW_SCOPE, the first tracker's: a project whose rows live elsewhere gets `no-action` from `applicable` and its seat. An order naming a set of rows reads as no row, so only an order naming one row is served by a run.
 *
 * @param order the order whose key names the row
 */
const rowOf = (order: Pick<DecisionOrder, "causeKey">): ItemRef | null => {
  const found = /\/(\d+)$/.exec(order.causeKey);
  return found === null || ROW_SCOPE === null ? null : { tracker: ROW_TRACKER, scope: ROW_SCOPE, id: Number(found[1]) };
};

function buildQuestion(order: DecisionOrder, port: Pick<TicketPort, "readItem">): BriefQuestion {
  const item = claimedRow(order, port);
  const calls = callsNamedIn(order);
  return {
    text: `${item.ref.scope}#${item.ref.id} is claimed and its session has made ${calls ?? "more than the threshold of"} calls. Is it ONE UNIT that cannot reasonably be split smaller, `
      + "or should it be SPLIT? Read the row's Region and Acceptance in the body above. Answer `one-unit`, `split` or `escalate` and give the reason in one or two sentences.",
    default: DEFAULT_ANSWER,
    allowed: ALLOWED,
  };
}

/**
 * The claimed row the order names, read through the port. The claim is checked here, before any run starts, because `actionsFor` is handed no item: a gone claim throws `GapGoneError`, and `serveByRun` falls back to the seat. `applyDecision`'s own re-read refuses a row that changed since.
 *
 * @param order the order whose key names the row
 * @param port the ticket port the row is read through
 */
function claimedRow(order: DecisionOrder, port: Pick<TicketPort, "readItem">): TicketItem {
  const ref = rowOf(order);
  if (ref === null) throw new GapGoneError({ tracker: ROW_TRACKER, scope: ROW_SCOPE ?? "", id: 0 }, "is not named by the order's key, or the project declares no repository for it");
  const item = port.readItem(ref);
  if (item === null) throw new GapGoneError(ref, "could not be read, so nothing is decided on a guess");
  if (item.state !== CLAIMED_STATE) throw new GapGoneError(ref, `is ${item.state ?? "in no state"}, not ${CLAIMED_STATE}: the claim the signal named is gone`);
  return item;
}

/**
 * The count the order's prompt names for its one row (`#908 (worker-x, 143 calls)`), or `null`: a count that cannot be read is never guessed.
 *
 * @param order the order whose prompt names the count
 */
export function callsNamedIn(order: Pick<DecisionOrder, "prompt">): number | null {
  const found = /\((?:[^,()]+), (\d+) calls\)/.exec(order.prompt ?? "");
  return found === null ? null : Number(found[1]);
}

/**
 * The tier question: Haiku unless the provider picks Sonnet or answers under its floor (`serve-by-run`'s `tierFor`).
 *
 * @param order the order whose prompt names the call count
 */
function tierQuestion(order: DecisionOrder): BriefQuestion {
  const calls = callsNamedIn(order);
  const isLong = calls !== null && calls >= CALLS_FOR_LARGER_TIER;
  return {
    text: `Does deciding split-or-not for this row need the larger model? A wrong \`one-unit\` leaves a long claim alone${isLong ? `, and this one is at ${calls} calls (${CALLS_FOR_LARGER_TIER} or more)` : ""}. `
      + `Answer ${TIER_LARGER} only when the row's body is long or its Region unclear; otherwise ${TIER_DEFAULT}.`,
    default: TIER_DEFAULT,
    allowed: [TIER_DEFAULT, TIER_LARGER],
  };
}

const reasonOf = (answer: Record<string, unknown>): string => {
  const raw = typeof answer.text === "string" ? answer.text : (typeof answer.reason === "string" ? answer.reason : "");
  return raw.trim().slice(0, REASON_CAP_CHARS);
};

/**
 * Turns the provider's answer into the board's actions. `split` and `escalate` post the reason and hand the order back to the standing seat with an `answer-owed` flag, and add no marker, because a split is a Region and Acceptance rewrite the seat makes: a run never files rows.
 *
 * @param answer the provider's answer, of any shape
 * @param order the order the answer is for
 */
function actionsFor(answer: unknown, order: DecisionOrder): readonly DecisionAction[] {
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) return [];
  const record = answer as Record<string, unknown>;
  const chosen = record.answer;
  if (typeof chosen !== "string" || !(ALLOWED as readonly string[]).includes(chosen)) return [];
  const item = rowOf(order);
  const reason = reasonOf(record);
  if (item === null || reason === "") return [];
  if (chosen === ONE_UNIT) return oneUnitPost(item, order, reason);
  return handBackActions(item, order, `${chosen}: ${reason}`);
}

function handBackActions(item: ItemRef, order: DecisionOrder, text: string): readonly DecisionAction[] {
  const owed: TicketFlag = `answer-owed:${typeof order.session === "string" && order.session !== "" ? order.session : "product-manager"}`;
  return [
    { type: "post", item, kind: "decision", text },
    { type: "change", item, change: { addFlags: [owed] } },
  ];
}

/**
 * Posts the reason in the shape the doubling guard reads back, so the row stays exempt until its calls double. The marker and `calls=N` are what that guard compares; a prompt that names no count posts the reason alone, and the row signals again.
 *
 * @param item the row the reason is posted on
 * @param order the order whose prompt names the call count
 * @param reason the reason the run gave
 */
function oneUnitPost(item: NonNullable<ReturnType<typeof rowOf>>, order: DecisionOrder, reason: string): readonly DecisionAction[] {
  const calls = callsNamedIn(order);
  const text = calls === null ? reason : formatRowCallCountAssessment({ calls, split: false, note: reason });
  return [{ type: "post", item, kind: "decision", text }];
}

/** Nothing is switched on by this file: the class runs only where a project's `seats.json` says `run` for it, and removing that one-line entry reverts it. */
const rowCallCountSignal: DecisionClass = {
  cause: CAUSE,
  schema: {
    type: "object",
    required: ["answer", "text"],
    properties: { answer: { type: "string", enum: [...ALLOWED] }, text: { type: "string" } },
  },
  allowed: ALLOWED,
  buildQuestion,
  tierQuestion,
  actionsFor,
};

export default rowCallCountSignal;
