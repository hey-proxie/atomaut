/**
 * What GitHub answered a `gh` call that failed (HEY-692): the kind of call, the allowance it spends, the HTTP status when one was printed, GitHub's first line, and when a limit's allowance returns. Core reads
 * these fields and never GitHub's text. A plugin imports core's types only, so core leaves out a line that holds a secret, and cuts it (`refusal-message.ts`), before it is written anywhere.
 * @module
 */
import type { ExecResult } from "../../../src/plugins/manifest/dependencies.types.ts";
import type { CallPool } from "../../../src/ticket-mode/outside-calls/outside-client.types.ts";
import { rateLimitedUntilIn } from "../app-token/rate-limit.ts";
import { counterOf, kindOf, poolOf } from "./call-names.ts";
import type { DescribedResult, Describing, LimitRead, MadeCall, Probe, ProbeRequest, ProbeRunner, Response } from "./call-refusals.types.ts";

/** How long the call that asks when an allowance returns may take, in ms. */
export const PROBE_TIMEOUT_MS = 10_000;
/** How long an answer that gave no reset stands for the calls refused with the first, in ms. */
const PROBE_SHARED_MS = 10_000;

/** One real call of each pool, whose response head says when the pool returns. `rate_limit` is not asked: its counts are wrong for these tokens. */
const PROBES: Readonly<Record<CallPool, readonly string[]>> = {
  graphql: ["api", "-i", "graphql", "-f", "query={viewer{login}}"],
  rest: ["api", "-i", "user"],
  search: ["api", "-i", "search/users?q=a&per_page=1"],
};

const HEAD_STATUS = /^HTTP\/[\d.]+ (\d{3})/;
/** The words of a rate limit, as core's rule classes a program's failure (`failureKindOf`). */
const LIMITED = /rate limit|\bHTTP 429\b/i;
const SAID_STATUS = /\bHTTP (\d{3})\b/;
/** What `gh` puts around GitHub's own words: who said them, the status, and the URL asked. */
const AROUND_MESSAGE = [/^(?:gh|GraphQL): /, /^HTTP \d{3}: /, / \(HTTP \d{3}\)$/, / \(https?:\/\/[^\s)]+\)$/];

/** The probes of each runner, by the name its allowance is held by. */
const PROBED = new WeakMap<ProbeRunner, Map<string, Probe>>();

/**
 * `result` with what GitHub answered, for a `call` that failed; one that succeeded is answered as it is. A limit whose call printed no response head asks when the allowance returns, once for all the calls
 * refused together.
 * @param result what the call answered
 * @param call the call that was made
 * @param describing what runs the question, and the clock
 * @param describing.run the runner the call was made with
 * @param describing.now the time in ms since the epoch
 */
export async function described(result: ExecResult, call: MadeCall, { run, now = Date.now }: Describing): Promise<DescribedResult> {
  if (result.status === 0) return result;
  const pool = poolOf(call.arguments_);
  const response = responseOf(result.stdout);
  const isLimit = LIMITED.test(result.stderr);
  const { reset, isSpent } = response === null && isLimit ? await probedLimit({ run, call, pool, now }) : limitOf(response, result.stderr, now());
  const status = response?.status ?? numberOf(SAID_STATUS.exec(result.stderr)?.[1]);
  const refusal = { kind: kindOf(call), pool, status, message: messageOf(result.stderr), reset };
  return { ...result, refusal: isLimit && isSpent ? { ...refusal, isSpent } : refusal };
}

const numberOf = (text: string | undefined): number | null => (text === undefined ? null : Number(text));

/** The response head `gh api -i` printed on `stdout`, or null when it printed none. PURE. */
export function responseOf(stdout: string): Response | null {
  const status = HEAD_STATUS.exec(stdout)?.[1];
  if (status === undefined) return null;
  const [head] = stdout.split(/\r?\n\r?\n/, 1);
  const headers = new Map(head.split(/\r?\n/).slice(1).map((line) => headerOf(line)));
  return { status: Number(status), headers };
}

/** The name of the header on `line`, in lower case, and its value. PURE. */
function headerOf(line: string): [string, string] {
  const colon = line.indexOf(":");
  return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()];
}

/**
 * What a limit's `response` says: when the allowance returns (`retry-after`, else the reset of a pool with nothing left, else the time the plugin's own token reader put on `stderr`, else null), and whether
 * the pool has nothing left. `now` is what `retry-after` counts from. PURE.
 */
function limitOf(response: Response | null, stderr: string, now: number): LimitRead {
  const after = response?.headers.get("retry-after");
  if (after !== undefined) return { reset: now + Number(after) * 1000, isSpent: false };
  const isSpent = response?.headers.get("x-ratelimit-remaining") === "0";
  const reset = isSpent ? Number(response.headers.get("x-ratelimit-reset")) * 1000 : Date.parse(rateLimitedUntilIn(stderr) ?? "");
  return { reset: Number.isFinite(reset) && reset > 0 ? reset : null, isSpent };
}

function probedLimit(request: ProbeRequest): Promise<LimitRead> {
  const { run, call, pool, now } = request;
  const probes = PROBED.get(run) ?? new Map<string, Probe>();
  PROBED.set(run, probes);
  const counter = counterOf(pool, call.options.env);
  const held = probes.get(counter);
  if (held !== undefined && isStanding(held, now())) return held.limit;
  const probe: Probe = { at: now(), until: 0, limit: askLimit(request) };
  probes.set(counter, probe);
  void noteReset(probe);
  return probe.limit;
}

/** Whether a probe asked `at` then, whose answer stands `until` then, still stands at `now`: its reset is ahead, or it was just asked. PURE. */
const isStanding = ({ at, until }: Probe, now: number): boolean => now < until || now - at < PROBE_SHARED_MS;

async function noteReset(probe: Probe): Promise<void> {
  const { reset } = await probe.limit;
  Object.assign(probe, { until: reset ?? 0 });
}

/** Asks with `run` one real call of the `pool`, as the account of the `call`, when the pool returns, at the time `now` says. The question is part of the refused call, so the health figure does not count it. */
async function askLimit({ run, call, pool, now }: ProbeRequest): Promise<LimitRead> {
  const { env, withoutEnv } = call.options;
  const answer = await run("gh", PROBES[pool], { timeoutMs: PROBE_TIMEOUT_MS, countedByCaller: true, env, ...(withoutEnv !== undefined && { withoutEnv }) });
  return limitOf(responseOf(answer.stdout), answer.stderr, now());
}

/** GitHub's first line of `stderr`, without what `gh` put around it. PURE. */
function messageOf(stderr: string): string {
  let words = stderr.split("\n").map((each) => each.trim()).find((each) => each !== "") ?? "no message";
  for (const around of AROUND_MESSAGE) words = words.replace(around, "");
  return words;
}
