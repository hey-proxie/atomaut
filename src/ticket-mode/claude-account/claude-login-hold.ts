// @ts-check
/**
 * The pool's watch of the host's Claude login (HEY-120): the hold on starts, the runs held at the login screen, the one needs-you item, and the resume when the login works again.
 *
 * THREE THINGS RAISE THE HOLD, AND ONE THING CLEARS IT. A read of `claude auth status` that says the login is spent (`check`), a worker's pane at the login screen (`pane`), or `fill()`'s own read before it starts a run. While it
 * stands no run starts and no held run is given a fresh agent. A `check` hold clears on one status read that says the login works; a `pane` hold needs a probe too, because the status can say logged in while the server refuses
 * the login. Each held run is then queued again as `login-restored`, keeping its session, and is not charged a fallback.
 *
 * THE READS ARE MADE BESIDE THE PASS, NOT IN IT, as the host's alerts are: the tick does not wait for a command. `fill()` waits for one, within `ctx.readMs`, only when a start is due and the last read is old. A read that cannot
 * be made or parsed changes nothing and is said once: a flaky command is not proof the login is gone.
 */
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { withinTime } from "../../install/time-limit.ts";
import { boardSignalsPath, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { dropLoginHeld, holdLogin, holdRunOnLogin, loginAct, loginFromStatus, loginHoldChanges, loginSentence, LOGIN_CHECK_EVERY_MS, LOGIN_PROBE_EVERY_MS, paneLoginState, releaseLogin, releaseRunOnLogin, type ClaudeLoginReads, type LoginRead } from "./claude-login.ts";
import { closeReplaced } from "../pool-resume/pool-fresh-agent.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { outcomeWritten } from "../pool-settle/pool-outcome.ts";
import { readScreen } from "../pool-resume/pool-resume.ts";
import { forgetRun, log, messageOf, runMembers, runPlace, update, updateEach } from "../pool/pool-state.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";

/** What the pool keeps of the host's login between passes: when it was last read, when it was last probed, the read in flight, what was said once, and the signal list last written. */
export type ClaudeLoginState = { at: number | null; probedAt: number | null; pending: Promise<void> | null; said: Set<string>; signalled: string | null };

/** A pool's login state before anything has been read. */
export const newClaudeLoginState = (): ClaudeLoginState => ({ at: null, probedAt: null, pending: null, said: new Set(), signalled: null });

/**
 * Bring the login of the pool `ctx` up to date, in the tick beside the host's alerts: the needs-you item is settled on the queue as it is now, and a read of the login is started when {@link LOGIN_CHECK_EVERY_MS} has passed
 * since the last, and NOT waited for. A read is not started while the last is still out, and none throws. With no hold the read still runs, so an expired login is caught while the board is idle or full. {@link claudeLoginSettled}
 * waits for it.
 */
export function refreshClaudeLogin(ctx: PoolContext): void {
  settleSignal(ctx);
  startRead(ctx);
}

/** Settles once the read {@link refreshClaudeLogin} last started for the pool `ctx` has answered and the hold is settled on it (at once when none is out). Never rejects. */
export const claudeLoginSettled = (ctx: PoolContext): Promise<void> => ctx.claudeLogin.pending ?? Promise.resolve();

/**
 * The starts `due` for the pool `ctx`, decided again after the login is read: the login is read when it has not been for {@link LOGIN_CHECK_EVERY_MS}, waited for within `ctx.readMs`, and a read that says it expired raises
 * the hold, so nothing starts into it. Nothing is read when no start is due, or without `deps.claudeLoginReads`. Never throws.
 */
export async function startsAfterLoginCheck<Start>(ctx: PoolContext, due: () => Start[]): Promise<Start[]> {
  if (due().length === 0 || ctx.deps.claudeLoginReads === undefined) return due();
  await waitForRead(ctx, startRead(ctx) ?? ctx.claudeLogin.pending);
  return due();
}

/** Start a read of the login for `ctx` when one is due and none is out, and the read it started, or null. */
function startRead(ctx: PoolContext): Promise<void> | null {
  const reads = ctx.deps.claudeLoginReads;
  const state = ctx.claudeLogin;
  if (reads === undefined || state.pending !== null || !readDue(ctx)) return null;
  state.pending = readLogin(ctx, reads).finally(() => { state.pending = null; });
  return state.pending;
}

/** Wait for the `read` of the login of `ctx`, if there is one, within `ctx.readMs`; a read that is late is said once, and nothing is held for it. */
async function waitForRead(ctx: PoolContext, read: Promise<void> | null): Promise<void> {
  try {
    if (read !== null) await withinTime(ctx.readMs, "the host's Claude login read", read);
  } catch (err) {
    sayOnce(ctx, "late", `the host's Claude login could not be read before a start, so nothing is held for it: ${messageOf(err).split("\n")[0]}`);
  }
}

/** Whether the login of `ctx` is due to be read: none has been, or {@link LOGIN_CHECK_EVERY_MS} has passed since the last started. */
const readDue = (ctx: PoolContext): boolean => ctx.claudeLogin.at === null || ctx.now() - ctx.claudeLogin.at >= LOGIN_CHECK_EVERY_MS;

/** Say `line` in the log once for `topic`, for the pool `ctx`: a read that keeps failing is not logged on every pass. */
function sayOnce(ctx: PoolContext, topic: string, line: string): void {
  const state = ctx.claudeLogin;
  if (state.said.has(topic)) return;
  state.said.add(topic);
  log(line);
}

/** One read of the login by `reads` for `ctx`, and what it settles: a spent login raises a `check` hold, a working one clears the hold, and an unknown one changes nothing. Never throws. */
async function readLogin(ctx: PoolContext, reads: ClaudeLoginReads): Promise<void> {
  const state = ctx.claudeLogin;
  state.at = ctx.now();
  const read = await statusRead(ctx, reads);
  await settleRead(ctx, reads, read);
  settleSignal(ctx);
}

/** What the `read` of `reads` for `ctx` settles on the queue. */
async function settleRead(ctx: PoolContext, reads: ClaudeLoginReads, read: LoginRead): Promise<void> {
  if (read.state === "unknown") sayOnce(ctx, `unknown:${read.why}`, `the host's Claude login could not be read, so the board keeps what it knew: ${read.why}`);
  else ctx.claudeLogin.said.clear();
  if (read.state === "expired") raiseHold(ctx, { host: reads.host, via: "check", why: read.why });
  else if (read.state === "ok" && ctx.store.get().claudeLogin !== undefined && await mayClear(ctx, reads)) await clearHold(ctx, reads.host);
}

/** What `claude auth status` says now, through `reads`, for `ctx`: a read that throws or does not answer is `unknown`, with why. Never throws and never echoes the command's output. */
async function statusRead(ctx: PoolContext, reads: ClaudeLoginReads): Promise<LoginRead> {
  try {
    return loginFromStatus(await withinTime(ctx.readMs, "claude auth status", reads.status()), ctx.now());
  } catch (err) {
    return { state: "unknown", why: messageOf(err).split("\n")[0] };
  }
}

/** Whether a `status` that says the login works is enough to clear the hold of `ctx`: a `check` hold clears on it; a `pane` hold needs one probe through `reads` to pass, made at most every {@link LOGIN_PROBE_EVERY_MS}. */
async function mayClear(ctx: PoolContext, reads: ClaudeLoginReads): Promise<boolean> {
  const state = ctx.claudeLogin;
  if (ctx.store.get().claudeLogin?.via !== "pane") return true;
  if (state.probedAt !== null && ctx.now() - state.probedAt < LOGIN_PROBE_EVERY_MS) return false;
  state.probedAt = ctx.now();
  return probePasses(ctx, reads);
}

/** Whether the probe of `reads` passes, within a generous multiple of the read limit of the pool `ctx`: one that fails, throws or is late does not. */
async function probePasses(ctx: PoolContext, reads: ClaudeLoginReads): Promise<boolean> {
  try {
    return await withinTime(ctx.readMs * 6, "the Claude login probe", reads.probe());
  } catch {
    return false;
  }
}

/** How a hold on the login is raised: the `host` it is on, where it was seen (`via`), and `why`, which is said once when the hold begins. */
type Raise = Readonly<{ host: string; via: "check" | "pane"; why: string }>;

/** Hold every start of the pool `ctx` on the login, from now or from when it was first held. `raise` says on which host, seen where, and why. Said once, when it begins. */
function raiseHold(ctx: PoolContext, raise: Raise): void {
  const queue = ctx.store.get();
  const hold = { since: ctx.now(), via: raise.via, host: raise.host };
  if (holdLogin(queue, hold) !== queue) update(ctx, (latest) => holdLogin(latest, hold));
  if (queue.claudeLogin === undefined) log(`${loginSentence(raise.host)} (${raise.why}): no run starts and no held run is restarted until a read says the login works`);
}

/** Drop the hold of the pool `ctx` on `host`, and queue each run held at the login screen again with its session, as `login-restored`: its workspace is closed first, so no agent is left at the login screen. */
async function clearHold(ctx: PoolContext, host: string): Promise<void> {
  const held = ctx.store.get().entries.filter((entry) => entry.phase === "running" && entry.loginHeld !== undefined);
  closeHeldWorkspaces(ctx, held);
  const at = ctx.now();
  update(ctx, (queue) => held.reduce((next, entry) => releaseRunOnLogin(next, entry.ticket.key, { at, session: sessionOf(ctx, entry) }), releaseLogin(queue)));
  log(`the Claude login on ${host} works again: the hold on starts is dropped and ${held.length} held run${held.length === 1 ? "" : "s"} resume`);
  if (held.length > 0) ctx.wake.run();
}

/** Close the workspace of each run of `held` once in the pool `ctx`, and forget the run: a batch's members share one. */
function closeHeldWorkspaces(ctx: PoolContext, held: readonly Entry[]): void {
  const owners = held.filter((entry, at) => held.findIndex((other) => other.workspace === entry.workspace && other.batch === entry.batch) === at);
  for (const entry of owners) closeAndForget(ctx, entry);
}

/** Close the workspace of `entry` in the pool `ctx` and forget its run's bookkeeping. */
function closeAndForget(ctx: PoolContext, entry: Entry): void {
  closeReplaced(ctx, entry);
  forgetRun(ctx, runPlace(ctx, entry).name);
}

/** The Claude session the held run `entry`'s agent had in the pool `ctx`, when the pool learned it: the run's next round resumes it. */
const sessionOf = (ctx: PoolContext, entry: Entry): string | undefined => (entry.workspace === undefined ? undefined : ctx.claudeSessions.get(entry.workspace));

/** Write the `claude-login` list of the board's signals for `ctx` when it is not what was last written: one item while the hold stands, and none once it is dropped, which is how the item clears itself. Nothing is written for a board that never held and has no signal file. */
function settleSignal(ctx: PoolContext): void {
  const state = ctx.claudeLogin;
  const signals = signalsOf(ctx);
  const text = JSON.stringify(signals);
  if (!signalsDue(ctx, text, signals)) return;
  if (writeSignals(ctx, signals)) state.signalled = text;
}

/** Whether the list `signals`, as the `text` of it, is to be written for the pool `ctx`: it is not what was last written, and an empty first list is written only where there is a file it may clear an earlier item from. */
function signalsDue(ctx: PoolContext, text: string, signals: readonly BoardSignal[]): boolean {
  const { signalled } = ctx.claudeLogin;
  if (signalled === text) return false;
  return signalled !== null || signals.length > 0 || existsSync(boardSignalsPath(ctx.settings.stateDir));
}

/** The one signal a hold raises in the pool `ctx`, or none: the host's login is one needs-you item however many runs it holds. PURE. */
function signalsOf(ctx: PoolContext): readonly BoardSignal[] {
  const hold = ctx.store.get().claudeLogin;
  return hold === undefined ? [] : [{ kind: "claude-login", key: null, target: hold.host, reason: loginSentence(hold.host), since: hold.since, act: loginAct(hold.host) }];
}

/** Whether the `signals` were written to the board's signal file of `ctx`; a refusal is said once, and tried again on the next pass. */
function writeSignals(ctx: PoolContext, signals: readonly BoardSignal[]): boolean {
  try {
    setSignals(ctx.settings.stateDir, "claude-login", signals);
    return true;
  } catch (err) {
    sayOnce(ctx, "signal", `the Claude login signal could not be written, so it is tried again on the next pass: ${messageOf(err).split("\n")[0]}`);
    return false;
  }
}

/**
 * Read whether the pane of the running run `entry` is at Claude Code's login screen, on the status `seen` this pass read, and hold it as Waiting: Claude login, never restarting it: the login is the host's. True while it is held:
 * the caller then skips every later step for the run (no start dialog, no safety prompt, no restart on a dialog, no end for having no outcome, no idle resume), as it does for a run out of allowance. A working agent is not at the
 * login screen, so its pane is not read, and a mark it carried is dropped. Neither is a run that wrote its outcome (it settles, whatever its pane quotes) or a talk session (a person's own, which a hold never stops). A pane that cannot be read keeps the mark the run has. `ctx` is the pool's.
 */
export async function watchLogin(ctx: PoolContext, entry: Entry, seen: string): Promise<boolean> {
  if (seen === "working") return clearMarkOfWorking(ctx, entry);
  if (entry.talk === true || outcomeWritten(runPlace(ctx, entry).dir)) return false;
  const screen = await readScreen(ctx, runPlace(ctx, entry));
  const current = ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key);
  if (current?.phase !== "running") return false;
  if (screen === null || paneLoginState(screen) === null) return current.loginHeld !== undefined;
  holdAtLoginScreen(ctx, current);
  return true;
}

/** A run whose agent works is not at the login screen: the mark `entry` carried in the pool `ctx` is dropped. Never held. */
function clearMarkOfWorking(ctx: PoolContext, entry: Entry): boolean {
  if (entry.loginHeld !== undefined) updateEach(ctx, runMembers(ctx, entry), dropLoginHeld);
  return false;
}

/**
 * Hold the run `entry`, at the login screen, as Waiting: Claude login, and every start on the host's login: it is the host's, not the run's. The hold is raised on the queue, so a restart of the instance keeps it, and the
 * board reads the login to clear it. Said once, when the run is first held. `ctx` is the pool's.
 */
function holdAtLoginScreen(ctx: PoolContext, entry: Entry): void {
  if (entry.loginHeld === undefined) log(`${entry.batch ?? entry.ticket.key} is at the Claude login screen: held as Waiting: Claude login, not restarted`);
  const at = ctx.now();
  const members = runMembers(ctx, entry);
  if (members.some((member) => loginHoldChanges(ctx.store.get(), member.ticket.key))) updateEach(ctx, members, (queue, member) => holdRunOnLogin(queue, member, at));
  raiseHold(ctx, { host: ctx.deps.claudeLoginReads?.host ?? hostname(), via: "pane", why: "a worker's pane is at the login screen" });
  settleSignal(ctx);
}
