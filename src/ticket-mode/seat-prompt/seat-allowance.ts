/**
 * Whether a seat may be prompted (HEY-91): the allowance its last reply says is spent, the account-wide pause, and the reason a prompt is refused.
 *
 * Moved, unchanged, from `wake/exit-and-limits.ts` and `account-limit.ts`; the account's pause for a delivery (`accountPauseTick`) followed it (HEY-129).
 *
 * @module
 */

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { lastSaidIn, spentIn } from "../../accounts/account-limit-message.ts";
import { ACCOUNT_LIMIT_FILE, ACCOUNT_LIMIT_FLAG, pauseRecorded, UNREADABLE_RECORD } from "../../accounts/account-limit-record.ts";
import type { AccountLimit } from "../../accounts/account-limit-record.types.ts";
import { tickAccountLimit } from "../../accounts/account-limit.ts";
import { firstLine, herdrAgentName, ORG_SESSION } from "../../agents/herdr-agents.ts";
import type { SessionOption } from "../../agents/herdr-agents.types.ts";
import { reviewerInstance } from "../../review/review-attribution.ts";
import { defaultRun } from "../../reviewer/reviewer-gate-sync.ts";
import { type CanaryState, machineryFlagOn } from "./canary-state.ts";
import { readReenqueueState, REVIEWER_STATE_DIR } from "./reenqueue-state.ts";

/** herdr's own id for a claude session is the transcript's file name; nothing else is let into a path. */
export const SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The only states that may receive a prompt. `blocked` is herdr's own refusal; `unknown` is no agent. */
export const WAKEABLE = Object.freeze(["idle", "done"]);

/** Whether the flag is on, off, or unknown because the canary state it is read from cannot be read. */
export type FlagReading = "on" | "off" | "unknown";

/** What the limit tick reads and writes, each defaulted to the production read. A test gives its own herdr, home, state directory and flag state. */
export type LimitTickDeps = { now?: number; run?: (args: string[]) => string; home?: string; dir?: string; state?: CanaryState; say?: (line: string) => void; };

/**
 * agent-org#1307: THE ACCOUNT'S PAUSE FOR THIS TICK, or `null`. ONE Claude seat that shows the allowance message is the account limited, because every
 * Claude seat draws on the one allowance. Flag read OFF: `null`, and nothing is read beyond the flag. Flag UNKNOWN (its state cannot be read) is not off:
 * the record decides, and an unreadable record holds (see {@link tickAccountLimit}). A change is said once (stdout) and logged (ndjson); nothing is said
 * on a tick that changes nothing. `session` is the herdr session the seats are asked in, `org` by default (HEY-103).
 * @param labels the labels of the seats that are asked
 * @param options the reads and writes, each defaulted to production, and the herdr session
 * @param options.now the time of the tick, in milliseconds
 * @param options.run runs herdr with the given arguments and returns its output
 * @param options.home the home directory whose transcripts are read
 * @param options.dir the state directory the canary and the record are in
 * @param options.state the canary state, given in place of reading it from `dir`
 * @param options.session the herdr session the seats are asked in
 * @param options.say writes a line when the account's pause changes
 */
export function accountPauseTick(labels: readonly string[], { now = Date.now(), run, home, dir = REVIEWER_STATE_DIR, state, session,
  say = (line: string) => process.stdout.write(`${line}\n`) }: LimitTickDeps & SessionOption = {}): AccountLimit | null {
  if (accountLimitFlag(dir, state) === "off") return null;
  const seen = labels.map((label) => {
    const allowance = sessionAllowance(label, { now, run, home, session });
    return allowance.state === "limited" ? { limitedUntil: allowance.until, seenOn: label, text: allowance.text } : null;
  }).find((limit) => limit !== null) ?? null;
  return tickAccountLimit(seen, now, { say, dir, account: home });
}

/**
 * Why a seat is not to be prompted for allowance, or `null`: the one rule the tick, the early drain and `prompt:session` ask. While the account's `pause`
 * holds, every Claude seat is refused for it (agent-org#1307) without being asked; a Codex reviewer is not a Claude seat. Otherwise the seat answers for
 * itself, through `unavailable`.
 */
export function allowanceRefusal(pause: AccountLimit | null, unavailable: (label: string) => string | null = unavailableReason): (label: string) => string | null {
  return (label) => pause !== null && reviewerInstance(label) === null ? pauseRefusal(pause) : unavailable(label);
}

/**
 * The reason a session is not to be sent a prompt because it is out of allowance, or `null`.
 *
 * `unknown` COLLAPSES TO `null` DELIBERATELY: not being able to ask leaves the delivery exactly as it was before this
 * existed, which is the safe direction here -- a wrong "limited" would strand work behind a session that is well, a
 * wrong "clear" costs one prompt. It is the tri-state above that keeps the two apart for a reader who needs to.
 * @param label the session's label
 * @param deps what {@link sessionAllowance} reads, given by a test
 */
export function unavailableReason(label: string, deps?: Parameters<typeof sessionAllowance>[1]): string | null {
  const allowance = sessionAllowance(label, deps);
  return allowance.state === "limited"
    ? `"${label}" is out of usage allowance until ${new Date(allowance.until).toISOString()} ("${allowance.text}") `
      + "-- nothing sent and nothing counted as a delivery"
    : null;
}

/**
 * Whether a session can answer a prompt now. THREE STATES, and they never share a value: `limited` (its last word is
 * a limit message whose reset has not come), `clear`, and `unknown` (could not ask: herdr, the file or the JSON said
 * no). `unknown` is NOT `clear` here -- {@link unavailableReason} collapses them on purpose, and says why.
 *
 * READ FROM THE TRANSCRIPT, not the pane: it is the only place the message has a TIME (see {@link limitResetAt}), and
 * a session whose allowance has since come back still shows the old message on screen until something is typed to
 * it -- which is exactly what a refusal would be withholding. A session that answered anything after the message has
 * that answer last, so it reads `clear` with no clock at all. `session` is the herdr session the seat is asked in, `org` by default (HEY-103).
 * @param label the session's label
 * @param options the reads and the clock, each defaulted to production, and the herdr session
 * @param options.run runs herdr with the given arguments and returns its output
 * @param options.home the home directory whose transcripts are read
 * @param options.now the time the reset is compared with, in milliseconds
 * @param options.session the herdr session the seat is asked in
 */
export function sessionAllowance(label: string, { run = defaultRun, home = homedir(), now = Date.now(), session = ORG_SESSION }: { run?: (args: string[]) => string; home?: string; now?: number; session?: string; } = {}): { state: "limited"; until: number; text: string; } | { state: "clear"; } | { state: "unknown"; why: string; } {
  try {
    return allowanceOf(JSON.parse(run(["--session", session, "agent", "get", herdrAgentName(label)]))?.result?.agent, home, now);
  } catch (err: any) {
    return { state: "unknown", why: firstLine(err) };
  }
}

/**
 * A `codex` reviewer has another allowance and another message, so it is never limited here.
 * @param agent what `herdr agent get` says of the session
 * @param home the home directory whose transcripts are read
 * @param now the time the reset is compared with, in milliseconds
 */
export function allowanceOf(agent: any, home: string, now: number): ReturnType<typeof sessionAllowance> {
  if (agent?.agent !== "claude") return { state: "clear" };
  const id = String(agent?.agent_session?.value ?? "");
  if (!SESSION_ID.test(id)) return { state: "unknown", why: "herdr names no session id" };
  const spent = limitSaidBy(id, home);
  return spent !== null && spent.until > now ? { state: "limited", until: spent.until, text: spent.text } : { state: "clear" };
}

/**
 * The allowance message a session LAST SAID, with the time its reset comes, or `null` when its last word is not that message. A message whose reset
 * cannot be read is held an hour from when it was said ({@link LIMIT_UNREADABLE_HOLD_MS}).
 * @param sessionId the session's id, which is its transcript's file name
 * @param home the home directory whose transcripts are read
 */
export function limitSaidBy(sessionId: string, home: string): { text: string; until: number; } | null {
  const said = lastSaidBy(sessionId, home);
  return said === null ? null : spentIn(said);
}

/**
 * What a session last said, as an ASSISTANT: `null` when it has no transcript yet (it has said nothing, so it has not
 * been told no) or when the last thing in it is not the session's own reply (a prompt in flight, or an answer to one).
 * @param sessionId the session's id, which is its transcript's file name
 * @param home the home directory whose transcripts are read
 */
export function lastSaidBy(sessionId: string, home: string): { text: string; at: number; } | null {
  const path = transcriptOf(sessionId, home);
  const said = path === null ? null : lastSaidIn(path);
  return said?.role === "assistant" ? { text: said.text.trim(), at: said.at } : null;
}

/**
 * @param sessionId the session's id, which is its transcript's file name
 * @param home the home directory that holds the projects
 * @returns the transcript, wherever its project directory is
 */
export function transcriptOf(sessionId: string, home: string): string | null {
  const root = join(home, ".claude", "projects");
  for (const dir of readdirSync(root)) {
    const candidate = join(root, dir, `${sessionId}.jsonl`);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

type PausedNowOptions = { dir?: string; state?: CanaryState; account?: string; };

/**
 * The gate's pause for the tick that asks, or `null`. A flag that reads OFF holds nothing whatever the record says, so switching it off is the revert.
 * Otherwise (on, or unknown) the record for `account` decides, and a record that cannot be read holds {@link UNREADABLE_PAUSE}.
 * `dir` is the state directory the canary is read from, so a test points it at a fixture; `state` is given by a test to skip that read.
 * @param now the time of the tick, in milliseconds
 * @param options the state directory and the account the tick reads, each defaulted as in production
 * @param options.dir the state directory the canary is read from
 * @param options.state the canary state a test gives, in place of reading it
 * @param options.account the account whose record is read, the home directory by default
 */
export function pausedNow(now: number, options: PausedNowOptions = {}): AccountLimit | null {
  const { dir = REVIEWER_STATE_DIR, state, account = homedir() } = options;
  if (accountLimitFlag(dir, state) === "off") return null;
  return pauseRecorded(now, dir, account);
}

/**
 * The flag, read from the canary state at `dir` (or the `state` a test gives). `unknown` when that state cannot be read, which the flag's own reader reports
 * and reads OFF; an unknown flag is not a switched-off one.
 */
export function accountLimitFlag(dir: string = REVIEWER_STATE_DIR, state?: CanaryState): FlagReading {
  let unreadable = false;
  const canary = state ?? readReenqueueState(dir, () => { unreadable = true; });
  if (unreadable) return "unknown";
  return flagReadingOf(canary);
}

function flagReadingOf(canary: CanaryState): FlagReading {
  try {
    return machineryFlagOn(canary, ACCOUNT_LIMIT_FLAG) ? "on" : "off";
  } catch {
    return "unknown";
  }
}

/**
 * The line a refused order is given, naming the session that spent the allowance and when the pause ends.
 * @param limit the pause in force, as the record gives it
 */
export function pauseRefusal(limit: AccountLimit): string {
  if (limit.seenOn === UNREADABLE_RECORD) {
    return `${ACCOUNT_LIMIT_FILE} cannot be read, so the account's Claude allowance is not known to be back (${ACCOUNT_LIMIT_FLAG}): `
      + "no Claude seat is started or prompted, and no row is claimed, until the file is repaired or removed";
  }
  return `the account's Claude allowance is spent on "${limit.seenOn}" until ${new Date(limit.limitedUntil).toISOString()} `
    + `(${ACCOUNT_LIMIT_FLAG}): no Claude seat is started or prompted, and no row is claimed, until then`;
}
