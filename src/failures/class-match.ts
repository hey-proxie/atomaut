/**
 * This module adds no client, key read or switch of its own.
 */
import type { Answer, DecisionDependencies } from "../decisions/decision-provider.types.ts";
import { decide, recordOutcome } from "../decisions/decision-provider.ts";

/** The answer that names no class. */
export const NONE_OF_THESE = "none-of-these";
/** At most this many classes are offered in one question; more are asked guard first, then id. */
export const FLAT_CLASS_LIMIT = 12;
/** The group of a class with no guard. */
export const NO_GUARD = "no-guard";
const FIELD_CHARS = 200;
const GUARD_KEY_CHARS = 80;
const QUESTION = "class";
const USE = "failure-class-match";

/** What a class is to this module: its definition, and the event kinds it is declared for (beyond its own `id`). */
export type MatchableClass = { id: string, name: string, guard: string | null, kinds?: readonly string[] };
/** An incident as the provider is told of it. `cause` may be a whole paragraph; only its first line is used. */
export type Incident = { kind: string, title: string, cause: string };
/** `classId` is `null` for none-of-these. `via` is `jev` only when the provider's own answer settled it. */
export type ClassMatch = { classId: string | null, via: "jev" | "none", reason?: string };

const oneLine = (text: string): string => (text.split("\n").find((line) => line.trim() !== "") ?? "").trim().slice(0, FIELD_CHARS);
/**
 * The trimmed state the provider is sent: three short fields, never a body.
 * @param incident the incident whose kind, title and first cause line are sent
 */
export const incidentState = (incident: Incident): Record<string, string> =>
  ({ kind: incident.kind.trim().slice(0, FIELD_CHARS), title: incident.title.trim().slice(0, FIELD_CHARS), cause: oneLine(incident.cause) });

/**
 * A class named `none-of-these` could not be told from the answer that names none, so it is not offered.
 * @param index the declared failure classes
 */
const offered = (index: readonly MatchableClass[]): MatchableClass[] => index.filter((c) => c.id !== NONE_OF_THESE);
const guardKey = (entry: MatchableClass): string => (entry.guard === null ? NO_GUARD : entry.guard.trim().slice(0, GUARD_KEY_CHARS) || NO_GUARD);

const describe = (entry: MatchableClass): string => `${entry.name} [guard: ${entry.guard ?? "none"}]`;
const NONE_CHOICE = "the incident is none of the known failure classes";
const asChoices = (entries: readonly MatchableClass[]): Record<string, string> =>
  ({ ...Object.fromEntries(entries.map((c) => [c.id, describe(c)])), [NONE_OF_THESE]: NONE_CHOICE });

const INSTRUCTIONS = "Which known failure class is this incident an occurrence of? Answer none-of-these unless the incident is the same way of failing as the class, not merely in the same area.";

type Step = { state: Record<string, string>, criteria: Record<string, string>, fallback: string, instructions: string };
type Settled = { value: string, answer: Answer, via: "jev" | "none" };

const groupsOf = (entries: readonly MatchableClass[]): Map<string, MatchableClass[]> => {
  const groups = new Map<string, MatchableClass[]>();
  for (const entry of entries) groups.set(guardKey(entry), [...(groups.get(guardKey(entry)) ?? []), entry]);
  return groups;
};

const result = (classId: string, settled: Settled): ClassMatch =>
  ({ classId: classId === NONE_OF_THESE ? null : classId, via: settled.via, ...(settled.answer.reason === undefined ? {} : { reason: settled.answer.reason }) });

/**
 * WHICH CLASS IS THIS INCIDENT? `classId` is the class id, or `null` when the answer is none-of-these (or nothing cleared the floor and the kind names no class): then NO label is written.
 * Never throws (`decide` does not). Pass `deps.id` (the incident's ref) so the decision log can be given its outcome later with {@link recordLabelOutcome}.
 * Without a provider, a refusal, a timeout or a low confidence, the deterministic rule answers instead.
 * @param incident the incident to classify
 * @param index the declared failure classes to choose from
 * @param deps the decision dependencies, whose id is the incident's ref
 */
export async function matchFailureClass(incident: Incident, index: readonly MatchableClass[], deps: DecisionDependencies): Promise<ClassMatch> {
  const entries = offered(index);
  const expected = classOfKind(incident.kind, entries);
  const state = incidentState(incident);
  if (entries.length > FLAT_CLASS_LIMIT) return matchByGuard(state, entries, { expected, deps });
  const settled = await ask({ state, criteria: asChoices(entries), fallback: expected?.id ?? NONE_OF_THESE, instructions: INSTRUCTIONS }, deps);
  return result(settled.value, settled);
}

async function ask({ state, instructions, criteria, fallback }: Step, deps: DecisionDependencies): Promise<Settled> {
  const decision = await decide(USE, { state, questions: { [QUESTION]: { type: "choice", instructions, criteria, fallback } }, deps });
  const answer = decision.answers[QUESTION];
  return { value: String(answer.value), answer, via: decision.via };
}

/**
 * The guard group first (a cheap, short question), then the id within it. A group answered none-of-these ends the match.
 * The class counts as the provider's only when the provider answered the id step, not the fallback.
 * @param state the trimmed incident state the provider is asked about
 * @param entries the offered classes, more than FLAT_CLASS_LIMIT of them
 * @param options the deterministic rule's class and the decision dependencies
 * @param options.expected the class the deterministic rule names for the incident, if any
 * @param options.deps the decision dependencies
 */
async function matchByGuard(state: Record<string, string>, entries: MatchableClass[], options: { expected?: MatchableClass; deps: DecisionDependencies; }): Promise<ClassMatch> {
  const { expected, deps } = options;
  const groups = groupsOf(entries);
  const groupCriteria = Object.fromEntries([...groups].map(([key, members]) => [key, `classes guarded by: ${key} (${members.map((m) => m.id).join(", ")})`]));
  const group = await ask({ state, criteria: { ...groupCriteria, [NONE_OF_THESE]: NONE_CHOICE }, fallback: expected === undefined ? NONE_OF_THESE : guardKey(expected),
    instructions: `${INSTRUCTIONS} This step names the guard group of the class.` }, deps);
  const members = groups.get(group.value);
  if (members === undefined) return result(NONE_OF_THESE, group);
  const within = await ask({ state, criteria: asChoices(members), fallback: expected !== undefined && members.includes(expected) ? expected.id : NONE_OF_THESE, instructions: INSTRUCTIONS }, deps);
  return result(within.value, { ...within, via: within.answer.fellBack ? "none" : within.via });
}

/**
 * THE DETERMINISTIC RULE: the first class declared for this exact kind, or `undefined`.
 * @param kind the incident's kind
 * @param index the declared failure classes
 */
export function classOfKind(kind: string, index: readonly MatchableClass[]): MatchableClass | undefined {
  const wanted = kind.trim();
  return wanted === "" ? undefined : offered(index).find((c) => c.id === wanted || c.kinds?.includes(wanted));
}

/**
 * RECORD WHAT A HUMAN DID TO THE LABEL THE PROVIDER CHOSE: `kept` or `removed`, on the decision log line of the incident `deps.id` named, so the floor is tuned from results. An incident the
 * provider did not class has no line to complete, which the log's reader sees as an outcome with no decision: callers record only for `via: "jev"`.
 * @param incidentId the ref of the incident whose decision line is completed
 * @param label what a human did to the label
 * @param label.labelKept true when the human kept the label, false when they removed it
 * @param deps the decision log's path, clock and diagnostic
 */
export function recordLabelOutcome(incidentId: string, { labelKept }: { labelKept: boolean; }, deps: Pick<DecisionDependencies, "logPath" | "now" | "diagnostic">): void {
  recordOutcome(USE, incidentId, { outcome: labelKept ? "kept" : "removed", deps });
}
