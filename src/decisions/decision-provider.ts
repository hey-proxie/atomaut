/**
 * Every use of the structured-decision provider goes through `decide`, so no use grows its own client, key read or switch. A caller asks small atomic questions over a trimmed state
 * of a few fields, never an agent-written body. Nothing here merges, approves, grants or acts: the provider only routes and classifies, and a caller turns an answer into an action
 * in its own code. The provider and its key come from the host's triage block, never from the switches file. `triage-provider.ts` imports `decide` back for `triageOrder`: a cycle
 * that is safe only because neither module uses the other at load, only inside a call.
 */
import { readFileSync } from "node:fs";

import { answered, unasked } from "../decision-provider/answers.ts";
import { writeIfAsked } from "../decision-provider/decision-log-writing.ts";
import type { DecisionUse } from "../decision-provider/decision-uses.ts";
import { DECISION_USES } from "../decision-provider/decision-uses.ts";
import { floorsOf, readSwitchesChecked } from "../decision-provider/project-files.ts";
import { DEFAULT_TRIAGE_MIN_CONFIDENCE } from "../host/host-config.ts";
import { askProvider, printDiagnostic, processState,TRIAGE_UNAVAILABLE } from "../routes/triage-provider.ts";
import type { ProviderQuestion } from "../routes/triage-provider.types.ts";
import type { DecideCall, Decision, DecisionDependencies, DecisionRequest, Environment, Question, SwitchesReading, WithEnvironment } from "./decision-provider.types.ts";
export { OUTCOME_ASKED } from "../decision-provider/decision-log-reading.ts";

/** More than this is not a trimmed state, and is not sent. */
export const MAX_STATE_BYTES = 4096;

const wire = (question: Question): ProviderQuestion => question.type === "choice"
  ? { type: "choice", instructions: question.instructions, criteria: question.criteria }
  : { type: "score", instructions: question.instructions, criteria: question.levels };

/**
 * ASK THE PROVIDER A SET OF ATOMIC QUESTIONS, OR TAKE THE DETERMINISTIC RULE. Never throws, never asks when the use is off, and always returns a value for every question:
 * the provider's when it answered at or over the floor, the question's `fallback` otherwise. The error is not carried into the diagnostic line: it may name a path, and a read
 * that failed has already cost the provider its say.
 *
 * @param use the routing being decided
 * @param given the state, the questions and the caller's dependencies
 * @param given.state the small structured state the questions are asked about
 * @param given.questions the questions to ask, by name
 * @param given.deps the caller's dependencies: the host, the switches, the log and the clock
 */
export async function decide(use: DecisionUse, { state, questions, deps: dependencies }: DecisionRequest): Promise<Decision> {
  try {
    return await decideAsked({ use, state, questions, dependencies });
  } catch {
    (dependencies.diagnostic ?? printDiagnostic)(`atomaut: decision-provider: the ${use} decision failed, so it takes its deterministic rule`);
    return unasked(use, questions, "the decision read failed");
  }
}

async function decideAsked({ use, state, questions, dependencies }: DecideCall): Promise<Decision> {
  const environment = environmentOf(dependencies);
  const early = earlyRefusal(use, questions, dependencies);
  if (early !== null) return early;
  const { switches, unusable } = switchesOf(dependencies, environment);
  if (switches[use] !== true) return unasked(use, questions, unusable ? "the use is switched off: the switches file could not be used" : "the use is switched off");
  if (Buffer.byteLength(JSON.stringify(state)) > MAX_STATE_BYTES) return unasked(use, questions, "the state is too large to send");
  return askedDecision({ use, state, questions, dependencies, environment });
}

function environmentOf(dependencies: DecisionDependencies): Environment {
  const { diagnostic = printDiagnostic, state = processState, read = readFileSync } = dependencies;
  return { diagnostic, state, read };
}

async function askedDecision({ use, state, questions, dependencies, environment }: DecideCall & WithEnvironment): Promise<Decision> {
  const floors = floorsOf(dependencies.switchesPath, environment);
  const reply = await askProvider({ state, questions: Object.fromEntries(Object.entries(questions).map(([name, q]) => [name, wire(q)])) }, dependencies);
  const decision = "failed" in reply ? unasked(use, questions, reply.failed) : answered({ use, questions, raw: reply.answers, floorDefault: dependencies.host.triage?.minConfidence ?? DEFAULT_TRIAGE_MIN_CONFIDENCE, floors });
  writeIfAsked({ decision, state, dependencies, now: dependencies.now ?? Date.now, diagnostic: environment.diagnostic, asked: !("failed" in reply) || reply.failed !== TRIAGE_UNAVAILABLE });
  return decision;
}

/**
 * The deterministic rule this use takes BEFORE the provider is asked: a use this tool does not know, no
 * question asked, or no triage provider declared. `null` when the use is askable.
 *
 * @param use the routing being decided
 * @param questions the questions asked of the provider
 * @param dependencies the caller's dependencies, whose `host` names the triage provider
 * @returns the deterministic rule's decision, or `null` when the provider may be asked
 */
function earlyRefusal(use: DecisionUse, questions: Readonly<Record<string, Question>>, dependencies: DecisionDependencies): Decision | null {
  if (!DECISION_USES.includes(use)) return unasked(use, questions, "the use is not one this tool knows");
  if (Object.keys(questions).length === 0) return unasked(use, questions, "no question was asked");
  if (dependencies.host.triage?.provider !== "jev") return unasked(use, questions, "no triage provider is declared");
  return null;
}

/**
 * The switches this use is switched by: the ones the caller gave, else the ones in the switches file the
 * caller named (read here, and only here), else none. `unusable` says the file was there and could not be
 * used, which the switched-off reason names.
 *
 * @param dependencies the caller's dependencies, whose `switches` and `switchesPath` these are
 * @param environment the diagnostic, state and reader the switches file is read with
 * @returns the switches and whether their file could not be used
 */
function switchesOf(dependencies: DecisionDependencies, environment: Environment): SwitchesReading {
  const file = dependencies.switches !== undefined || dependencies.switchesPath === undefined ? undefined : readSwitchesChecked(dependencies.switchesPath, environment);
  return { switches: dependencies.switches ?? file?.switches ?? {}, unusable: file?.unusable ?? false };
}
