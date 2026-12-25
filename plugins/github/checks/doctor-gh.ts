// @ts-check
/**
 * The `gh` the GitHub plugin's doctor rows run, and its code host's listing and name reads for the doctor (HEY-75), so that no row asks GitHub with no token and a rate limit is never said as a finding.
 *
 * NO CALL GOES OUT ANONYMOUSLY. An account whose `hosts.yml` holds no token makes `gh` send the call with none, and GitHub then counts it against the IP address's 60 an hour. So before the first call of an
 * environment, `gh auth token` is asked in that environment (under the routing wrapper it answers for the App the call would use), and with no token the call is not made. The token it prints is read for being
 * there and is kept nowhere.
 *
 * A RATE-LIMITED REFUSAL SAYS WHEN TO ASK AGAIN. `gh` prints no time, so `gh api rate_limit` is asked, which GitHub does not charge to the primary limit. It only finds a time: it never decides a limit is over.
 */
import type { ExecOptions, ExecResult, PluginDependencies } from "../../../src/plugins/manifest.ts";
import type { PluginCheck } from "../../../src/plugins/manifest.types.ts";
import { rateLimitedUntilIn, rateLimitedWords, UNTIMED_WAIT_MS } from "../app-token.ts";

/** What says, in a failed call's stderr, that no token was there to send it with. */
export const NOT_SIGNED_IN = /is not signed in, so GitHub was not asked/;
/** What `gh`, or GitHub through it, prints of a refusal for a rate limit. */
const RATE_LIMIT = /rate limit|HTTP 429/i;
/** A refusal of the routing wrapper itself, which says more than "no token" would. */
const WRAPPER_REFUSAL = /^gh: refus/;
/** The commands that ask nothing of GitHub's API. */
const LOCAL = new Set(["auth token", "extension list"]);
const MS_PER_SECOND = 1000;
/** The routing wrapper's exit for a write it holds to make later (`EX_TEMPFAIL`): its stderr says not to repeat the command, so it is kept. */
const HELD_EXIT = 75;
const TOKEN_ARGS = ["auth", "token"];
const RATE_LIMIT_ARGS = ["api", "rate_limit"];

/** The environment of a call, which is what an account is told by. */
type Environment = Pick<ExecOptions, "env" | "withoutEnv" | "timeoutMs">;

/**
 * `deps` as the doctor's rows are given them: every `gh` call guarded.
 * @param deps the plugin's dependencies
 */
export const doctorGhDeps = (deps: PluginDependencies): PluginDependencies => ({ ...deps, exec: guardedExec(deps), execAsync: guardedExecAsync(deps) });

/**
 * `deps.exec` with every `gh` call guarded.
 * @param deps the plugin's dependencies: its exec, and the environment the calls run in
 */
export function guardedExec(deps: Pick<PluginDependencies, "exec" | "env">): PluginDependencies["exec"] {
  const refusals = new Map<string, ExecResult | null>();
  return (file, args, options) => {
    if (!isGuarded(file, args)) return deps.exec(file, args, options);
    const environment = environmentOf(options);
    return refusalOf(deps, refusals, environment) ?? timed(deps, environment, deps.exec(file, args, options));
  };
}

const isGuarded = (file: string, args: readonly string[]): boolean => file === "gh" && !LOCAL.has(args.slice(0, 2).join(" "));

const environmentOf = ({ env, withoutEnv, timeoutMs }: ExecOptions = {}): Environment => ({ env, withoutEnv, timeoutMs });

/** What a call of `environment` is answered in place of being made, asked through `deps` once for each environment and kept in `refusals`. */
function refusalOf(deps: Pick<PluginDependencies, "exec" | "env">, refusals: Map<string, ExecResult | null>, environment: Environment): ExecResult | null {
  if (namesToken(environment)) return null;
  const key = keyOf(environment);
  if (!refusals.has(key)) refusals.set(key, refusalFrom(deps.exec("gh", TOKEN_ARGS, environment), folderOf(deps, environment)));
  return refusals.get(key) ?? null;
}

/** Whether a call of `environment` names its own token, so there is nothing to check. */
const namesToken = (environment: Environment): boolean => Boolean(environment.env?.GH_TOKEN);

/** What tells one `environment` from another. */
const keyOf = (environment: Environment): string => JSON.stringify([Object.entries(environment.env ?? {}).sort(([a], [b]) => a.localeCompare(b)), environment.withoutEnv ?? []]);

/** The answer a call gets in place of being made, from the `token` answer of `gh auth token` for the account in `folder`, or null when it may be made. */
function refusalFrom(token: ExecResult, folder: string): ExecResult | null {
  if (token.status === 0 && token.stdout.trim() !== "") return null;
  if (token.status === null || WRAPPER_REFUSAL.test(token.stderr)) return { ...token, stdout: "" };
  return { status: 1, stdout: "", stderr: `the gh account in ${folder} is not signed in, so GitHub was not asked` };
}

const folderOf = (deps: Pick<PluginDependencies, "env">, { env }: Environment): string => env?.GH_CONFIG_DIR ?? deps.env.GH_CONFIG_DIR ?? "gh's default folder";

/** `result`, saying when to ask again where it is a refusal for a rate limit; `deps` asks in the call's own `environment`. */
function timed(deps: Pick<PluginDependencies, "exec">, environment: Environment, result: ExecResult): ExecResult {
  if (!isRefusedForRate(result)) return result;
  return { ...result, stderr: rateLimitedWords(resetTime(deps.exec("gh", RATE_LIMIT_ARGS, environment))) };
}

const isRefusedForRate = (result: ExecResult): boolean => result.status !== 0 && result.status !== HELD_EXIT && RATE_LIMIT.test(result.stderr);

/** When the pools `gh api rate_limit` `printed` let a call through again, in epoch ms: the latest reset of those with nothing left, else a secondary limit's wait. */
function resetTime(printed: ExecResult): number {
  const spent = printed.status === 0 ? spentResets(printed.stdout) : [];
  return spent.length === 0 ? Date.now() + UNTIMED_WAIT_MS : Math.max(...spent) * MS_PER_SECOND;
}

function spentResets(printed: string): number[] {
  try {
    const { resources } = JSON.parse(printed) as { resources: Record<string, { remaining: number; reset: number }> };
    return Object.values(resources).filter(({ remaining }) => remaining === 0).map(({ reset }) => reset);
  } catch {
    return [];
  }
}

/**
 * {@link guardedExec} over `deps.execAsync`.
 * @param deps the plugin's dependencies: its asynchronous exec, and the environment the calls run in
 */
export function guardedExecAsync(deps: Pick<PluginDependencies, "execAsync" | "env">): PluginDependencies["execAsync"] {
  const refusals = new Map<string, Promise<ExecResult | null>>();
  return async (file, args, options) => {
    if (!isGuarded(file, args)) return deps.execAsync(file, args, options);
    const environment = environmentOf(options);
    return (await refusalOfAsync(deps, refusals, environment)) ?? timedAsync(deps, environment, await deps.execAsync(file, args, options));
  };
}

/** {@link refusalOf} over the `execAsync` of `deps`: the question is kept in `refusals` as it is asked, so calls made together ask it once for their `environment`. */
function refusalOfAsync(deps: Pick<PluginDependencies, "execAsync" | "env">, refusals: Map<string, Promise<ExecResult | null>>, environment: Environment): Promise<ExecResult | null> {
  if (namesToken(environment)) return Promise.resolve(null);
  const key = keyOf(environment);
  const known = refusals.get(key) ?? deps.execAsync("gh", TOKEN_ARGS, environment).then((token) => refusalFrom(token, folderOf(deps, environment)));
  refusals.set(key, known);
  return known;
}

/** {@link timed} over the `execAsync` of `deps`, for the `result` of a call of `environment`. */
async function timedAsync(deps: Pick<PluginDependencies, "execAsync">, environment: Environment, result: ExecResult): Promise<ExecResult> {
  if (!isRefusedForRate(result)) return result;
  return { ...result, stderr: rateLimitedWords(resetTime(await deps.execAsync("gh", RATE_LIMIT_ARGS, environment))) };
}

/**
 * The row `name` that could not be checked until `until`: a warning, since nothing was found wrong, and with no repair.
 * @param name the row's name
 * @param until when to ask again, as {@link rateLimitedUntilIn} reads it
 */
export const couldNotCheck = (name: string, until: string): PluginCheck =>
  ({ name, ok: true, warning: true, detail: `could not check: rate limited, retry after ${until}`, fix: "run `atomaut doctor` again after that time" });

/**
 * `rows`, with each failing one whose detail says it was rate limited said as a warning. A row that also found something does not say so in its detail, so it stays a failure.
 * @param rows the rows as they were read
 */
export function rateLimitsAsWarnings(rows: readonly PluginCheck[]): PluginCheck[] {
  return rows.map((row) => {
    const until = row.ok ? null : rateLimitedUntilIn(row.detail);
    return until === null ? row : couldNotCheck(row.name, until);
  });
}
