/**
 * Split out of `src/engineer-route.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: ABSENT_SNAPSHOT, CHOICE, CLEAN, CLEAN_HAIKU, DAY_MS, DEFAULTING, Distribution, FOUR_FILES, Given, HOST, JEV, MANY, MERGED, NO_TEST_FILE, ON, OPENAPI_QUESTIONS, RECORDED_200, RECORDED_MECHANICAL, RECORDED_SCORE, ROUTED, ROW_REF, SCORE_LEVELS, SECRET_BODY_TEXT, SMALL, Schema, SentQuestion, TESTS_FIRST, TEXT_OBJECT_OR_ARRAY, WIDE_BODY, WINDOW_ON, armLine, at, atLevel, bodyOf, choice, choiceReply, choose, chooseDefaulting, confidenceOf, files, isOutcomeLine, itemMismatch, kindOf, levelsOf, mismatch, noneOfAlternatives, outcomeLine, outcomeOf, positionOf, postedQuestions, redHead, reply, rig, routeReply, routedIdsOf, rowOf, run, scoreReply, sizedBy, violation, withTriage, withoutProbabilities.
 */
// @ts-check

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  decisionLogPathFrom, decisionSwitchesPath, type DecisionDeps,
} from "./decision-provider.ts";
import {
  type Readings, fallbackWindow, routeEngineer, QUESTIONS, pickedOf, type Answers, type Route,
  type RouteRow,
} from "./engineer-route.ts";
import { parseHostConfig } from "./host-config.ts";
import { ABSENT_ROUTING, type RoutingDeclaration } from "./project-config.ts";
import { tmpDir } from "./lib/tmp-fixture.ts";
import { freshState } from "./triage-provider.ts";
import { HAIKU_MODEL_ID } from "./worker-profile.ts";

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

export /** The probabilities a test sets directly (#4875): P(yes) for a yes/no question and P(level) for the score, keyed by its 1-based level. */
type Distribution = { mechanical?: number; subsystems?: number; debugging?: number; score?: Record<number, number> };

export type Given = Partial<Record<keyof Answers, string | number>> & { confidence?: number; low?: keyof Answers; p?: Distribution };

export const CLEAN_HAIKU = { mechanical: "yes", subsystems: "no", debugging: "no", score: 2 };

export /** The API's score is the level's POSITION from zero and fractional (agent-org#564): level 2 comes back `1.04`, not `2`. `score` in a {@link Given} is the 1-based level. */
const positionOf = (level: number): number => level - 1 + 0.04;

export const SCORE_LEVELS = [1, 2, 3, 4, 5];

export /** TypeSafe's own formula, `confidence = (p_max - 1/n) / (1 - 1/n)` (docs.typesafe.ai/confidence): what a reply's confidence is of the distribution it carries. */
const confidenceOf = (pMax: number, n: number): number => (pMax - 1 / n) / (1 - 1 / n);

export /**
 * WHAT THE API'S OPENAPI DOCUMENT REQUIRES OF A QUESTION, copied from `components.schemas.ChoiceQuestion` and `ScoreQuestion` of https://api.typesafe.ai/openapi.json (read 2026-10-10,
 * version 0.2.0), the parts a request can break: `criteria` is required; a choice's is an OBJECT of descriptions by choice, a score's an ORDERED ARRAY of at least one level; a
 * description is a string, an object or an array (a choice's may also be null); `type` is the constant. One invalid question rejects the whole request, so {@link violation}
 * returns the first, or `null`.
 */
type Schema = { type?: string; const?: unknown; anyOf?: Schema[]; properties?: Record<string, Schema>; required?: string[]; items?: Schema; additionalProperties?: Schema | boolean; minItems?: number };

export const TEXT_OBJECT_OR_ARRAY: Schema[] = [{ type: "string" }, { type: "object", additionalProperties: true }, { type: "array", items: {} }];

export const OPENAPI_QUESTIONS: Readonly<Record<"choice" | "score", Schema>> = {
  choice: { type: "object", required: ["criteria", "type"], properties: { type: { type: "string", const: "choice" }, instructions: { anyOf: [...TEXT_OBJECT_OR_ARRAY, { type: "null" }] },
    criteria: { type: "object", additionalProperties: { anyOf: [...TEXT_OBJECT_OR_ARRAY, { type: "null" }] } } } },
  score: { type: "object", required: ["criteria", "type"], properties: { type: { type: "string", const: "score" }, instructions: { anyOf: [...TEXT_OBJECT_OR_ARRAY, { type: "null" }] },
    criteria: { type: "array", minItems: 1, items: { anyOf: TEXT_OBJECT_OR_ARRAY } } } },
};

export const kindOf = (value: unknown): string => (value === null ? "null" : Array.isArray(value) ? "array" : typeof value);

export const ON = JSON.stringify({ "model-routing": true });

export /** A distribution over the five levels with `level` holding `p` and the rest spread evenly: a score of that level, as sure as `p`. */
const atLevel = (level: number, p: number): Record<string, number> =>
  Object.fromEntries(SCORE_LEVELS.map((at) => [String(at), at === level ? p : (1 - p) / (SCORE_LEVELS.length - 1)]));

export /** P(level) for the levels given; the rest of the distribution is the remainder spread over the levels not named, so the total is 1. */
const levelsOf = (given: Record<number, number>): Record<string, number> => {
  const unnamed = SCORE_LEVELS.filter((at) => !(at in given));
  const rest = (1 - Object.values(given).reduce((a, b) => a + b, 0)) / unnamed.length;
  return Object.fromEntries(SCORE_LEVELS.map((at) => [String(at), at in given ? given[at] : rest]));
};

export const CLEAN: Readings = { mechanical: 0.95, subsystems: 0.05, debugging: 0.05, score: atLevel(2, 0.9) };

export const SMALL = { regionFiles: 2 };

export const MANY = { regionFiles: 4 };

export /** What a provider-ABSENT route is, recorded from `origin/main` at 5f4b499 BEFORE the criteria became structured (#4752): the route, its profile, and the one log line it wrote. */
const ABSENT_SNAPSHOT = "[{\"region\":[\"src/a.ts\",\"src/a.test.ts\"],\"routed\":{\"route\":\"sonnet/medium\",\"via\":\"fallback\",\"why\":\"no triage provider is declared\",\"profile\":{\"kind\":\"claude\",\"model\":\"sonnet\",\"effort\":\"medium\",\"autocompactWindow\":200000,\"why\":\"a small row with a command Acceptance (a11ign/a11ign#4629): medium effort is enough to build it\"},\"reason\":\"no triage provider is declared\"},\"log\":[{\"use\":\"model-routing\",\"id\":\"row-4999\",\"outcome\":\"route sonnet/medium window 200k via fallback (no triage provider is declared)\",\"reason\":\"no triage provider is declared\",\"at\":1000}],\"calls\":0,\"reads\":[]},{\"region\":[\"src/\"],\"routed\":{\"route\":\"sonnet/high\",\"via\":\"fallback\",\"why\":\"no triage provider is declared\",\"profile\":null,\"reason\":\"no triage provider is declared\"},\"log\":[{\"use\":\"model-routing\",\"id\":\"row-4999\",\"outcome\":\"route sonnet/high window 200k via fallback (no triage provider is declared)\",\"reason\":\"no triage provider is declared\",\"at\":1000}],\"calls\":0,\"reads\":[]},{\"region\":[\"a\",\"b\",\"c\",\"d\"],\"routed\":{\"route\":\"sonnet/high\",\"via\":\"fallback\",\"why\":\"no triage provider is declared\",\"profile\":null,\"reason\":\"no triage provider is declared\"},\"log\":[{\"use\":\"model-routing\",\"id\":\"row-4999\",\"outcome\":\"route sonnet/high window 200k via fallback (no triage provider is declared)\",\"reason\":\"no triage provider is declared\",\"at\":1000}],\"calls\":0,\"reads\":[]}]";

export /** The 200 the API answered the first valid request with (2026-10-09T23:10Z): a zero-based, fractional score, and a choice under the floor. Recorded, not invented. */
const RECORDED_SCORE = { type: "score", score: 0.04, confidence: 0.97,
  legend: { 0: "one stated edit in one file", 1: "a few independent edits", 2: "a new small unit with a test", 3: "several subsystems", 4: "a design with open questions" },
  probabilities: { 0: 0.98, 1: 0.01, 2: 0.01, 3: 0.0, 4: 0.0 } };

export const RECORDED_MECHANICAL = { type: "choice", choice: "yes", confidence: 0.44, probabilities: { yes: 0.72, no: 0.28 } };

export const choice = (value: string) => ({ type: "choice", choice: value, confidence: 0.95, probabilities: { [value]: 0.975, [value === "yes" ? "no" : "yes"]: 0.025 } });

export /** A reply with one question's distribution emptied: an answer that was well formed and carried no probabilities, which is "not given" and never a probability of zero (#4875). */
const withoutProbabilities = (body: { answers: Record<string, object> }, name: string) => ({ ...body, answers: { ...body.answers, [name]: { ...body.answers[name], probabilities: {} } } });

export const RECORDED_200 = { model: "jev-1.13.0", usage: { input_tokens: 426, output_tokens: 46 },
  answers: { mechanical: RECORDED_MECHANICAL, subsystems: choice("no"), debugging: choice("no"), covered: choice("yes"), score: RECORDED_SCORE } };

export /** The three rows the chairman named, as replies: every question is under the floor of 0.9, so on the old rule none of them was a given answer at all. */
const ROUTED = {
  "0.8 mechanical, P(score <= 2) 0.7": { mechanical: "yes", p: { mechanical: 0.8, subsystems: 0.1, debugging: 0.05, score: { 1: 0.3, 2: 0.4, 3: 0.2, 4: 0.1 } } },
  "score split 0.45 at 2 and 0.4 at 3": { mechanical: "yes", p: { mechanical: 0.9, subsystems: 0.1, debugging: 0.05, score: { 2: 0.45, 3: 0.4, 4: 0.15 } } },
  "0.5 mechanical": { mechanical: "yes", p: { mechanical: 0.5, subsystems: 0.1, debugging: 0.05, score: { 1: 0.5, 2: 0.4, 3: 0.1 } } },
} as const;

export /** The OUTCOME line, as against the REQUEST line (`answers`, and since #4754 `outcome: "asked"`): a request line's `outcome` is the provider having been asked, not a route. */
const isOutcomeLine = (entry: { outcome?: string; answers?: unknown }): boolean => entry.outcome !== undefined && entry.answers === undefined;

export /** The ids and outcomes `routeEngineer` appended to the decision log beside this ledger, in order. */
const routedIdsOf = (dir: string): string[] => {
  const logPath = decisionLogPathFrom(join(dir, "wake-ledger"));
  return readFileSync(logPath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((entry) => entry.use === "model-routing" && isOutcomeLine(entry)).map((entry) => `${entry.id} ${String(entry.outcome).split(" ").slice(0, 2).join(" ")}`);
};

export /** A row whose Region is five files, which the fallback routes Sonnet/high, and one whose Region is two, which it routes Sonnet/medium. */
const WIDE_BODY = bodyOf({ region: ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts", "src/e.ts"] });

export /** The outcome line `routeEngineer` appended for the row, as a person reads it. */
const outcomeOf = (r: ReturnType<typeof rig>): string => r.log().filter(isOutcomeLine).at(-1).outcome;

export function rig(opts: { triage?: unknown; switches?: string; body?: unknown; haikuSwitch?: string; throws?: boolean; validates?: boolean; fetch?: unknown } = {}) {
  const dir = tmpDir("engineer-route-");
  if (opts.switches !== undefined) {
    mkdirSync(join(dir, ".agent-org"));
    writeFileSync(decisionSwitchesPath(dir), opts.switches);
  }
  const haikuSwitch = join(dir, "haiku-tier.json");
  writeFileSync(haikuSwitch, opts.haikuSwitch ?? '{ "enabled": true }');
  let calls = 0;
  const sent: unknown[] = [];
  const fn = (async (_url: string, init: { body: string }) => {
    calls += 1;
    if (opts.throws) throw new Error("connection refused");
    sent.push(JSON.parse(init.body));
    // A fake that accepts any body is what let a request the API rejected pass every test: with `validates`, a body the API would refuse is its HTTP 422.
    if (opts.validates && violation(sent.at(-1)) !== null) return { ok: false, status: 422, json: async () => ({ detail: [{ type: "missing", msg: violation(sent.at(-1)) }] }) };
    return { ok: true, status: 200, json: async () => opts.body ?? reply({}) };
  }) as unknown as typeof fetch;
  const logPath = decisionLogPathFrom(join(dir, "state", "wake-ledger"));
  const reads: string[] = [];
  // `routing` is PINNED to the absent declaration (the four traits, composed): left out, `routeEngineer` reads the HOME project's `routing` block, and a11ign/a11ign set
  // `routing: { question: "choice" }` in the #4953 ruling, so every test here that drives the four traits was reading a project fact and not the thing it names. A test
  // that means the one-question form spreads `CHOICE` over these deps, as the `choose` helper below does.
  const deps: DecisionDeps & { haikuSwitchPath: string; routing: RoutingDeclaration } = {
    host: withTriage(opts.triage), fetch: opts.fetch === undefined ? fn : opts.fetch as typeof fetch, state: freshState(), timeoutMs: 50, diagnostic: () => {}, switchesPath: decisionSwitchesPath(dir), logPath, now: () => 1_000,
    readKey: (path) => { reads.push(path); return "tsk-FAKE"; }, haikuSwitchPath: haikuSwitch, routing: ABSENT_ROUTING,
  };
  const log = () => (existsSync(logPath) ? readFileSync(logPath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
  return { deps, calls: () => calls, sent, reads, log, logPath };
}

export /** The provider's reply for a set of answers; `low` names the one question answered under the floor, and `p` sets a question's probabilities outright. */
function reply(given: Given) {
  const base = { ...CLEAN_HAIKU, ...given };
  const answers = Object.fromEntries((Object.keys(QUESTIONS) as (keyof Answers)[]).map((name) => {
    const confidence = name === given.low ? 0.5 : given.confidence ?? 0.95;
    if (name === "score") return [name, scoreReply(base.score as number, confidence, given.p?.score)];
    return [name, choiceReply(base[name] as string, confidence, given.p?.[name])];
  }));
  return { answers };
}

export /** A score reply, its probabilities keyed by zero-based position as the API's are: the level at `confidence` with the rest spread evenly, or the levels set outright. */
function scoreReply(level: number, confidence: number, levels?: Record<number, number>) {
  const pMax = levels === undefined ? 0.2 + 0.8 * confidence : Math.max(...Object.values(levels));
  const by = Object.fromEntries(SCORE_LEVELS.map((at) => [at, levels === undefined ? (at === level ? pMax : (1 - pMax) / (SCORE_LEVELS.length - 1)) : levels[at] ?? 0]));
  const top = Number(Object.entries(by).sort(([, a], [, b]) => b - a)[0][0]);
  const probabilities = Object.fromEntries(Object.entries(by).map(([at, p]) => [String(Number(at) - 1), p]));
  return { type: "score", score: positionOf(top), confidence: levels === undefined ? confidence : confidenceOf(pMax, SCORE_LEVELS.length), probabilities };
}

export /** A yes/no reply: the chosen answer at `confidence` (its probability follows from the formula), or P(yes) set outright, in which case the confidence follows from IT. */
function choiceReply(chosen: string, confidence: number, pYes?: number) {
  if (pYes !== undefined) return { type: "choice", choice: pYes >= 0.5 ? "yes" : "no", confidence: confidenceOf(Math.max(pYes, 1 - pYes), 2), probabilities: { yes: pYes, no: 1 - pYes } };
  const pChosen = 0.5 + confidence / 2;
  return { type: "choice", choice: chosen, confidence, probabilities: { [chosen]: pChosen, [chosen === "yes" ? "no" : "yes"]: 1 - pChosen } };
}

export function violation(sent: unknown): string | null {
  const questions = (sent as { questions?: Record<string, { type?: string; instructions?: unknown }> } | null)?.questions;
  if (typeof questions !== "object" || questions === null) return "questions: required";
  for (const [name, question] of Object.entries(questions)) {
    if (typeof question?.instructions !== "string") return `${name}.instructions: required`;
    if (question.type !== "score" && question.type !== "choice") return `${name}.type: not a question type`;
    const found = mismatch(question, OPENAPI_QUESTIONS[question.type], name);
    if (found !== null) return found;
  }
  return null;
}

export /** The first way `value` is not what `schema` says, or `null`: the subset of JSON Schema the two question schemas use, nothing more. */
function mismatch(value: unknown, schema: Schema, at: string): string | null {
  if (schema.anyOf !== undefined) return noneOfAlternatives(value, schema.anyOf, at);
  if (schema.type !== undefined && kindOf(value) !== schema.type) return `${at}: ${kindOf(value)} is not ${schema.type}`;
  if ("const" in schema && value !== schema.const) return `${at}: not ${JSON.stringify(schema.const)}`;
  if (Array.isArray(value)) return itemMismatch(value, schema, at);
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const missing = (schema.required ?? []).find((name) => record[name] === undefined);
  if (missing !== undefined) return `${at}.${missing}: required`;
  const each = typeof schema.additionalProperties === "object" ? schema.additionalProperties : undefined;
  return Object.entries(record).map(([name, v]) => { const sub = schema.properties?.[name] ?? each; return sub === undefined ? null : mismatch(v, sub, `${at}.${name}`); }).find((found) => found !== null) ?? null;
}

export /**
 * The way a value matches none of `alternatives`, or `null` when it matches one of them.
 * @param value the value to check
 * @param alternatives the schema's alternatives
 * @param at where in the document the value sits
 */
function noneOfAlternatives(value: unknown, alternatives: Schema[], at: string): string | null {
  if (alternatives.some((alternative) => mismatch(value, alternative, at) === null)) return null;
  return `${at}: ${kindOf(value)} is none of ${alternatives.map((a) => a.type).join(", ")}`;
}

export /**
 * The way an array value is not what its schema says: fewer items than it needs, or an item that mismatches.
 * @param value the array value
 * @param schema the schema of the array's items
 * @param at where in the document the value sits
 */
function itemMismatch(value: unknown[], schema: Schema, at: string): string | null {
  if (value.length < (schema.minItems ?? 0)) return `${at}: needs at least ${schema.minItems} items`;
  return value.map((item, i) => mismatch(item, schema.items ?? {}, `${at}[${i}]`)).find((found) => found !== null) ?? null;
}

export /** One outcome line as `routeEngineer` writes it for a provider route: `route <provider> window <label> via jev (...) [fallback would be <fallback>]` (#4738 put the window there). */
const outcomeLine = (n: number, provider: Route, fallback: Route | null, at = n) =>
  ({ use: "model-routing", id: `row-${n}`, outcome: `route ${provider} window 200k via jev (the provider answered: x)${fallback === null ? "" : ` [fallback would be ${fallback}]`}`, at });

export const run = (n: number, provider: Route, fallback: Route | null) => Array.from({ length: n }, (_, i) => outcomeLine(i, provider, fallback));

export const ROW_REF = /^(a11ign|agent-org)#\d+$/;

export /** What an example says it merged: `git diff --numstat` of the merge less its acceptance and changeset files, or that there was no diff of its own. */
const MERGED = /^(\d+ files?, \+\d+ -\d+|no diff of its own: .+)$/;

export type SentQuestion = { type: string; instructions: string; criteria: any };

export async function postedQuestions(row: RouteRow = rowOf()): Promise<{ questions: Record<string, SentQuestion>; sent: unknown }> {
  const rigged = rig({ triage: JEV, switches: ON, validates: true });
  await routeEngineer(row, rigged.deps);
  assert.equal(rigged.calls(), 1);
  assert.equal(violation(rigged.sent[0]), null, "the API would take this request");
  return { questions: (rigged.sent[0] as { questions: Record<string, SentQuestion> }).questions, sent: rigged.sent[0] };
}

export const WINDOW_ON = JSON.stringify({ "model-routing": true, "model-routing-window": true });

export const files = (n: number, repo = ""): string[] => Array.from({ length: n }, (_, i) => `${repo}src/f${i}.ts`);

export const sizedBy = (region: string[]) => fallbackWindow(bodyOf({ region })).tokens;

export const CHOICE: RoutingDeclaration = { ...ABSENT_ROUTING, question: "choice" };

export /** A row whose fallback is Sonnet/high: a fourth file is not small. The row with `rowOf()` has a fallback of Sonnet/medium. */
const FOUR_FILES = (): RouteRow => rowOf({ body: bodyOf({ region: ["a.ts", "b.ts", "c.ts", "d.ts"] }) });

export /** The route question's reply: P(route) set outright, the pick the likeliest, its confidence what TypeSafe's formula gives of three options. */
function routeReply(given: Record<string, number>, over: Given = {}) {
  const [pick, pMax] = Object.entries(given).sort(([, a], [, b]) => b - a)[0];
  const route = { type: "choice", choice: pick, confidence: confidenceOf(pMax, 3), probabilities: given };
  return { answers: { ...reply(over).answers, route } };
}

export /** Probabilities over the three routes with `route` at `probability` and the remainder split 2:1 over the others, so `route` is the likeliest for any `probability` over 0.4. */
function at(route: Route, probability: number): Record<string, number> {
  const others = (["haiku/high", "sonnet/medium", "sonnet/high"] as Route[]).filter((r) => r !== route);
  return { [route]: probability, [others[0]]: (1 - probability) * (2 / 3), [others[1]]: (1 - probability) / 3 };
}

export async function choose(row: RouteRow, body: unknown, over: { routing?: RoutingDeclaration; haikuSwitch?: string; validates?: boolean } = {}) {
  const rigged = rig({ triage: JEV, switches: ON, body, haikuSwitch: over.haikuSwitch, validates: over.validates });
  const routed = await routeEngineer(row, { ...rigged.deps, routing: over.routing ?? CHOICE });
  return { routed, rigged, picked: pickedOf(outcomeOf(rigged)) };
}

export // --- #4990: the provider is asked ONCE per row body, and a reused start is one short line ---
const DAY_MS = 86_400_000;

export const DEFAULTING = JSON.stringify({ "model-routing": true, "routing.haikuDefault": true });

export const TESTS_FIRST = (): RouteRow => rowOf({ body: bodyOf({ region: ["src/a.ts", "src/a.test.ts"] }) });

export const NO_TEST_FILE = (): RouteRow => rowOf({ body: bodyOf({ region: ["src/a.ts", "src/b.ts"] }) });

export async function chooseDefaulting(row: RouteRow, body: unknown, over: { switches?: string; routing?: RoutingDeclaration } = {}) {
  const rigged = rig({ triage: JEV, switches: over.switches ?? DEFAULTING, body });
  return { routed: await routeEngineer(row, { ...rigged.deps, routing: over.routing ?? CHOICE }), rigged };
}

export const armLine = (session: string, row: number) => JSON.stringify({ kind: "arm", at: 1, session, row, model: HAIKU_MODEL_ID });

export const redHead = (row: number, head: string) => JSON.stringify({ kind: "continuation", at: 2, claim: `row-${row}`, cause: "pr-checks-failing", causeKey: `pr-checks-failing/${row}/${head}` });
