/**
 * Fixtures shared by the engineer-route tests: a fake provider (`rig`), the replies it sends, the rows it is asked about and the
 * request schema check. Nothing here reaches the network, a real key or a corpus.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DecisionDependencies } from "../decisions/decision-provider.types.ts";
import { decisionLogPathFrom, decisionSwitchesPath } from "../decisions/decision-provider.ts";
import { QUESTIONS, type Answers, type Route, type RouteRow } from "../routes/engineer-route.ts";
import { parseHostConfig } from "../host/host-config.ts";
import { ABSENT_ROUTING, type RoutingDeclaration } from "../project/project-config.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { freshState } from "../routes/triage-provider.ts";

export const SECRET_BODY_TEXT = "SECRET-BODY-TEXT-never-sent";
export const HOST = JSON.stringify({
  schema: 1, home: "/h", binDir: "/h/bin", primary: "a", projects: [{ id: "a", checkout: "/h/a" }],
  gh: { workers: "/h/w", leads: "/h/l", leadsHeader: [], leadsWorkspaces: [] },
});
export const withTriage = (triage?: unknown) => parseHostConfig(triage === undefined ? HOST : JSON.stringify({ ...JSON.parse(HOST), triage }));
export const JEV = { provider: "jev", keyPath: "/fake/key", minConfidence: 0.9 };

export const bodyOf = ({ region = ["src/a.ts", "src/a.test.ts"], acceptance = "pnpm test", doneWhen = ["1. The Acceptance passes."], extra = "" }: { region?: string[]; acceptance?: string | null; doneWhen?: string[]; extra?: string } = {}) =>
  `${extra}## Region\n\n\`\`\`\n${region.join("\n")}\n\`\`\`\n\n## Acceptance\n\n${acceptance === null ? "Acceptance: none -- a docs row" : `\`\`\`bash\n${acceptance}\n\`\`\``}\n\n## Done-when\n\n${doneWhen.join("\n")}\n`;
export const rowOf = (over: Partial<RouteRow> = {}): RouteRow => ({ number: 4999, title: "Rename a helper", labels: ["ready"], body: bodyOf(), ...over });

/** The probabilities a test sets directly (#4875): P(yes) for a yes/no question and P(level) for the score, keyed by its 1-based level. */
export type Distribution = { mechanical?: number; subsystems?: number; debugging?: number; score?: Record<number, number> };
export type Given = Partial<Record<keyof Answers, string | number>> & { confidence?: number; low?: keyof Answers; p?: Distribution };
export const CLEAN_HAIKU = { mechanical: "yes", subsystems: "no", debugging: "no", score: 2 };
/**
 * The API's score is the level's position from zero and fractional: level 2 comes back as `1.04`.
 * @param level the 1-based level to convert
 */
export const positionOf = (level: number): number => level - 1 + 0.04;
export const SCORE_LEVELS = [1, 2, 3, 4, 5];
/**
 * TypeSafe's own formula, `confidence = (p_max - 1/n) / (1 - 1/n)` (docs.typesafe.ai/confidence): what a reply's confidence is of the distribution it carries.
 * @param pMax the largest probability in the distribution
 * @param n how many options the distribution is over
 */
export const confidenceOf = (pMax: number, n: number): number => (pMax - 1 / n) / (1 - 1 / n);

/**
 * WHAT THE API'S OPENAPI DOCUMENT REQUIRES OF A QUESTION, copied from `components.schemas.ChoiceQuestion` and `ScoreQuestion` of https://api.typesafe.ai/openapi.json (read 2026-10-10,
 * version 0.2.0), the parts a request can break: `criteria` is required; a choice's is an OBJECT of descriptions by choice, a score's an ORDERED ARRAY of at least one level; a
 * description is a string, an object or an array (a choice's may also be null); `type` is the constant. One invalid question rejects the whole request, so {@link violation}
 * returns the first, or `null`.
 */
export type Schema = { type?: string; const?: unknown; anyOf?: Schema[]; properties?: Record<string, Schema>; required?: string[]; items?: Schema; additionalProperties?: Schema | boolean; minItems?: number };
export const TEXT_OBJECT_OR_ARRAY: Schema[] = [{ type: "string" }, { type: "object", additionalProperties: true }, { type: "array", items: {} }];
export const OPENAPI_QUESTIONS: Readonly<Record<"choice" | "score", Schema>> = {
  choice: { type: "object", required: ["criteria", "type"], properties: { type: { type: "string", const: "choice" }, instructions: { anyOf: [...TEXT_OBJECT_OR_ARRAY, { type: "null" }] },
    criteria: { type: "object", additionalProperties: { anyOf: [...TEXT_OBJECT_OR_ARRAY, { type: "null" }] } } } },
  score: { type: "object", required: ["criteria", "type"], properties: { type: { type: "string", const: "score" }, instructions: { anyOf: [...TEXT_OBJECT_OR_ARRAY, { type: "null" }] },
    criteria: { type: "array", minItems: 1, items: { anyOf: TEXT_OBJECT_OR_ARRAY } } } },
};

export const kindOf = (value: unknown): string => (value === null ? "null" : Array.isArray(value) ? "array" : typeof value);

export const ON = JSON.stringify({ "model-routing": true });

export const choice = (value: string) => ({ type: "choice", choice: value, confidence: 0.95, probabilities: { [value]: 0.975, [value === "yes" ? "no" : "yes"]: 0.025 } });
/**
 * A reply with one question's distribution emptied: an answer that was well formed and carried no probabilities, which is "not given" and never a probability of zero.
 * @param body the reply to change
 * @param body.answers the reply's answers, by question
 * @param name the question whose probabilities are emptied
 */
export const withoutProbabilities = (body: { answers: Record<string, object> }, name: string) => ({ ...body, answers: { ...body.answers, [name]: { ...body.answers[name], probabilities: {} } } });

/**
 * The OUTCOME line, as against the REQUEST line: a request line's `outcome` is the provider having been asked, not a route.
 * @param entry a decision-log line
 * @param entry.outcome the line's outcome, when it has one
 * @param entry.answers the provider's answers, which a request line carries
 */
export const isOutcomeLine = (entry: { outcome?: string; answers?: unknown }): boolean => entry.outcome !== undefined && entry.answers === undefined;

/**
 * The outcome line `routeEngineer` appended for the row, as a person reads it.
 * @param r the rig whose log is read
 */
export const outcomeOf = (r: ReturnType<typeof rig>): string => r.log().filter(isOutcomeLine).at(-1).outcome;
type RigOpts = { triage?: unknown; switches?: string; body?: unknown; haikuSwitch?: string; throws?: boolean; validates?: boolean; fetch?: unknown };

/**
 * A fake provider: with `validates`, a body the API's schema would refuse gets HTTP 422, as the API answers it. The routing is pinned to the absent declaration, because routeEngineer otherwise reads the home project's routing block.
 * @param opts the provider's reply and the switches it runs under
 * @param opts.triage the host's triage provider, when one is declared
 * @param opts.switches the decision switches file's contents, when there is one
 * @param opts.body the reply the fake provider sends
 * @param opts.haikuSwitch the Haiku switch file's contents
 * @param opts.throws whether the fake provider fails the call
 * @param opts.validates whether the fake checks each request against the API's schema
 * @param opts.fetch a fetch to use in place of the fake
 */
export function rig(opts: RigOpts = {}) {
  const dir = tmpDir("engineer-route-");
  const haikuSwitch = writeRigFiles(dir, opts);
  let calls = 0;
  const countCall = () => (calls += 1);
  const sent: unknown[] = [];
  const reads: string[] = [];
  const logPath = decisionLogPathFrom(join(dir, "state", "wake-ledger"));
  const deps = rigDeps({ dir, opts, haikuSwitch, reads, logPath, fake: fakeFetchOf(opts, sent, countCall) });
  return { deps, calls: () => calls, sent, reads, log: () => readLog(logPath), logPath };
}

function writeRigFiles(dir: string, opts: RigOpts): string {
  if (opts.switches !== undefined) {
    mkdirSync(join(dir, ".agent-org"));
    writeFileSync(decisionSwitchesPath(dir), opts.switches);
  }
  const haikuSwitch = join(dir, "haiku-tier.json");
  writeFileSync(haikuSwitch, opts.haikuSwitch ?? '{ "enabled": true }');
  return haikuSwitch;
}

function fakeFetchOf(opts: RigOpts, sent: unknown[], countCall: () => number): typeof fetch {
  return (async (_url: string, init: { body: string }) => {
    countCall();
    if (opts.throws) throw new Error("connection refused");
    sent.push(JSON.parse(init.body));
    if (opts.validates && violation(sent.at(-1)) !== null) return { ok: false, status: 422, json: async () => ({ detail: [{ type: "missing", msg: violation(sent.at(-1)) }] }) };
    return { ok: true, status: 200, json: async () => opts.body ?? reply({}) };
  }) as unknown as typeof fetch;
}

function rigDeps({ dir, opts, haikuSwitch, reads, logPath, fake }: { dir: string; opts: RigOpts; haikuSwitch: string; reads: string[]; logPath: string; fake: typeof fetch }): DecisionDependencies & { haikuSwitchPath: string; routing: RoutingDeclaration } {
  return {
    host: withTriage(opts.triage), fetch: opts.fetch === undefined ? fake : opts.fetch as typeof fetch, state: freshState(), timeoutMs: 50, diagnostic: () => {}, switchesPath: decisionSwitchesPath(dir), logPath, now: () => 1_000,
    readKey: (path) => readFakeKey(reads, path), haikuSwitchPath: haikuSwitch, routing: ABSENT_ROUTING,
  };
}

function readFakeKey(reads: string[], path: string): string {
  reads.push(path);
  return "tsk-FAKE";
}

function readLog(logPath: string) {
  return existsSync(logPath) ? readFileSync(logPath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
}

/**
 * The provider's reply for a set of answers; `low` names the one question answered under the floor, and `p` sets a question's probabilities outright.
 * A question answered under the floor keeps its probabilities, so the route still reads them.
 * @param given the answers to give
 */
export function reply(given: Given) {
  const base = { ...CLEAN_HAIKU, ...given };
  const answers = Object.fromEntries((Object.keys(QUESTIONS) as (keyof Answers)[]).map((name) => {
    const confidence = name === given.low ? 0.5 : given.confidence ?? 0.95;
    if (name === "score") return [name, scoreReply(base.score as number, confidence, given.p?.score)];
    return [name, choiceReply(base[name] as string, confidence, given.p?.[name])];
  }));
  return { answers };
}

/**
 * A score reply, its probabilities keyed by zero-based position as the API's are: the level at `confidence` with the rest spread evenly, or the levels set outright.
 * @param level the 1-based level the score is
 * @param confidence the reply's confidence
 * @param levels the probability of each level, when set outright
 */
export function scoreReply(level: number, confidence: number, levels?: Record<number, number>) {
  const pMax = levels === undefined ? 0.2 + 0.8 * confidence : Math.max(...Object.values(levels));
  const by = Object.fromEntries(SCORE_LEVELS.map((at) => [at, levels === undefined ? (at === level ? pMax : (1 - pMax) / (SCORE_LEVELS.length - 1)) : levels[at] ?? 0]));
  const top = Number(Object.entries(by).sort(([, a], [, b]) => b - a)[0][0]);
  const probabilities = Object.fromEntries(Object.entries(by).map(([at, p]) => [String(Number(at) - 1), p]));
  return { type: "score", score: positionOf(top), confidence: levels === undefined ? confidence : confidenceOf(pMax, SCORE_LEVELS.length), probabilities };
}

/**
 * A yes/no reply: the chosen answer at `confidence` (its probability follows from the formula), or P(yes) set outright, in which case the confidence follows from IT.
 * @param chosen the answer chosen, yes or no
 * @param confidence the reply's confidence
 * @param pYes P(yes), when set outright
 */
export function choiceReply(chosen: string, confidence: number, pYes?: number) {
  if (pYes !== undefined) return { type: "choice", choice: pYes >= 0.5 ? "yes" : "no", confidence: confidenceOf(Math.max(pYes, 1 - pYes), 2), probabilities: { yes: pYes, no: 1 - pYes } };
  const pChosen = 0.5 + confidence / 2;
  return { type: "choice", choice: chosen, confidence, probabilities: { [chosen]: pChosen, [chosen === "yes" ? "no" : "yes"]: 1 - pChosen } };
}

export function violation(sent: unknown): string | null {
  const questions = (sent as { questions?: Record<string, { type?: string; instructions?: unknown }> } | null)?.questions;
  if (typeof questions !== "object" || questions === null) return "questions: required";
  for (const [name, question] of Object.entries(questions)) {
    const found = questionViolation(name, question);
    if (found !== null) return found;
  }
  return null;
}

function questionViolation(name: string, question: { type?: string; instructions?: unknown }): string | null {
  if (typeof question?.instructions !== "string") return `${name}.instructions: required`;
  if (question.type !== "score" && question.type !== "choice") return `${name}.type: not a question type`;
  return mismatch(question, OPENAPI_QUESTIONS[question.type], name);
}

/**
 * The first way `value` is not what `schema` says, or `null`: the subset of JSON Schema the two question schemas use, nothing more.
 * @param value the value to check
 * @param schema the schema it must match
 * @param at where in the document the value sits
 */
export function mismatch(value: unknown, schema: Schema, at: string): string | null {
  if (schema.anyOf !== undefined) return noneOfAlternatives(value, schema.anyOf, at);
  if (schema.type !== undefined && kindOf(value) !== schema.type) return `${at}: ${kindOf(value)} is not ${schema.type}`;
  if ("const" in schema && value !== schema.const) return `${at}: not ${JSON.stringify(schema.const)}`;
  if (Array.isArray(value)) return itemMismatch(value, schema, at);
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const missing = (schema.required ?? []).find((name) => record[name] === undefined);
  if (missing !== undefined) return `${at}.${missing}: required`;
  return propertyMismatches(record, schema, at);
}

function propertyMismatches(record: Record<string, unknown>, schema: Schema, at: string): string | null {
  const each = typeof schema.additionalProperties === "object" ? schema.additionalProperties : undefined;
  return Object.entries(record).map(([name, value]) => {
    const sub = schema.properties?.[name] ?? each;
    return sub === undefined ? null : mismatch(value, sub, `${at}.${name}`);
  }).find((found) => found !== null) ?? null;
}

/**
 * The way a value matches none of `alternatives`, or `null` when it matches one of them.
 * @param value the value to check
 * @param alternatives the schema's alternatives
 * @param at where in the document the value sits
 */
export function noneOfAlternatives(value: unknown, alternatives: Schema[], at: string): string | null {
  if (alternatives.some((alternative) => mismatch(value, alternative, at) === null)) return null;
  return `${at}: ${kindOf(value)} is none of ${alternatives.map((a) => a.type).join(", ")}`;
}

/**
 * The way an array value is not what its schema says: fewer items than it needs, or an item that mismatches.
 * @param value the array value
 * @param schema the schema of the array's items
 * @param at where in the document the value sits
 */
export function itemMismatch(value: unknown[], schema: Schema, at: string): string | null {
  if (value.length < (schema.minItems ?? 0)) return `${at}: needs at least ${schema.minItems} items`;
  return value.map((item, i) => mismatch(item, schema.items ?? {}, `${at}[${i}]`)).find((found) => found !== null) ?? null;
}

export const CHOICE: RoutingDeclaration = { ...ABSENT_ROUTING, question: "choice" };

/**
 * The route question's reply: P(route) set outright, the pick the likeliest, its confidence what TypeSafe's formula gives of three options.
 * @param given the probability of each route, keyed by route
 * @param over the other answers, as `reply` takes them
 */
export function routeReply(given: Record<string, number>, over: Given = {}) {
  const [pick, pMax] = Object.entries(given).sort(([, a], [, b]) => b - a)[0];
  const route = { type: "choice", choice: pick, confidence: confidenceOf(pMax, 3), probabilities: given };
  return { answers: { ...reply(over).answers, route } };
}
/** Probabilities over the three routes with `route` at `probability` and the remainder split 2:1 over the others, so `route` is the likeliest for any `probability` over 0.4. */
export function at(route: Route, probability: number): Record<string, number> {
  const others = (["haiku/high", "sonnet/medium", "sonnet/high"] as Route[]).filter((r) => r !== route);
  return { [route]: probability, [others[0]]: (1 - probability) * (2 / 3), [others[1]]: (1 - probability) / 3 };
}
