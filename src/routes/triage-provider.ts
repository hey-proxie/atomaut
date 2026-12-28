/**
 * This module routes nothing: `triageOrder` returns data for the wake path to act on, and it is the only Jev client in the tool.
 * Nothing here edits, sends or labels: Jev only routes or digests.
 */
import { readFileSync } from "node:fs";

import type { Question } from "../decisions/decision-provider.types.ts";
import { attempt } from "../lib/attempt.ts";
import type { AskGiven, OnFailure, PostGiven, ProviderBody, ProviderReply, ProviderRequest, ReadKey, TimeoutHandle, TriageDependencies } from "./triage-provider.types.ts";

export const JEV_URL = "https://api.typesafe.ai/v1/systemone";
export const JEV_MODEL = "jev-latest";
export const TRIAGE_UNAVAILABLE = "triage-unavailable";
const NO_PROVIDER = "no triage provider is declared";
const TIMEOUT_MS = 10_000;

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
/** What is true of THIS process: the triage key, read at most once, a failure included. A test passes a fresh one. */
export class TriageState {
  private key: string | undefined = undefined;
  private keyFailed = false;

  /**
   * The key `read` gives, or `undefined` once it cannot be had. `read` runs on the first ask only: a key it gave is kept, and a read that threw is not tried
   * again, so `onFailure` runs once for the life of this state.
   */
  keyOnce(read: ReadKey, onFailure: OnFailure): string | undefined {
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

export const freshState = (): TriageState => new TriageState();
/** What is true of THIS process when a caller passes no state: the key is read once per process, whoever asks. */
export const processState = freshState();
export const printDiagnostic = (line: string): void => console.error(line);

const readKeyFile = (path: string): string => readFileSync(path, "utf8").trim();

/**
 * THE ONE JEV CLIENT (#4628): the key, the request and the timeout for every use of the provider, `triageOrder` and `decide` alike. Never throws. A host that declares no
 * `jev` provider, or whose key cannot be read, gets `{ failed }` without a request leaving the process.
 * @param request what goes to the provider: the state and the questions
 * @param dependencies the host, the reader and the state of this process
 */
export async function askProvider(request: ProviderRequest, dependencies: TriageDependencies): Promise<ProviderReply> {
  const { host, fetch: fetchFunction = fetch, readKey = readKeyFile, diagnostic = printDiagnostic, state = processState, timeoutMs = TIMEOUT_MS } = dependencies;
  const { provider, keyPath } = host.triage ?? { provider: "none" };
  if (provider !== "jev" || keyPath === undefined) return { failed: NO_PROVIDER };
  const key = keyFor(keyPath, { readKey, diagnostic, state });
  if (key === undefined) return { failed: TRIAGE_UNAVAILABLE };
  return ask({ request, key, fetchFn: fetchFunction, timeoutMs });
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
async function ask(given: AskGiven): Promise<ProviderReply> {

  const controller = new AbortController();
  const timeout = timeoutAfter(controller, given.timeoutMs);
  const call = settle(postRequest({ request: given.request, key: given.key, fetchFn: given.fetchFn, signal: controller.signal }));
  try {
    return await Promise.race([call, timeout.reply]);
  } finally {
    clearTimeout(timeout.timer);
  }
}

/**
 * The reply of a call, or `failed` when the call rejects: the one place a fetch's throw becomes a reply.
 * @param pending the call in flight
 */
async function settle(pending: Promise<ProviderReply>): Promise<ProviderReply> {
  try {
    return await pending;
  } catch {
    return { failed: "the API call failed" };
  }
}

function timeoutAfter(controller: AbortController, timeoutMs: number): TimeoutHandle {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reply = new Promise<ProviderReply>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ failed: "the API timed out" });
    }, timeoutMs);
  });
  return { reply, timer };
}

async function postRequest({ request, key, fetchFn, signal }: PostGiven): Promise<ProviderReply> {
  const response = await fetchFn(JEV_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(requestBody(request)),
    signal,
  });
  if (!response.ok) return { failed: `the API answered HTTP ${response.status}` };
  const body = (await response.json()) as ProviderBody | null;
  return { answers: body?.answers ?? {} };
}

function requestBody({ state, questions }: ProviderRequest) {
  return { state, model: JEV_MODEL, questions };
}

/**
 * The key, or `undefined` once it cannot be had. The attempt is made ONCE per process, a failure included (`keyFailed` is what makes the diagnostic one line and not one per order), and that line says only that triage is unavailable.
 * A read error is kept out of the diagnostic line, since it names the path.
 * @param keyPath where the key file is
 * @param dependencies the reader, the diagnostic line and the state of this process
 * @param dependencies.readKey reads the key from its file
 * @param dependencies.diagnostic writes the one line for a key that cannot be read
 * @param dependencies.state what is known of the process, including the key once it is read
 */
function keyFor(keyPath: string, { readKey, diagnostic, state }: Required<Pick<TriageDependencies, "readKey" | "diagnostic" | "state">>): string | undefined {
  const read = () => {
    const key = readKey(keyPath);
    if (key === "") throw new Error("empty");
    return key;
  };
  return state.keyOnce(read, () => diagnostic(`atomaut: ${TRIAGE_UNAVAILABLE}: the triage key could not be read, so every order wakes as it did before triage`));
}
