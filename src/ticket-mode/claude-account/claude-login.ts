// @ts-check
/**
 * The host's Claude login (HEY-120): what a pane at the login screen and `claude auth status` say of it, and the hold on starts an expired one puts on the queue.
 *
 * AN EXPIRED LOGIN IS THE HOST'S, NOT A RUN'S. On 2026-12-15 the agents host's login ran out at about 18:20Z. Every new worker opened at `Please run /login` and sat idle; the board read an idle agent, gave it a fresh one
 * (`requeued why=fallback`), and the next one opened at the same screen. Nothing told a person: the owner found it by reading panes 25 minutes later. The board already holds on a spent allowance (`allowance.ts`, A11-434); a login
 * is the same kind of account-wide condition, with one difference: it does not end by itself, so a person must be told, and the board resumes the held runs when a read says the login works.
 *
 * NOTHING HERE READS OR KEEPS A SECRET. `claude auth status --json` carries the account's email and organisation, and a token may sit in the environment: {@link loginFromStatus} copies `loggedIn`, `authMethod` and
 * `loginExpiresAt` and nothing else, and the live reads never log what a command printed.
 */
import { execFile } from "node:child_process";
import { homedir, hostname } from "node:os";
import { requeueStopped } from "../queue/queue-pins.ts";
import { replace, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { withoutKeys } from "../../lib/without-keys.ts";

/** How long a read of the login is reused: the board reads the status at most this often, whether it holds or not. */
export const LOGIN_CHECK_EVERY_MS = 60_000;

/** The least time between two probes while a hold a pane raised stands: a probe is a paid call, and the status read is the free one. */
export const LOGIN_PROBE_EVERY_MS = 5 * 60_000;

const STATUS_CALL_MS = 10_000;
const PROBE_CALL_MS = 60_000;

/** The lines of a pane that are read for the login screen: the bottom of it, where Claude Code says it. A line quoted far up the screen is a worker's own output. */
const PANE_TAIL_LINES = 20;

/** What a pane shows of the login: only `login-expired` is told apart. */
export type PaneLoginState = "login-expired";

/** What Claude Code says on a pane when its login cannot be used (the words of the 2026-12-15 incident on the agents host, and the CLI's own `claude -p` answer: the fixture pane is built from them, not a verbatim capture). */
const EXPIRED_TEXT = [/Please run \/login/i, /reached its time limit and cannot be renewed/i, /OAuth token has expired/i, /Invalid API key[^\n]*\/login/i];

/** Whether the screen text `pane` shows the login screen: any of the texts Claude Code says when its login is spent, within the last {@link PANE_TAIL_LINES} lines of it. Otherwise null. PURE. */
export function paneLoginState(pane: string): PaneLoginState | null {
  const tail = pane.split("\n").filter((line) => line.trim() !== "").slice(-PANE_TAIL_LINES).join("\n");
  return EXPIRED_TEXT.some((text) => text.test(tail)) ? "login-expired" : null;
}

/**
 * What the board can tell of the login from `claude auth status --json`: `ok`, with the method it is by and when it runs out (absent for a token that does not); `expired`, with why; or `unknown`, because the text cannot be
 * read. `unknown` is not `expired`: a read that fails is not proof the login is gone, and holding the board on a flaky command would be a new outage.
 */
export type LoginRead = Readonly<{ state: "ok"; authMethod?: string; expiresAt?: number }> | Readonly<{ state: "expired"; why: string }> | Readonly<{ state: "unknown"; why: string }>;

/** The fields of `claude auth status --json` the board reads, and no others. */
type Status = Readonly<{ loggedIn: boolean; authMethod?: unknown; loginExpiresAt?: unknown }>;

/**
 * The login `claude auth status --json` printed (`stdout`), judged at `now`. Only `loggedIn`, `authMethod` and `loginExpiresAt` are read, and only they reach the result: the email, the organisation and any token field are never
 * copied. Logged in with no time limit, or one still ahead, is `ok`; not logged in, or a time limit that has passed, is `expired`; text that does not parse, or has no `loggedIn`, is `unknown`. PURE.
 */
export function loginFromStatus(stdout: string, now: number): LoginRead {
  const status = statusOf(stdout);
  if (status === null) return { state: "unknown", why: "claude auth status did not say whether it is logged in" };
  if (!status.loggedIn) return { state: "expired", why: "claude auth status says it is not logged in" };
  const expiresAt = timeOf(status.loginExpiresAt);
  if (expiresAt !== undefined && expiresAt <= now) return { state: "expired", why: `the login's time limit passed at ${new Date(expiresAt).toISOString()}` };
  return { state: "ok", ...(typeof status.authMethod === "string" ? { authMethod: status.authMethod } : {}), ...(expiresAt === undefined ? {} : { expiresAt }) };
}

/** The status the text `stdout` holds, or null when it is not JSON or does not say whether it is logged in. PURE. */
function statusOf(stdout: string): Status | null {
  const parsed = parseJson(stdout);
  return typeof parsed === "object" && parsed !== null && typeof (parsed as { loggedIn?: unknown }).loggedIn === "boolean" ? (parsed as Status) : null;
}

/** The JSON `text` holds, or undefined when it is not JSON. PURE. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** A time as `claude auth status` says it, `value`: an ISO string or a number of milliseconds, or seconds when it is too small to be milliseconds. Undefined for anything else. PURE. */
function timeOf(value: unknown): number | undefined {
  if (typeof value === "string") return Number.isNaN(Date.parse(value)) ? undefined : Date.parse(value);
  if (typeof value === "number" && Number.isFinite(value)) return value < 1e11 ? value * 1000 : value;
  return undefined;
}

/** The sentence the board says of an expired login on `host`, word for word in the banner, the needs-you item, a held card's hover and the reason `fill` gives (HEY-120): the ticket's own. PURE. */
export const loginSentence = (host: string): string => `the Claude login on ${host} expired: run \`claude auth login\` on ${host}`;

/** What the needs-you item for `host` says to do: log in, or give an unattended host a token that does not run out with an interactive login. PURE. */
export const loginAct = (host: string): string =>
  `run \`claude auth login\` on ${host}; for an unattended host, \`claude setup-token\` and the board's claude.env (docs/guide/install.md)`;

/** The hold on starts the host's expired login puts on the queue. */
export type LoginHold = NonNullable<Queue["claudeLogin"]>;

/** Whether the host's expired login holds every start of `queue`, but a talk session's, which a person watches at its terminal. Unlike the allowance it holds until a read says the login works. PURE. */
export const loginHolds = (queue: Queue): boolean => queue.claudeLogin !== undefined;

/**
 * The `queue` with the login hold of `hold`. A hold that stands keeps the time it began; a pane seen at the login screen makes it a `pane` hold, which only a probe clears, since the status can say logged in while the server
 * refuses the login. A `check` never lowers a `pane`. PURE.
 */
export const holdLogin = (queue: Queue, hold: LoginHold): Queue => {
  const held = queue.claudeLogin;
  if (held === undefined) return { ...queue, claudeLogin: hold };
  const via = held.via === "pane" || hold.via === "pane" ? "pane" : "check";
  return held.via === via && held.host === hold.host ? queue : { ...queue, claudeLogin: { ...held, via, host: hold.host } };
};

/** The `queue` with no hold on starts for the login. PURE. */
export const releaseLogin = (queue: Queue): Queue => (queue.claudeLogin === undefined ? queue : withoutKeys(queue, "claudeLogin"));

/** Whether holding the run `key` of `queue` would change it: it is not marked held yet, or a dialog it was marked waiting on is still there. PURE. */
export const loginHoldChanges = (queue: Queue, key: string): boolean => {
  const entry = queue.entries.find((e) => e.ticket.key === key);
  return entry !== undefined && (entry.loginHeld === undefined || entry.waiting === true || entry.prompt !== undefined);
};

/**
 * The run `key` of `queue` held as Waiting: Claude login, from `at` or from when it was first held. A run at the login screen is not waiting on a person (the one needs-you item is the host's), so a dialog it was marked waiting
 * on is cleared. PURE.
 */
export const holdRunOnLogin = (queue: Queue, key: string, at: number): Queue =>
  replace(queue, key, ({ prompt: _dialog, ...entry }) => ({ ...entry, waiting: false, loginHeld: { since: entry.loginHeld?.since ?? at } }));

/** The run `key` of `queue` is no longer held for the login, and its agent works: only the mark is dropped. PURE. */
export const dropLoginHeld = (queue: Queue, key: string): Queue => replace(queue, key, ({ loginHeld: _held, ...entry }) => entry);

/** When a held run is queued again, `at`, and the Claude session its agent had (`session`), when the pool learned it. */
export type LoginResume = Readonly<{ at: number; session?: string }>;

/**
 * The run `key` of `queue`, held at the login screen, queued again as `resume` says now that the login works (`login-restored`): the same ticket, plan, branch records and worktrees, with the Claude session its next round
 * resumes. A session that did start is resumed with its context; a run that never got one starts fresh. It is not a fallback: `Entry.fallbacks` is unchanged, since the run did no work and was not at fault. Only a live run is changed. PURE.
 */
export const releaseRunOnLogin = (queue: Queue, key: string, resume: LoginResume): Queue =>
  requeueStopped(queue, key, { now: resume.at, why: "login-restored", record: { stoppedForLogin: { at: resume.at } }, ...(resume.session === undefined ? {} : { session: resume.session }) });

/**
 * The machine's reads of the login, injected into the pool (`deps.claudeLoginReads`): `host` is the name the sentence uses, `status()` the text `claude auth status --json` printed (free and local), and `probe()` whether one call
 * to the model succeeds, which the status cannot say. Neither logs what it read. Absent in every test that does not give one: the pool then reads no login.
 */
export type ClaudeLoginReads = Readonly<{ host: string; status: () => Promise<string>; probe: () => Promise<boolean> }>;

/**
 * The machine's reads: `claude auth status --json` over `execFile` (10 s), and a one-turn `claude -p` on haiku (60 s) that passes on exit 0, both with `env` (the instance's, which holds any `CLAUDE_CODE_OAUTH_TOKEN`).
 * A logged-out `claude auth status` exits non-zero and still prints its JSON: the text is the answer, and only an empty one is a failure.
 */
export function liveClaudeLoginReads(env: NodeJS.ProcessEnv = process.env): ClaudeLoginReads {
  return { host: hostname(), status: () => statusText(env), probe: async () => (await runClaude(PROBE_ARGS, PROBE_CALL_MS, env)).failed === null };
}

/**
 * The arguments of `claude auth status --json`, as words split from one string and not as an array literal: the inventory of calls to `gh` (`packaging/gh-call-inventory.ts`) reads an array that starts `"auth", "status"` as
 * `gh auth status`, and this is the Claude CLI's.
 */
export const AUTH_STATUS_ARGS: readonly string[] = "auth status --json".split(" ");

const PROBE_ARGS: readonly string[] = ["-p", "Reply with the word OK", "--model", "haiku", "--max-turns", "1"];

/** What `claude auth status --json` printed under `env`, or a rejection that says why it printed nothing, without its stderr. */
async function statusText(env: NodeJS.ProcessEnv): Promise<string> {
  const { stdout, failed } = await runClaude(AUTH_STATUS_ARGS, STATUS_CALL_MS, env);
  if (stdout.trim() === "" && failed !== null) throw new Error(`could not read the login: ${failed}`);
  return stdout;
}

/** What `claude` run with `args`, for at most `timeout` ms under `env`, printed on stdout, or the reason it could not be run, worded without its stderr: a failing `claude` prints the account's details, and none of it is kept. Never the command's output in an error. */
function runClaude(args: readonly string[], timeout: number, env: NodeJS.ProcessEnv): Promise<{ stdout: string; failed: string | null }> {
  return new Promise((resolve) => {
    execFile("claude", [...args], { timeout, encoding: "utf8", env, cwd: homedir(), maxBuffer: 1 << 20 }, (error, stdout) => resolve({ stdout, failed: failureOf(error, timeout) }));
  });
}

/** Why `claude` failed, from the `error` `execFile` gave and the `timeout` it was given, or null when it did not. The command's output is not in it. PURE. */
function failureOf(error: Error | null, timeout: number): string | null {
  if (error === null) return null;
  const { code, killed } = error as { code?: unknown; killed?: boolean };
  return killed === true ? `claude did not answer in ${timeout} ms` : `claude exited with ${String(code)}`;
}
