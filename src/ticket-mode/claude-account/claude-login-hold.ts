// @ts-check
/**
 * The pool's watch of the host's Claude login (HEY-120): the hold on starts, the runs held at the login screen, the one needs-you item, and the resume when the login works again.
 *
 * THREE THINGS RAISE THE HOLD, AND ONE THING CLEARS IT. A read of `claude auth status` that says the login is spent (`check`), a worker's pane at the login screen (`pane`), or `fill()`'s own read before it starts a run. While it
 * stands no run starts and no held run is given a fresh agent. A `check` hold clears on one status read that says the login works; a `pane` hold needs a probe too, because the status can say logged in while the server refuses
 * the login. Each held run is then queued again as `login-restored`, keeping its session, and is not charged a fallback.
 *
 * THE READS ARE MADE BESIDE THE PASS, NOT IN IT, as the host's alerts are: the tick does not wait for a command. `fill()` waits for one, within `context.readMs`, only when a start is due and the last read is old. A read that cannot
 * be made or parsed changes nothing and is said once: a flaky command is not proof the login is gone.
 */
import { hostname } from "node:os";
import { withinTime } from "../../install/time-limit.ts";
import { readKept, forgetIfLost } from "../../lib/state-files/kept-writes.ts";
import { boardSignalsPath, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { dropLoginHeld, holdLogin, holdRunOnLogin, loginAct, loginFromStatus, isLoginHoldChanging, loginSentence, LOGIN_CHECK_EVERY_MS, LOGIN_PROBE_EVERY_MS, paneLoginState, releaseLogin, releaseRunOnLogin } from "./claude-login.ts";
import type { ClaudeLoginReads, LoginRead } from "./claude-login.types.ts";
import { closeReplaced } from "../pool-resume/pool-fresh-agent.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { readScreen } from "../pool-resume/pool-resume.ts";
import { forgetRun, log, messageOf, runMembers, runPlace, update, updateEach } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ClaudeLoginState, DueStarts, Raise } from "./claude-login-hold.types.ts";
import { isOutcomeWritten } from "../pool-settle/pool-outcome.ts";

/** A pool's login state before anything has been read. */
export const newClaudeLoginState = (): ClaudeLoginState => ({ at: null, probedAt: null, pending: null, said: new Set(), signalled: null });

/**
 * Bring the login of the pool `context` up to date, in the tick beside the host's alerts: the needs-you item is settled on the queue as it is now, and a read of the login is started when {@link LOGIN_CHECK_EVERY_MS} has passed
 * since the last, and NOT waited for. A read is not started while the last is still out, and none throws. With no hold the read still runs, so an expired login is caught while the board is idle or full. {@link claudeLoginSettled}
 * waits for it.
 */
export function refreshClaudeLogin(context: PoolContext): void {
  settleSignal(context);
  startRead(context);
}

/** Settles once the read {@link refreshClaudeLogin} last started for the pool `context` has answered and the hold is settled on it (at once when none is out). Never rejects. */
export const claudeLoginSettled = (context: PoolContext): Promise<void> => context.claudeLogin.pending ?? Promise.resolve();

/**
 * The starts `due` for the pool `context`, decided again after the login is read: the login is read when it has not been for {@link LOGIN_CHECK_EVERY_MS}, waited for within `context.readMs`, and a read that says it expired raises
 * the hold, so nothing starts into it. Nothing is read when no start is due, or without `deps.claudeLoginReads`. Never throws.
 */
export async function startsAfterLoginCheck<Start>(context: PoolContext, due: DueStarts<Start>): Promise<Start[]> {
  if (due().length === 0 || context.deps.claudeLoginReads === undefined) return due();
  await waitForRead(context, startRead(context) ?? context.claudeLogin.pending);
  return due();
}

/** Start a read of the login for `context` when one is due and none is out, and the read it started, or null. */
function startRead(context: PoolContext): Promise<void> | null {
  const reads = context.deps.claudeLoginReads;
  const state = context.claudeLogin;
  if (reads === undefined || state.pending !== null || !isReadDue(context)) return null;
  // eslint-disable-next-line unicorn/prefer-await -- the slot is cleared in the step the read settles, as a chain does; an await would add a turn before it clears
  state.pending = readLogin(context, reads).finally(() => { state.pending = null; });
  return state.pending;
}

/** Wait for the `read` of the login of `context`, if there is one, within `context.readMs`; a read that is late is said once, and nothing is held for it. */
async function waitForRead(context: PoolContext, read: Promise<void> | null): Promise<void> {
  try {
    if (read !== null) await withinTime(context.readMs, "the host's Claude login read", read);
  } catch (error) {
    sayOnce(context, "late", `the host's Claude login could not be read before a start, so nothing is held for it: ${messageOf(error).split("\n", 1)[0]}`);
  }
}

/** Whether the login of `context` is due to be read: none has been, or {@link LOGIN_CHECK_EVERY_MS} has passed since the last started. */
const isReadDue = (context: PoolContext): boolean => context.claudeLogin.at === null || context.now() - context.claudeLogin.at >= LOGIN_CHECK_EVERY_MS;

/** Say `line` in the log once for `topic`, for the pool `context`: a read that keeps failing is not logged on every pass. */
function sayOnce(context: PoolContext, topic: string, line: string): void {
  const state = context.claudeLogin;
  if (state.said.has(topic)) return;
  state.said.add(topic);
  log(line);
}

/** One read of the login by `reads` for `context`, and what it settles: a spent login raises a `check` hold, a working one clears the hold, and an unknown one changes nothing. Never throws. */
async function readLogin(context: PoolContext, reads: ClaudeLoginReads): Promise<void> {
  const state = context.claudeLogin;
  state.at = context.now();
  const read = await statusRead(context, reads);
  await settleRead(context, reads, read);
  settleSignal(context);
}

/** What the `read` of `reads` for `context` settles on the queue. */
async function settleRead(context: PoolContext, reads: ClaudeLoginReads, read: LoginRead): Promise<void> {
  if (read.state === "unknown") sayOnce(context, `unknown:${read.why}`, `the host's Claude login could not be read, so the board keeps what it knew: ${read.why}`);
  else context.claudeLogin.said.clear();
  if (read.state === "expired") raiseHold(context, { host: reads.host, via: "check", why: read.why });
  else if (read.state === "ok" && context.store.get().claudeLogin !== undefined && await canClear(context, reads)) await clearHold(context, reads.host);
}

/** What `claude auth status` says now, through `reads`, for `context`: a read that throws or does not answer is `unknown`, with why. Never throws and never echoes the command's output. */
async function statusRead(context: PoolContext, reads: ClaudeLoginReads): Promise<LoginRead> {
  try {
    return loginFromStatus(await withinTime(context.readMs, "claude auth status", reads.status()), context.now());
  } catch (error) {
    return { state: "unknown", why: messageOf(error).split("\n", 1)[0] };
  }
}

/** Whether a `status` that says the login works is enough to clear the hold of `context`: a `check` hold clears on it; a `pane` hold needs one probe through `reads` to pass, made at most every {@link LOGIN_PROBE_EVERY_MS}. */
async function canClear(context: PoolContext, reads: ClaudeLoginReads): Promise<boolean> {
  const state = context.claudeLogin;
  if (context.store.get().claudeLogin?.via !== "pane") return true;
  if (state.probedAt !== null && context.now() - state.probedAt < LOGIN_PROBE_EVERY_MS) return false;
  state.probedAt = context.now();
  return isProbePassing(context, reads);
}

/** Whether the probe of `reads` passes, within a generous multiple of the read limit of the pool `context`: one that fails, throws or is late does not. */
async function isProbePassing(context: PoolContext, reads: ClaudeLoginReads): Promise<boolean> {
  try {
    return await withinTime(context.readMs * 6, "the Claude login probe", reads.probe());
  } catch {
    return false;
  }
}

/** Hold every start of the pool `context` on the login, from now or from when it was first held. `raise` says on which host, seen where, and why. Said once, when it begins. */
function raiseHold(context: PoolContext, raise: Raise): void {
  const queue = context.store.get();
  const hold = { since: context.now(), via: raise.via, host: raise.host };
  if (holdLogin(queue, hold) !== queue) update(context, (latest) => holdLogin(latest, hold));
  if (queue.claudeLogin === undefined) log(`${loginSentence(raise.host)} (${raise.why}): no run starts and no held run is restarted until a read says the login works`);
}

/** Drop the hold of the pool `context` on `host`, and queue each run held at the login screen again with its session, as `login-restored`: its workspace is closed first, so no agent is left at the login screen. */
async function clearHold(context: PoolContext, host: string): Promise<void> {
  const held = context.store.get().entries.filter((entry) => entry.phase === "running" && entry.loginHeld !== undefined);
  closeHeldWorkspaces(context, held);
  const at = context.now();
  update(context, (queue) => {
    let next = releaseLogin(queue);
    for (const entry of held) next = releaseRunOnLogin(next, entry.ticket.key, { at, session: sessionOf(context, entry) });
    return next;
  });
  log(`the Claude login on ${host} works again: the hold on starts is dropped and ${held.length} held run${held.length === 1 ? "" : "s"} resume`);
  if (held.length > 0) context.wake.run();
}

/** Close the workspace of each run of `held` once in the pool `context`, and forget the run: a batch's members share one. */
function closeHeldWorkspaces(context: PoolContext, held: readonly Entry[]): void {
  const owners = held.filter((entry, at) => held.findIndex((other) => other.workspace === entry.workspace && other.batch === entry.batch) === at);
  for (const entry of owners) closeAndForget(context, entry);
}

/** Close the workspace of `entry` in the pool `context` and forget its run's bookkeeping. */
function closeAndForget(context: PoolContext, entry: Entry): void {
  closeReplaced(context, entry);
  forgetRun(context, runPlace(context, entry).name);
}

/** The Claude session the held run `entry`'s agent had in the pool `context`, when the pool learned it: the run's next round resumes it. */
const sessionOf = (context: PoolContext, entry: Entry): string | undefined => (entry.workspace === undefined ? undefined : context.claudeSessions.get(entry.workspace));

/** Write the `claude-login` list of the board's signals for `context` when it is not what was last written: one item while the hold stands, and none once it is dropped, which is how the item clears itself. Nothing is written for a board that never held and has no signal file. */
function settleSignal(context: PoolContext): void {
  const signals = signalsOf(context);
  const text = JSON.stringify(signals);
  if (!areSignalsDue(context, text, signals)) return;
  if (writeSignals(context, signals)) noteSignalled(context, text);
}

/** Hold `text` as what the pool `context` last wrote, until its write proves lost. */
function noteSignalled(context: PoolContext, text: string): void {
  const state = context.claudeLogin;
  const before = state.signalled;
  state.signalled = text;
  forgetIfLost(boardSignalsPath(context.settings.stateDir), () => { state.signalled = before; });
}

/** Whether the list `signals`, as the `text` of it, is to be written for the pool `context`: it is not what was last written, and an empty first list is written only where there is a file it may clear an earlier item from. */
function areSignalsDue(context: PoolContext, text: string, signals: readonly BoardSignal[]): boolean {
  const { signalled } = context.claudeLogin;
  if (signalled === text) return false;
  return signalled !== null || signals.length > 0 || readKept(boardSignalsPath(context.settings.stateDir)) !== null;
}

/** The one signal a hold raises in the pool `context`, or none: the host's login is one needs-you item however many runs it holds. PURE. */
function signalsOf(context: PoolContext): readonly BoardSignal[] {
  const hold = context.store.get().claudeLogin;
  return hold === undefined ? [] : [{ kind: "claude-login", key: null, target: hold.host, reason: loginSentence(hold.host), since: hold.since, act: loginAct(hold.host) }];
}

/** Whether the `signals` were written to the board's signal file of `context`; a refusal is said once, and tried again on the next pass. */
function writeSignals(context: PoolContext, signals: readonly BoardSignal[]): boolean {
  try {
    setSignals(context.settings.stateDir, "claude-login", signals);
    return true;
  } catch (error) {
    sayOnce(context, "signal", `the Claude login signal could not be written, so it is tried again on the next pass: ${messageOf(error).split("\n", 1)[0]}`);
    return false;
  }
}

/**
 * Read whether the pane of the running run `entry` is at Claude Code's login screen, on the status `seen` this pass read, and hold it as Waiting: Claude login, never restarting it: the login is the host's. True while it is held:
 * the caller then skips every later step for the run (no start dialog, no safety prompt, no restart on a dialog, no end for having no outcome, no idle resume), as it does for a run out of allowance. A working agent is not at the
 * login screen, so its pane is not read, and a mark it carried is dropped. Neither is a run that wrote its outcome (it settles, whatever its pane quotes) or a talk session (a person's own, which a hold never stops). A pane that cannot be read keeps the mark the run has. `context` is the pool's.
 */
export async function watchLogin(context: PoolContext, entry: Entry, seen: string): Promise<boolean> {
  if (seen === "working") return clearMarkOfWorking(context, entry);
  if (entry.talk === true || isOutcomeWritten(runPlace(context, entry).dir)) return false;
  const screen = await readScreen(context, runPlace(context, entry));
  const current = context.store.get().entries.find((queued) => queued.ticket.key === entry.ticket.key);
  if (current?.phase !== "running") return false;
  if (screen === null || paneLoginState(screen) === null) return current.loginHeld !== undefined;
  holdAtLoginScreen(context, current);
  return true;
}

/** A run whose agent works is not at the login screen: the mark `entry` carried in the pool `context` is dropped. Never held. */
function clearMarkOfWorking(context: PoolContext, entry: Entry): boolean {
  if (entry.loginHeld !== undefined) updateEach(context, runMembers(context, entry), dropLoginHeld);
  return false;
}

/**
 * Hold the run `entry`, at the login screen, as Waiting: Claude login, and every start on the host's login: it is the host's, not the run's. The hold is raised on the queue, so a restart of the instance keeps it, and the
 * board reads the login to clear it. Said once, when the run is first held. `context` is the pool's.
 */
function holdAtLoginScreen(context: PoolContext, entry: Entry): void {
  if (entry.loginHeld === undefined) log(`${entry.batch ?? entry.ticket.key} is at the Claude login screen: held as Waiting: Claude login, not restarted`);
  const at = context.now();
  const members = runMembers(context, entry);
  if (members.some((member) => isLoginHoldChanging(context.store.get(), member.ticket.key))) updateEach(context, members, (queue, member) => holdRunOnLogin(queue, member, at));
  raiseHold(context, { host: context.deps.claudeLoginReads?.host ?? hostname(), via: "pane", why: "a worker's pane is at the login screen" });
  settleSignal(context);
}
