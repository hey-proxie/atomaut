/**
 * Every use of the structured-decision provider goes through `decide`, so no use grows its own client, key read or switch. A caller asks small atomic questions over a trimmed state
 * of a few fields, never an agent-written body. Nothing here merges, approves, grants or acts: the provider only routes and classifies, and a caller turns an answer into an action
 * in its own code. The provider and its key come from the host's triage block, never from the switches file. `triage-provider.ts` imports `decide` back for `triageOrder`: a cycle
 * that is safe only because neither module uses the other at load, only inside a call.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { projectRootOrRefuse } from "../lib/settings-root.ts";
import { DEFAULT_TRIAGE_MIN_CONFIDENCE } from "../host/host-config.ts";
import { askProvider, printDiagnostic, processState, TRIAGE_UNAVAILABLE } from "../routes/triage-provider.ts";
import type { Described, ProviderQuestion, TriageDeps } from "../routes/triage-provider.types.ts";
import { OUTCOME_ASKED } from "../decision-provider/decision-log-reading.ts";
export { decisionsIn, OUTCOME_ASKED } from "../decision-provider/decision-log-reading.ts";
export type { LoggedDecision } from "../decision-provider/decision-log-reading.types.ts";

export const DECISION_USES = Object.freeze(["model-routing", "wake-triage", "ci-failure-class", "failure-class-match", "duplicate-row", "review-depth", "spec-review", "orders-verifiable"] as const);
export type DecisionUse = (typeof DECISION_USES)[number];
/** More than this is not a trimmed state, and is not sent. */
export const MAX_STATE_BYTES = 4096;
const SWITCHES_FILE = join(".agent-org", "decisions.json");
const FLOORS_NAME = "confidence-floors.json";
/** A `score` has this many levels, level 1 first; the API reads them by position from zero and answers on that scale. */
export const SCORE_LEVELS = 5;
const MIN_SCORE = 1;
const MAX_SCORE = MIN_SCORE + SCORE_LEVELS - 1;

/** The five descriptions of a `score`'s levels, level 1 first: what the API is sent as `criteria`, where a description's position is its score. A level is text or structure. */
export type ScoreLevels = readonly [Described, Described, Described, Described, Described];
/** A `choice` among `criteria` or a `score` from 1 to 5 over `levels`, with the deterministic `fallback` this use takes in the provider's place and an optional floor of its own. */
export type Question = (
  | { type: "choice"; instructions: string; criteria: Readonly<Record<string, Described>>; fallback: string }
  | { type: "score"; instructions: string; levels: ScoreLevels; fallback: number }
) & { minConfidence?: number };
export type Value = string | number;
/**
 * `asked` is what the provider said when `fellBack` replaced it (an answer under the floor); `reason` says why it was replaced. `probabilities` is the provider's WHOLE distribution,
 * kept whether or not the floor replaced the value: keyed by choice for a `choice` and by the 1..5 level for a `score` (the scale `value` is on). It is absent when the
 * answer carried none that could be read, and a caller that decides on probabilities must treat absent as "not given", never as zero. `value` and `fellBack` stay as they were
 * for every caller that does not read the probabilities.
 */
export type Answer = { value: Value; confidence?: number; probabilities?: Readonly<Record<string, number>>; fellBack: boolean; reason?: string; asked?: Value };
/**
 * `via` is `jev` when at least one answer came from the provider, else `none` with the `reason`. The answers are always there: the fallback is a value, not an absence.
 * An answer the floor held back still counts as the provider's, since it carries a confidence; a malformed one does not.
 */
export type Decision = { use: DecisionUse; via: "jev" | "none"; fellBack: boolean; reason?: string; answers: Record<string, Answer> };
export type DecisionDeps = TriageDeps & {
  /** The switches already read (a caller whose own declaration is its switch); otherwise they are read from `switchesPath`. */
  switches?: Readonly<Partial<Record<DecisionUse, boolean>>>;
  switchesPath?: string;
  logPath?: string;
  /** The caller's name for the subject (a causeKey, a row number): what `recordOutcome` is later given. */
  id?: string;
  now?: () => number;
  read?: typeof readFileSync;
};

/**
 * The project's switch file, relative to the project root.
 *
 * @param projectDir the project directory the root is found from
 */
export const decisionSwitchesPath = (projectDir: string): string => join(projectRootOrRefuse(projectDir, "the decision switches (.agent-org/decisions.json)"), SWITCHES_FILE);
/**
 * The decision log sits beside the wake ledger, the way the digest does.
 *
 * @param ledgerPath the path of the wake ledger
 */
export const decisionLogPathFrom = (ledgerPath: string): string => join(dirname(ledgerPath), "decisions");

type Switches = Readonly<Partial<Record<DecisionUse, boolean>>>;
/** The calibrated floor of each `<use>.<question>` that has one. */
type Floors = ReadonlyMap<string, number>;
type Env = Required<Pick<TriageDeps, "diagnostic">> & { state: NonNullable<TriageDeps["state"]>; read: typeof readFileSync };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The switches in `path`. Absent file: every use off, quietly. Unreadable, not JSON, not an object or a value that is not a boolean: every use off and ONE line naming the file,
 * which is all the line says -- the file's text is configuration somebody wrote and the line is not the place to echo it.
 *
 * @param path the switches file to read
 * @param env the diagnostic, state and reader the file is read with
 */
export function readSwitches(path: string, env: Env): Switches {
  return readSwitchesChecked(path, env).switches;
}

/**
 * {@link readSwitches}, and whether the file was there and could not be used: that is a different reason from a use that is simply off.
 *
 * @param path the switches file to read
 * @param env the diagnostic, state and reader the file is read with
 * @param env.diagnostic where a warning is said
 * @param env.state the process state a warning is said once under
 * @param env.read the reader the file is read with
 */
function readSwitchesChecked(path: string, { diagnostic, state, read }: Env): { switches: Switches; unusable: boolean } {
  const file = readJsonFile(path, read);
  if (file.kind === "absent") return { switches: {}, unusable: false };
  if (file.kind === "unreadable") return switchesFileRefused(`${path} could not be read as JSON`, { diagnostic, state });
  if (!isRecord(file.value) || Object.values(file.value).some((v) => typeof v !== "boolean")) return switchesFileRefused(`${path} is not an object of booleans`, { diagnostic, state });
  return { switches: file.value as Switches, unusable: false };
}

/** A file read as JSON: `absent` when there is no file, `unreadable` when it could not be read or parsed, else the `value` it held. */
type JsonFile = { kind: "absent" } | { kind: "unreadable" } | { kind: "parsed"; value: unknown };

function readJsonFile(path: string, read: typeof readFileSync): JsonFile {
  try {
    return { kind: "parsed", value: JSON.parse(String(read(path, "utf8"))) };
  } catch (err) {
    return (err as { code?: string })?.code === "ENOENT" ? { kind: "absent" } : { kind: "unreadable" };
  }
}

function switchesFileRefused(what: string, sink: WarningSink): { switches: Switches; unusable: boolean } {
  warnSwitchesOnce(what, sink);
  return { switches: {}, unusable: true };
}

function warnSwitchesOnce(what: string, sink: WarningSink): void {
  warnOnce("switches", `atomaut: decision-provider: ${what}, so every decision use is off and takes its deterministic rule`, sink);
}

/**
 * The one-line warnings already said under each process state, by kind: each kind is said once for the life of its state. The floors' warning is a kind of its own,
 * so a malformed switches file does not swallow it. Kept beside the state, not on it, so reading a file never writes the caller's state.
 */
const warned = new WeakMap<object, Set<"switches" | "floors">>();

/** Where a warning is said: the `diagnostic` it is written to, and the process `state` it is said once under. */
type WarningSink = Pick<Env, "diagnostic" | "state">;

/**
 * Says `line` on `diagnostic` unless a line of this `kind` was already said under `state`.
 *
 * @param kind which warning this is, so each kind is said once
 * @param line the one-line warning
 * @param sink where the warning is said, and the process state it is said under
 * @param sink.diagnostic where the warning is said
 * @param sink.state the process state the warning is said once under
 */
function warnOnce(kind: "switches" | "floors", line: string, { diagnostic, state }: WarningSink): void {
  const said = warned.get(state) ?? new Set();
  if (said.has(kind)) return;
  warned.set(state, said.add(kind));
  diagnostic(line);
}

const wire = (question: Question): ProviderQuestion => question.type === "choice"
  ? { type: "choice", instructions: question.instructions, criteria: question.criteria }
  : { type: "score", instructions: question.instructions, criteria: question.levels };

const fallbacks = (questions: Readonly<Record<string, Question>>, reason: string): Record<string, Answer> =>
  Object.fromEntries(Object.entries(questions).map(([name, q]) => [name, { value: q.fallback, fellBack: true, reason }]));

/**
 * Every answer is the fallback and nobody was asked.
 *
 * @param use the routing being decided
 * @param questions the questions, each answered by its fallback
 * @param reason why nobody was asked
 */
const unasked = (use: DecisionUse, questions: Readonly<Record<string, Question>>, reason: string): Decision =>
  ({ use, via: "none", fellBack: true, reason, answers: fallbacks(questions, reason) });

/** A rounded distribution may sum a little over 1 and no more: more is not a distribution, and an inflated probability is the one error that lowers a route wrongly. */
const PROBABILITY_SLACK = 0.05;

/**
 * A request line is written when the provider is asked, not folded into one line at outcome time, because class-match records a human's keep or removal days later in another
 * process, and a decision that never got an outcome would then leave nothing. The log keeps the state's field names and never its values.
 *
 * @param seams the decision, the state it was made from, the caller's dependencies and the time
 * @param seams.decision the decision the line records
 * @param seams.state the state the provider was asked about
 * @param seams.deps the caller's dependencies, whose `id` the line names
 * @param seams.at the time the line is stamped with
 */
const logged = ({ decision, state, deps, at }: { decision: Decision; state: Readonly<Record<string, unknown>>; deps: DecisionDeps; at: number }) => ({
  use: decision.use,
  ...(deps.id === undefined ? {} : { id: deps.id }),
  fields: Object.keys(state),
  questions: Object.keys(decision.answers),
  answers: decision.answers,
  via: decision.via,
  fellBack: decision.fellBack,
  ...(decision.reason === undefined ? {} : { reason: decision.reason }),
  outcome: OUTCOME_ASKED,
  at,
});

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
export async function decide(use: DecisionUse, { state, questions, deps }: { state: Readonly<Record<string, unknown>>; questions: Readonly<Record<string, Question>>; deps: DecisionDeps; }): Promise<Decision> {
  try {
    return await decideAsked({ use, state, questions, deps });
  } catch {
    (deps.diagnostic ?? printDiagnostic)(`atomaut: decision-provider: the ${use} decision failed, so it takes its deterministic rule`);
    return unasked(use, questions, "the decision read failed");
  }
}

type DecideCall = { use: DecisionUse; state: Readonly<Record<string, unknown>>; questions: Readonly<Record<string, Question>>; deps: DecisionDeps };

async function decideAsked({ use, state, questions, deps }: DecideCall): Promise<Decision> {
  const env = envOf(deps);
  const early = earlyRefusal(use, questions, deps);
  if (early !== null) return early;
  const { switches, unusable } = switchesOf(deps, env);
  if (switches[use] !== true) return unasked(use, questions, unusable ? "the use is switched off: the switches file could not be used" : "the use is switched off");
  if (Buffer.byteLength(JSON.stringify(state)) > MAX_STATE_BYTES) return unasked(use, questions, "the state is too large to send");
  return askedDecision({ use, state, questions, deps, env });
}

function envOf(deps: DecisionDeps): Env {
  const { diagnostic = printDiagnostic, state = processState, read = readFileSync } = deps;
  return { diagnostic, state, read };
}

async function askedDecision({ use, state, questions, deps, env }: DecideCall & { env: Env }): Promise<Decision> {
  const floors = floorsOf(deps.switchesPath, env);
  const reply = await askProvider({ state, questions: Object.fromEntries(Object.entries(questions).map(([name, q]) => [name, wire(q)])) }, deps);
  const decision = "failed" in reply ? unasked(use, questions, reply.failed) : answered({ use, questions, raw: reply.answers, floorDefault: deps.host.triage?.minConfidence ?? DEFAULT_TRIAGE_MIN_CONFIDENCE, floors });
  writeIfAsked({ decision, state, deps, now: deps.now ?? Date.now, diagnostic: env.diagnostic, asked: !("failed" in reply) || reply.failed !== TRIAGE_UNAVAILABLE });
  return decision;
}

/**
 * The calibrated floors beside the switches file the caller named (both are in `.agent-org/`), so a
 * caller that gives no switches path gets no calibrated floors. The floors sit beside the switches, not in them, since that file must hold booleans only: a number there would switch every use off.
 *
 * @param path the switches file the caller named, or undefined for none
 * @param env the diagnostic, state and reader the floors file is read with
 * @returns the calibrated floors, empty for no switches path
 */
function floorsOf(path: string | undefined, env: Env): Floors {
  return path === undefined ? new Map<string, number>() : readFloors(join(dirname(path), FLOORS_NAME), env);
}

/**
 * The decision's log line, when the provider was actually asked and a log path was given: a key that
 * cannot be read asked nobody, so there is nothing to log; every other outcome went out as a request.
 *
 * @param seams the decision, the state it was made from and the caller's dependencies
 * @param seams.decision the decision that was made
 * @param seams.state the state the provider was asked about
 * @param seams.deps the caller's dependencies, whose `logPath` the line goes to
 * @param seams.now the clock the line is stamped with
 * @param seams.diagnostic where a write failure is said
 * @param seams.asked whether the provider was actually asked
 */
function writeIfAsked({ decision, state, deps, now, diagnostic, asked }: { decision: Decision; state: Readonly<Record<string, unknown>>; deps: DecisionDeps; now: () => number; diagnostic: (line: string) => void; asked: boolean; }): void {
  if (asked && deps.logPath !== undefined) writeLine(deps.logPath, logged({ decision, state, deps, at: now() }), diagnostic);
}

/**
 * The deterministic rule this use takes BEFORE the provider is asked: a use this tool does not know, no
 * question asked, or no triage provider declared. `null` when the use is askable.
 *
 * @param use the routing being decided
 * @param questions the questions asked of the provider
 * @param deps the caller's dependencies, whose `host` names the triage provider
 * @returns the deterministic rule's decision, or `null` when the provider may be asked
 */
function earlyRefusal(use: DecisionUse, questions: Readonly<Record<string, Question>>, deps: DecisionDeps): Decision | null {
  if (!DECISION_USES.includes(use)) return unasked(use, questions, "the use is not one this tool knows");
  if (Object.keys(questions).length === 0) return unasked(use, questions, "no question was asked");
  if (deps.host.triage?.provider !== "jev") return unasked(use, questions, "no triage provider is declared");
  return null;
}

/**
 * The switches this use is switched by: the ones the caller gave, else the ones in the switches file the
 * caller named (read here, and only here), else none. `unusable` says the file was there and could not be
 * used, which the switched-off reason names.
 *
 * @param deps the caller's dependencies, whose `switches` and `switchesPath` these are
 * @param env the diagnostic, state and reader the switches file is read with
 * @returns the switches and whether their file could not be used
 */
function switchesOf(deps: DecisionDeps, env: Env): { switches: Switches; unusable: boolean; } {
  const file = deps.switches !== undefined || deps.switchesPath === undefined ? undefined : readSwitchesChecked(deps.switchesPath, env);
  return { switches: deps.switches ?? file?.switches ?? {}, unusable: file?.unusable ?? false };
}

type AnswerCall = { use: DecisionUse; questions: Readonly<Record<string, Question>>; raw: Record<string, unknown>; floorDefault: number; floors: Floors };

function answered({ use, questions, raw, floorDefault, floors }: AnswerCall): Decision {
  const answers = Object.fromEntries(Object.entries(questions).map(([name, q]) => [name, settle({ question: q, raw: raw[name], calibrated: floors.get(`${use}.${name}`), floorDefault })]));
  const all = Object.values(answers);
  const fellBack = all.some((a) => a.fellBack);
  if (all.every((a) => a.confidence === undefined)) return { use, via: "none", fellBack, reason: all[0]?.reason, answers };
  return { use, via: "jev", fellBack, answers };
}

/**
 * The floor is a default: a caller may decide on the probabilities instead, so every answer keeps them even when the floor replaced its value. One floor on confidence asks
 * p >= 0.5 + floor / 2 of a binary choice, so model-routing thresholds the probabilities by what a wrong answer costs instead.
 * `calibrated` is the question's floor from the calibration file, when it has one; a question's own `minConfidence` still beats it, and the host's `floorDefault` is the last word.
 *
 * @param seams the question, the provider's reply for it, its calibrated floor and the host's floor
 * @param seams.question the question being answered
 * @param seams.raw the provider's reply for this question, not yet checked
 * @param seams.calibrated the question's calibrated floor, or undefined when it has none
 * @param seams.floorDefault the host's floor, used when the question has none of its own
 */
function settle({ question, raw, calibrated, floorDefault }: { question: Question; raw: unknown; calibrated: number | undefined; floorDefault: number }): Answer {
  const read = readAnswer(question, raw);
  if (read === undefined) return { value: question.fallback, fellBack: true, reason: `the API's answer was not ${question.type === "choice" ? "a choice" : "a score from 1 to 5"} with a confidence` };
  const floor = question.minConfidence ?? calibrated ?? floorDefault;
  const kept = read.probabilities === undefined ? {} : { probabilities: read.probabilities };
  if (read.confidence < floor) return { value: question.fallback, confidence: read.confidence, ...kept, fellBack: true, asked: read.value, reason: `${read.value} at ${read.confidence}, under the floor ${floor}` };
  return { value: read.value, confidence: read.confidence, ...kept, fellBack: false };
}

/**
 * The provider's reading of one answer, or `undefined` when it is not a value this question allows with a confidence from 0 to 1. A score comes back ZERO-BASED and FRACTIONAL (the
 * level's position, `0.04` for level 0), so it is ROUNDED to the nearest level and moved onto the 1..5 scale the callers use; one that rounds outside the levels is malformed.
 *
 * @param question the question the reply answers
 * @param raw the provider's reply for this question, not yet checked
 */
function readAnswer(question: Question, raw: unknown): { value: Value; confidence: number; probabilities?: Record<string, number> } | undefined {
  const { choice, score, confidence, probabilities } = (isRecord(raw) ? raw : {}) as { choice?: unknown; score?: unknown; confidence?: unknown; probabilities?: unknown };
  const confidenceRefused = typeof confidence !== "number" || !(confidence >= 0 && confidence <= 1);
  if (confidenceRefused) return undefined;
  const distribution = readProbabilities(question, probabilities);
  const kept = distribution === undefined ? {} : { probabilities: distribution };
  if (question.type === "choice") return typeof choice === "string" && Object.hasOwn(question.criteria, choice) ? { value: choice, confidence, ...kept } : undefined;
  if (typeof score !== "number" || !Number.isFinite(score)) return undefined;
  const level = Math.round(score) + MIN_SCORE;
  return level >= MIN_SCORE && level <= MAX_SCORE ? { value: level, confidence, ...kept } : undefined;
}

/**
 * THE PROVIDER'S DISTRIBUTION (#4875), or `undefined` when it is not one this question could have: every key one of its options or levels, every value from 0 to 1, the total at
 * most 1 (plus {@link PROBABILITY_SLACK}). An EMPTY record is "none given" and not a distribution of zeros: other uses' replies and fixtures carry `{}`. A distribution that is
 * wrong anywhere is dropped whole, because a partial one would read as a smaller probability than the provider gave.
 *
 * @param question the question the distribution is for
 * @param raw the provider's probabilities for this question, not yet checked
 */
function readProbabilities(question: Question, raw: unknown): Record<string, number> | undefined {
  const entries = isRecord(raw) ? Object.entries(raw) : [];
  if (entries.length === 0) return undefined;
  const kept: Array<[string, number]> = [];
  for (const entry of entries) {
    if (!keepIfUsable(kept, question, entry)) return undefined;
  }
  const distribution = Object.fromEntries(kept);
  return Object.values(distribution).reduce((sum, p) => sum + p, 0) > 1 + PROBABILITY_SLACK ? undefined : distribution;
}

/**
 * Adds one entry under the key it is kept under, and says `false` when the question could not have it.
 * @param kept the pairs kept so far, extended in place
 * @param question the question the entry is for
 * @param entry the key the provider gave and the probability it gave for it
 */
function keepIfUsable(kept: Array<[string, number]>, question: Question, entry: [string, unknown]): boolean {
  const [key, probability] = entry;
  const at = probabilityKey(question, key);
  if (at === undefined || !isUsableProbability(probability)) return false;
  kept.push([at, probability]);
  return true;
}

function isUsableProbability(probability: unknown): probability is number {
  return typeof probability === "number" && probability >= 0 && probability <= 1;
}

/**
 * The key a probability is kept under: a choice's own name, or a score's zero-based position moved onto the 1..5 scale. `undefined` is a key the question does not have.
 *
 * @param question the question the key belongs to
 * @param key the key the provider gave
 */
function probabilityKey(question: Question, key: string): string | undefined {
  if (question.type === "choice") return Object.hasOwn(question.criteria, key) ? key : undefined;
  const level = Number(key) + MIN_SCORE;
  return /^\d+$/.test(key) && level >= MIN_SCORE && level <= MAX_SCORE ? String(level) : undefined;
}

/**
 * The calibrated floors in `path`. Absent file: none, quietly. Unreadable, not JSON, not an object, or a value that is not a number from 0 to 1: none, and ONE line naming the file.
 * A value outside 0 to 1 is not a floor anyone can meet (above 1) or a floor that asks nothing (below 0), so the whole file is refused rather than the one value.
 *
 * @param path the calibrated floors file to read
 * @param env the diagnostic, state and reader the file is read with
 * @param env.diagnostic where a warning is said
 * @param env.state the process state a warning is said once under
 * @param env.read the reader the file is read with
 */
function readFloors(path: string, { diagnostic, state, read }: Env): Floors {
  const file = readJsonFile(path, read);
  if (file.kind === "absent") return new Map();
  if (file.kind === "unreadable" || isMalformedFloors(file.value)) {
    warnFloorsOnce(path, { diagnostic, state });
    return new Map();
  }
  return new Map(Object.entries(file.value as Record<string, number>));
}

/**
 * Whether a floors file's value is not an object of numbers from 0 to 1.
 *
 * @param value the value read from the floors file
 */
function isMalformedFloors(value: unknown): boolean {
  return !isRecord(value) || Object.values(value).some((v) => typeof v !== "number" || !(v >= 0 && v <= 1));
}

function warnFloorsOnce(path: string, sink: WarningSink): void {
  warnOnce("floors", `atomaut: decision-provider: ${path} could not be used as calibrated floors (an object of numbers from 0 to 1), so every question takes the host's floor`, sink);
}

/**
 * Appends `line` to the log at `path`. The error names the path, and a log that cannot be written must not take the decision with it, so the diagnostic says only that.
 *
 * @param path the log file to append to
 * @param line the entry to write, as one JSON line
 * @param diagnostic where a failure to write is said
 */
function writeLine(path: string, line: object, diagnostic: (line: string) => void): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify(line)}\n`);
  } catch {
    diagnostic("atomaut: decision-provider: the decision log could not be written");
  }
}

/**
 * RECORD WHAT CAME OF A DECISION. `id` is the one `decide` was given in `deps.id`; the outcome is a short label the caller chooses (`merged`, `reopened`, `wrong-class`), so a
 * floor is tuned from real results. `reason` is why the outcome is not the provider's: a decision that never reached the provider (a switch off, a state too large, a key that
 * could not be read) writes no line of its own, so this is the only line that can say it. Without a `logPath` it records nothing, and it never throws.
 *
 * @param use the routing being recorded
 * @param id the id `decide` was given in `deps.id`
 * @param given the outcome, the deps and the reason
 * @param given.outcome the caller's label for what came of the decision
 * @param given.deps the log path, clock and diagnostic the line is written with
 * @param given.reason why the outcome is not the provider's, when it is not
 */
export function recordOutcome(use: DecisionUse, id: string, { outcome, deps, reason }: { outcome: string; deps: Pick<DecisionDeps, "logPath" | "now" | "diagnostic">; reason?: string; }): void {
  if (deps.logPath === undefined) return;
  writeLine(deps.logPath, { use, id, outcome, ...(reason === undefined ? {} : { reason }), at: (deps.now ?? Date.now)() }, deps.diagnostic ?? printDiagnostic);
}
