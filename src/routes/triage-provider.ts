/**
 * This module routes nothing: `triageOrder` returns data for the wake path to act on, and it is the only Jev client in the tool.
 * Nothing here edits, sends or labels: Jev only routes or digests.
 */
import { readFileSync } from "node:fs";
import { attempt } from "../lib/attempt.ts";
import { decide, type Answer, type Decision, type DecisionUse, type Question } from "../decisions/decision-provider.ts";

export const JEV_URL = "https://api.typesafe.ai/v1/systemone";
export const JEV_MODEL = "jev-latest";
export const TRIAGE_UNAVAILABLE = "triage-unavailable";
const NO_PROVIDER = "no triage provider is declared";
const TIMEOUT_MS = 10_000;
/** The sampler prints this for an order whose ledger line is gone (`triage-sample.ts`); it is no cause, like an absent one. */
const NO_CAUSE = "(no cause)";
/** How recent a delivery of the same cause to the same seat makes a new offer of it a repeat; `triage-route.ts`'s flush uses the same hour. */
export const REPEAT_WINDOW_MINUTES = 60;
/** The cause `trunk-red.ts` gives the one order a red main produces: the order that IS the red main, as opposed to any order sent while main is red. */
export const RED_MAIN_CAUSE = "trunk-red";
const ALWAYS_WAKES = "this is the red main's own order or a chairman direction is attached, so it wakes whatever the provider would say";

const yesNo = (instructions: string, fallback: "yes" | "no"): Question => ({
  type: "choice", instructions, fallback,
  criteria: { yes: "the statement is true of this event.", no: "the statement is not true of this event." },
});

/**
 * The five questions, each atomic. The `fallback` of each is the answer that WAKES: a question the provider did not answer at or over the floor must never be the
 * reason an order is held, so the two that can only hold an order when answered `yes` fall back to `no`, and the three that can only force a wake fall back to `yes`.
 */
export const QUESTIONS = Object.freeze({
  "asks-this-seat": yesNo("Does this event ask something only the seat named in `session` can answer, or a row write nobody else will make?", "yes"),
  "repeat": yesNo("Is this event a repeat of one already delivered to this same seat within the last 60 minutes? `lastDeliveredMinutesAgo` is the minutes since this same `causeKey` was last delivered to `session`, and is null or absent when no such delivery is known.", "no"),
  "names-red-main": yesNo("Does this event name a red main, a failing build of the trunk? `mainRed` says whether the trunk is red at this moment, and absent means not known.", "yes"),
  "names-chairman-direction": yesNo("Does this event carry a direction from the chairman? `chairmanDirection` says whether one is attached.", "yes"),
  "informational-only": yesNo("Is this event informational only: true, but asking nobody to do or decide anything?", "no"),
} satisfies Record<string, Question>);
export type QuestionName = keyof typeof QUESTIONS;
const QUESTION_NAMES = Object.keys(QUESTIONS) as QuestionName[];

/** `drop` is still a label the route understands (it is held, the same as `digest`), but {@link triageOrder} composes only `wake` and `digest`. */
export type Label = "wake" | "digest" | "drop";
/**
 * What the provider sees of one order: structured facts and never its text. `lastDeliveredMinutesAgo` is `null` when no delivery of the same `causeKey` to the same seat is known,
 * and a field a caller does not know is left ABSENT, because "not known" and "no" are different states and must not share a value.
 */
export type TriageOrder = {
  cause?: string; causeKey?: string; session?: string;
  lastDeliveredMinutesAgo?: number | null; mainRed?: boolean; chairmanDirection?: boolean;
};
/** What the provider said to one question, before any floor: its `value` and `confidence`. Each is absent when the provider gave none (a refusal, a malformed answer). */
export type Said = { value?: string; confidence?: number };
/**
 * `answers` are the five yes/no values composed into `route`, so a held order's log line says WHY it was held; `said` is what the provider actually answered to each, which differs from
 * `answers` wherever a floor replaced it with a fallback, so a floor can be tuned from a replay.
 */
export type Triage = { route: Label; via: "jev" | "none"; confidence?: number; reason: string; answers?: Record<string, string>; said?: Record<string, Said>; probabilities?: Readings };
/** The only fields of an order that are ever sent: a whitelist, so a field added to {@link TriageOrder} later is not sent by accident. No order text reaches the provider, because no field of it is named here. */
const STATE_FIELDS = ["cause", "causeKey", "session", "lastDeliveredMinutesAgo", "mainRed", "chairmanDirection"] as const;
/** What is true of THIS process: the triage key, read at most once, a failure included. A test passes a fresh one. */
export class TriageState {
  private key: string | undefined = undefined;
  private keyFailed = false;

  /**
   * The key `read` gives, or `undefined` once it cannot be had. `read` runs on the first ask only: a key it gave is kept, and a read that threw is not tried
   * again, so `onFailure` runs once for the life of this state.
   */
  keyOnce(read: () => string, onFailure: () => void): string | undefined {
    if (this.key !== undefined) return this.key;
    if (this.keyFailed) return undefined;
    const got = attempt(read);
    if (got.ok) {
      this.key = got.value;
      return got.value;
    }
    this.keyFailed = true;
    onFailure();
    return undefined;
  }
}
/** `switches` is the caller's own say over the use; absent, the host's `triage` declaration is the switch (see {@link triageOrder}). */
export type TriageDeps = {
  host: { triage?: Readonly<{ provider: string; keyPath?: string; minConfidence?: number }> };
  fetch?: typeof fetch;
  readKey?: (path: string) => string;
  diagnostic?: (line: string) => void;
  state?: TriageState;
  timeoutMs?: number;
  switches?: Readonly<Partial<Record<DecisionUse, boolean>>>;
};
/**
 * What the API accepts as one description in a question's `criteria` (its OpenAPI schema: `string`, `object` or `array`, #4752): text, or JSON structure the model is trained to read,
 * such as a Choice option's `what`, `not_for` and `examples` or a Score level's `summary` and `signals`. Passed through as given, never interpreted here.
 */
export type Described = string | Readonly<Record<string, unknown>> | readonly unknown[];
/**
 * One question in the provider's own vocabulary (#4628): `choice` among `criteria` (an object of descriptions by choice), or a `score` over `criteria` (an ORDERED ARRAY of level
 * descriptions: the API scores a level by its position, from zero, and rejects a `score` question without it with HTTP 422, agent-org#564).
 */
export type ProviderQuestion = { type: "choice"; instructions: string; criteria: Readonly<Record<string, Described>> } | { type: "score"; instructions: string; criteria: readonly Described[] };
/** What goes to the provider: a trimmed structured `state` and the atomic questions asked of it. */
export type ProviderRequest = { state: Readonly<Record<string, unknown>>; questions: Readonly<Record<string, ProviderQuestion>> };
/** The provider's raw `answers` by question name, or why none came back. Never thrown. */
export type ProviderReply = { answers: Record<string, unknown> } | { failed: string };

export const freshState = (): TriageState => new TriageState();
/** What is true of THIS process when a caller passes no state: the key is read once per process, whoever asks. */
export const processState = freshState();
export const printDiagnostic = (line: string): void => console.error(line);

const readKeyFile = (path: string): string => readFileSync(path, "utf8").trim();

const wake = (via: Triage["via"], reason: string): Triage => ({ route: "wake", via, reason });

const hasCause = (order: TriageOrder): boolean => typeof order.cause === "string" && order.cause !== "" && order.cause !== NO_CAUSE;

/**
 * THE ONE JEV CLIENT (#4628): the key, the request and the timeout for every use of the provider, `triageOrder` and `decide` alike. Never throws. A host that declares no
 * `jev` provider, or whose key cannot be read, gets `{ failed }` without a request leaving the process.
 * @param request what goes to the provider: the state and the questions
 * @param deps the host, the reader and the state of this process
 */
export async function askProvider(request: ProviderRequest, deps: TriageDeps): Promise<ProviderReply> {
  const { host, fetch: fetchFn = fetch, readKey = readKeyFile, diagnostic = printDiagnostic, state = processState, timeoutMs = TIMEOUT_MS } = deps;
  const { provider, keyPath } = host.triage ?? { provider: "none" };
  if (provider !== "jev" || keyPath === undefined) return { failed: NO_PROVIDER };
  const key = keyFor(keyPath, { readKey, diagnostic, state });
  if (key === undefined) return { failed: TRIAGE_UNAVAILABLE };
  return ask({ request, key, fetchFn, timeoutMs });
}

/**
 * One `POST`, or a reason it failed. Never throws: a timeout, a refusal and a body that is not JSON all come back as `{ failed }`.
 * The key is never printed, logged or returned: it lives only in the request header.
 * @param given the request and how it is sent
 * @param given.request what goes to the provider: the state and the questions
 * @param given.key the triage key, read by the caller
 * @param given.fetchFn the fetch used for the POST
 * @param given.timeoutMs how long to wait before the call counts as failed
 */
async function ask(given: { request: ProviderRequest; key: string; fetchFn: typeof fetch; timeoutMs: number; }): Promise<ProviderReply> {
  const controller = new AbortController();
  const timeout = timeoutAfter(controller, given.timeoutMs);
  const call = postRequest({ request: given.request, key: given.key, fetchFn: given.fetchFn, signal: controller.signal }).catch((): ProviderReply => ({ failed: "the API call failed" }));
  try {
    return await Promise.race([call, timeout.reply]);
  } finally {
    clearTimeout(timeout.timer);
  }
}

function timeoutAfter(controller: AbortController, timeoutMs: number): { reply: Promise<ProviderReply>; timer: ReturnType<typeof setTimeout> | undefined } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reply = new Promise<ProviderReply>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ failed: "the API timed out" });
    }, timeoutMs);
  });
  return { reply, timer };
}

async function postRequest({ request, key, fetchFn, signal }: { request: ProviderRequest; key: string; fetchFn: typeof fetch; signal: AbortSignal; }): Promise<ProviderReply> {
  const response = await fetchFn(JEV_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(requestBody(request)),
    signal,
  });
  if (!response.ok) return { failed: `the API answered HTTP ${response.status}` };
  const body = (await response.json()) as { answers?: Record<string, unknown> } | null;
  return { answers: body?.answers ?? {} };
}

function requestBody({ state, questions }: ProviderRequest) {
  return { state, model: JEV_MODEL, questions };
}

/**
 * The key, or `undefined` once it cannot be had. The attempt is made ONCE per process, a failure included (`keyFailed` is what makes the diagnostic one line and not one per order), and that line says only that triage is unavailable.
 * A read error is kept out of the diagnostic line, since it names the path.
 * @param keyPath where the key file is
 * @param deps the reader, the diagnostic line and the state of this process
 * @param deps.readKey reads the key from its file
 * @param deps.diagnostic writes the one line for a key that cannot be read
 * @param deps.state what is known of the process, including the key once it is read
 */
function keyFor(keyPath: string, { readKey, diagnostic, state }: Required<Pick<TriageDeps, "readKey" | "diagnostic" | "state">>): string | undefined {
  const read = () => {
    const key = readKey(keyPath);
    if (key === "") throw new Error("empty");
    return key;
  };
  return state.keyOnce(read, () => diagnostic(`atomaut: ${TRIAGE_UNAVAILABLE}: the triage key could not be read, so every order wakes as it did before triage`));
}

/**
 * The answer to every question as the string it was, or its fallback: `decide` always returns a value per question.
 * @param decision the decision `decide` returned
 */
const valuesOf = (decision: Decision): Record<QuestionName, string> =>
  Object.fromEntries(QUESTION_NAMES.map((name) => [name, String(decision.answers[name].value)])) as Record<QuestionName, string>;

/** A digest needs P(informational only) of at least this... */
export const DIGEST_MIN_P_INFORMATIONAL = 0.65;
/** ...AND P(asks something only this seat can answer) BELOW this. */
export const DIGEST_MAX_P_ASKS = 0.3;
/** ...AND P(names a red main) BELOW this, and P(names a chairman direction) BELOW this: these only ever force a wake. */
export const DIGEST_MAX_P_GUARD = 0.2;
/** A repeat of a delivery the state holds inside the window digests at P(repeat) of at least this (the state's own age is the corroboration). */
export const DIGEST_MIN_P_REPEAT = 0.5;

/** P(yes) per question, or `null` for a distribution the provider did not give or that could not be read: "not given", never a probability of zero. */
export type Readings = Readonly<Record<QuestionName, number | null>>;

const readingsOf = (decision: Decision): Record<QuestionName, number | null> =>
  Object.fromEntries(QUESTION_NAMES.map((name) => [name, pYes(decision.answers[name])])) as Record<QuestionName, number | null>;

/**
 * P(yes) of one answer. The provider's distribution when it gave one (a distribution that does not name `yes` is a probability of zero: it put nothing there); otherwise what its `choice` and
 * `confidence` say, since a binary choice's confidence is `(p_max - 0.5) / 0.5`; and `null`, "not given" and never zero, when it gave neither a distribution nor a readable choice.
 * @param answer the provider's answer to one question
 * @param answer.probabilities the provider's distribution over yes and no, when it gave one
 * @param answer.confidence how sure the provider was of its choice
 * @param answer.value the value the provider gave
 * @param answer.asked the provider's own choice, when a floor replaced `value`
 */
function pYes({ probabilities, confidence, value, asked }: Answer): number | null {
  if (probabilities !== undefined) return probabilities.yes ?? 0;
  const choice = asked ?? (confidence === undefined ? undefined : value);
  const noReadableChoice = confidence === undefined || (choice !== "yes" && choice !== "no");
  if (noReadableChoice) return null;
  const pMax = 0.5 + confidence / 2;
  return choice === "yes" ? pMax : 1 - pMax;
}

/**
 * Where should this order go, according to the host's declared triage provider?
 *
 * The host's own `triage` declaration is already the opt-in for `wake-triage` (#4384), so the use is on unless the caller passes `switches` saying otherwise: reading
 * `.agent-org/decisions.json` as well would quietly turn off a triage somebody set up. The red main's OWN order (its cause is {@link RED_MAIN_CAUSE}) and a chairman
 * direction wake BEFORE anything is asked. `mainRed` is the TRUNK's state and every order of a tick carries it, so it is a fact the provider is told and not a reason to
 * skip it: an order about something else, sent while main is red, is asked, and `names-red-main` is the question that wakes it (a11ign/a11ign#4887).
 * A failed read never drops an order: every failure answers wake, because a router that is unsure must cost a turn and not an order.
 * A host that declares no jev provider wakes every order, as it did before triage.
 * @param order the order to route, with the structured facts a provider may see
 * @param deps the host's declaration, the reader and the state of this process
 */
export async function triageOrder(order: TriageOrder, deps: TriageDeps): Promise<Triage> {
  const { provider, keyPath } = deps.host.triage ?? { provider: "none" };
  if (provider !== "jev" || keyPath === undefined) return wake("none", NO_PROVIDER);
  if (!hasCause(order)) return wake("none", "the order has no cause, and an order that cannot be read is never routed");
  if (order.cause === RED_MAIN_CAUSE || order.chairmanDirection === true) return wake("none", ALWAYS_WAKES);
  const state = Object.fromEntries(STATE_FIELDS.filter((field) => order[field] !== undefined).map((field) => [field, order[field]]));
  const decision = await decide("wake-triage", { state, questions: QUESTIONS, deps: { ...deps, switches: { "wake-triage": true, ...deps.switches } } });
  if (decision.via === "none") return wake("none", decision.reason ?? NO_PROVIDER);
  const probabilities = readingsOf(decision);
  const { route, reason } = compose(probabilities, order.lastDeliveredMinutesAgo);
  return { route, via: "jev", confidence: weakest(decision), reason: `jev: ${reason}`, answers: valuesOf(decision), said: saidOf(decision), probabilities };
}

/**
 * THE COMPOSITION, in code and over P(yes) alone (#4889). The questions that decide are the only ones read, and a question that does not change the outcome cannot veto it.
 * DIGEST when P(informational only) >= {@link DIGEST_MIN_P_INFORMATIONAL}, P(asks this seat) < {@link DIGEST_MAX_P_ASKS}, and neither P(red main) nor P(chairman direction) reaches
 * {@link DIGEST_MAX_P_GUARD}; or when the state holds a delivery of this cause inside {@link REPEAT_WINDOW_MINUTES} and P(repeat) >= {@link DIGEST_MIN_P_REPEAT} with the same two guards
 * clear (an answer the facts contradict is not a reason to hold an order). Otherwise WAKE; a probability not given is never read as "no". There is no `drop`: held is held.
 * A wrong digest costs little: a digest drops nothing and is delivered with the seat's next order or within the hour.
 * The four thresholds are starting values, to be calibrated from the probabilities a reply carries.
 * @param readings the probability of yes for each question
 * @param repeatAgeMinutes the minutes since this cause was last delivered to the seat, or null when not known
 */
export function compose(readings: Readings, repeatAgeMinutes: number | null | undefined): { route: "wake" | "digest"; reason: string } {
  const guards = ["names-red-main", "names-chairman-direction"] as const;
  const guarded = whyNotDigest(readings, guards);
  if (guarded !== null) return { route: "wake", reason: `${guarded}, so it is not held` };
  const isRepeatWithinWindow = typeof repeatAgeMinutes === "number" && repeatAgeMinutes < REPEAT_WINDOW_MINUTES && (readings.repeat ?? 0) >= DIGEST_MIN_P_REPEAT;
  if (isRepeatWithinWindow) {
    return { route: "digest", reason: `a repeat of one delivered ${repeatAgeMinutes} minute(s) ago` };
  }
  const why = whyNotDigest(readings, ["informational-only", "asks-this-seat"]);
  if (why !== null) return { route: "wake", reason: `${why}, so nothing says it can wait` };
  return { route: "digest", reason: "informational only, and it asks nothing of this seat" };
}

const DIGEST_LIMITS: Record<string, number> = { "names-red-main": DIGEST_MAX_P_GUARD, "names-chairman-direction": DIGEST_MAX_P_GUARD, "asks-this-seat": DIGEST_MAX_P_ASKS };

/**
 * The reason an order wakes: the first condition of a digest that its readings do not meet. `null` when it meets them all.
 * @param readings the probability of yes for each question
 * @param deciding the questions whose readings decide the digest, in the order they are read
 */
function whyNotDigest(readings: Readings, deciding: readonly QuestionName[]): string | null {
  for (const name of deciding) {
    const why = unmetDigestReason(name, readings[name]);
    if (why !== null) return why;
  }
  return null;
}

function unmetDigestReason(name: QuestionName, value: number | null): string | null {
  if (value === null) return `${name} was not given a probability`;
  if (name === "informational-only" ? value < DIGEST_MIN_P_INFORMATIONAL : value >= DIGEST_LIMITS[name]) return `${name} is at p=${value}`;
  return null;
}

/**
 * What the provider said to every question, as the raw value and confidence it gave and not the fallback that may have replaced it.
 * `asked` is the provider's own value when a floor replaced its answer.
 * @param decision the decision `decide` returned
 */
function saidOf(decision: Decision): Record<QuestionName, Said> {
  return Object.fromEntries(QUESTION_NAMES.map((name) => {
    const { value, asked, confidence } = decision.answers[name];
    const raw = asked ?? (confidence === undefined ? undefined : value);
    return [name, { ...(raw === undefined ? {} : { value: String(raw) }), ...(confidence === undefined ? {} : { confidence }) }];
  })) as Record<QuestionName, Said>;
}

/**
 * The lowest confidence among the answers the provider gave (an answer under the floor included), or `undefined` when it gave none.
 * @param decision the decision `decide` returned
 */
function weakest(decision: Decision): number | undefined {
  const given = Object.values(decision.answers).flatMap((a) => (a.confidence === undefined ? [] : [a.confidence]));
  return given.length === 0 ? undefined : Math.min(...given);
}
