/**
 * The server that holds the terminal's port from outside its unit (HEY-296): ended when it is a copy atomaut installed before, else said and left alone.
 *
 * AN OLDER COPY OF THE TERMINAL KEEPS THE PORT, so the unit restarts until its limit and the terminal in use stays the old release. It is ours only when ALL of these hold: it belongs to this user and is
 * outside the terminal unit's own cgroup; it, or its child, listens on the unit's port; and its environment has the unit's own four names (`SAME_AS_UNIT`), a combination `terminal.ts` alone sets. A child that
 * listens must pass too: no process that fails a condition is signalled.
 * Anything else, or anything that cannot be read, is never signalled: one line says the pid, its program's folder and the condition that failed. No value of its environment is printed.
 * @module
 */
import { isWithin } from "../herdr/herdr-place.ts";
import type { Run } from "../service.ts";

/** The variables a server must share with the unit, and the only ones read from its environment. */
export const SAME_AS_UNIT = ["PORT", "HERDR_SOCKET", "HERDR_PLUGIN_STATE_DIR", "HERDR_PLUGIN_CONFIG_DIR"] as const;

/** A socket that listens on the port: its owner, and the process that holds it, or null when that cannot be seen. */
export type Listener = Readonly<{ uid: number; pid: number | null }>;

/** What is known of a process. A null is a thing that could not be read; `environment` holds only `SAME_AS_UNIT`. */
export type ProcessFacts = Readonly<{
  uid: number;
  ppid: number;
  /** When it started, so a pid that was reused is not taken for it. */
  startTime: string;
  cgroup: string | null;
  environment: Readonly<Record<string, string>> | null;
  /** The folder of its program. */
  folder: string | null;
}>;

/** The reads and signals this needs of the machine, and where its lines go. */
export type PortHost = Readonly<{
  /** The sockets listening where the unit would, or null when they cannot be read. */
  listeners: (port: number) => readonly Listener[] | null;
  /** The process `pid`, or null when it is gone. */
  process: (pid: number) => ProcessFacts | null;
  signal: (pid: number, signal: "SIGTERM" | "SIGKILL") => void;
  pause: (ms: number) => void;
  say: (line: string) => void;
}>;

/** The unit about to run: its name, and the environment its text sets. */
export type HeldUnit = Readonly<{ id: string; environment: Readonly<Record<string, string>> }>;

/** The machine the unit runs on. */
export type Machine = Readonly<{ host: PortHost; uid: number; run: Run }>;

type Target = Readonly<{ pid: number; facts: ProcessFacts }>;

/** What every judgement is made with: the unit's environment, this user, the unit's cgroup (`""` when it has none, null when systemd cannot say), and the machine's reads. */
type Judging = Readonly<{ unit: HeldUnit; uid: number; cgroup: string | null; host: PortHost }>;

const TERM_WAIT_MS = 10_000;
const KILL_WAIT_MS = 2_000;
const POLL_MS = 250;

/**
 * Frees the port of `unit` of every older copy of the terminal that holds it.
 * @param unit the terminal's unit
 * @param machine where the port is held: its reads and signals, this user, and systemctl
 * @returns whether a copy was ended
 */
export function freeTerminalPort(unit: HeldUnit, machine: Machine): boolean {
  const { host, uid, run } = machine;
  const port = Number(unit.environment.PORT);
  const listeners = host.listeners(port);
  if (listeners === null) host.say(`who holds port ${port} cannot be read, so nothing on it was ended`);
  if (listeners === null || listeners.length === 0) return false;
  const judging = { unit, uid, cgroup: unitCgroup(unit.id, run), host };
  return listeners.map((listener) => freeOne(listener, judging)).includes(true);
}

/** The cgroup of the unit `id`, asked through `run`: `""` when it does not run, null when systemd cannot say. */
function unitCgroup(id: string, run: Run): string | null {
  const shown = run("systemctl", ["--user", "show", "--property=ControlGroup", "--value", id]);
  return shown.status === 0 ? shown.stdout.trim() : null;
}

/** Ends the copy that `listener` is, or says why it is left, as `judging` finds it. @returns whether one was ended */
function freeOne(listener: Listener, judging: Judging): boolean {
  const { pid } = listener;
  const facts = pid === null ? null : judging.host.process(pid);
  if (pid === null || facts === null) return leaveUnseen(listener, judging);
  return isInUnit(facts, judging) ? false : endOrLeave({ pid, facts }, judging);
}

/** Says that the holder of the listener of `uid`, whose process cannot be seen, was left, with the port and user that `judging` has. @returns false: none was ended */
function leaveUnseen({ uid }: Listener, judging: Judging): false {
  const why = uid === judging.uid ? "its process cannot be seen" : "it belongs to another user";
  judging.host.say(`port ${judging.unit.environment.PORT} is held by a process of user ${uid}, which was not ended: ${why}`);
  return false;
}

/** Ends the copy that the `listening` process belongs to, or says the condition it fails in `judging`. @returns whether one was ended */
function endOrLeave(listening: Target, judging: Judging): boolean {
  const top = topmostOurs(listening, judging);
  if (top !== null) return end(top.pid === listening.pid ? [top] : [top, listening], judging);
  judging.host.say(`port ${judging.unit.environment.PORT} is held by ${named(listening)}, which was not ended: ${whyNotOurs(listening.facts, judging)}`);
  return false;
}

function named({ pid, facts }: Target): string {
  const { unit } = serviceOf(facts.cgroup);
  return `pid ${pid}${unit === null ? "" : ` of ${unit}`} (program folder ${facts.folder ?? "unreadable"})`;
}

/** The service a control group is in, or null: `isUserUnit` says the user's own manager runs it, so `systemctl --user` acts on it. */
export type Service = Readonly<{ unit: string | null; isUserUnit: boolean }>;

/**
 * The systemd service of a process in `cgroup`: the last `.service` of it. Under a user's manager only what is below `user@<uid>.service` counts, so a process of a session's scope is in no service, and never in the manager itself. PURE.
 * @param cgroup the process's control group, or null when it cannot be read
 */
export function serviceOf(cgroup: string | null): Service {
  const parts = (cgroup ?? "").split("/");
  const manager = parts.findIndex((part) => /^user@\d+\.service$/.test(part));
  const unit = parts.slice(manager + 1).findLast((part) => part.endsWith(".service")) ?? null;
  return { unit, isUserUnit: unit !== null && manager !== -1 };
}

/** Who holds a port: the user, and the process and its service where they can be seen. */
export type PortHolder = Service & Readonly<{ uid: number; pid: number | null }>;

/**
 * Who listens on `port` from outside the unit `unitId`, or null when nobody does or the listeners cannot be read. It signals nothing.
 * @param port the unit's port
 * @param unitId the unit whose own processes are passed over
 * @param host the machine's reads
 */
export function portHolder(port: number, unitId: string, host: Pick<PortHost, "listeners" | "process">): PortHolder | null {
  const holders = (host.listeners(port) ?? []).map(({ uid, pid }) => ({ uid, pid, cgroup: pid === null ? null : (host.process(pid)?.cgroup ?? null) }));
  const outside = holders.find(({ cgroup }) => !(cgroup ?? "").split("/").includes(unitId));
  return outside === undefined ? null : { uid: outside.uid, pid: outside.pid, ...serviceOf(outside.cgroup) };
}

const isInUnit = ({ cgroup }: ProcessFacts, { cgroup: unit }: Judging): boolean => cgroup !== null && unit !== null && isWithin(cgroup, unit);

/** Null when `judging` finds the `listening` process not ours, whatever its parent is. Else its parent when that is ours too (the launcher, which could start the server again), else the listener. */
function topmostOurs(listening: Target, judging: Judging): Target | null {
  if (whyNotOurs(listening.facts, judging) !== null) return null;
  const { ppid } = listening.facts;
  const parent = ppid > 1 ? judging.host.process(ppid) : null;
  return parent !== null && whyNotOurs(parent, judging) === null ? { pid: ppid, facts: parent } : listening;
}

/** The first condition the process of `facts` fails in `judging`, or null when it is ours. */
function whyNotOurs(facts: ProcessFacts, judging: Judging): string | null {
  if (facts.uid !== judging.uid) return "it belongs to another user";
  if (judging.cgroup === null) return `systemd does not say the control group of ${judging.unit.id}`;
  if (facts.cgroup === null) return "its control group cannot be read";
  if (isInUnit(facts, judging)) return `it is inside ${judging.unit.id}`;
  return whyEnvironmentDiffers(facts.environment, judging.unit);
}

function whyEnvironmentDiffers(environment: ProcessFacts["environment"], unit: HeldUnit): string | null {
  if (environment === null) return "its environment cannot be read";
  const differs = SAME_AS_UNIT.filter((name) => environment[name] === undefined || environment[name] !== unit.environment[name]);
  return differs.length === 0 ? null : `its ${differs.join(", ")} ${differs.length === 1 ? "is" : "are"} not the unit's`;
}

/** Ends `targets`, the topmost first, on the machine of `judging`, and says how it went. @returns whether all of them ended */
function end(targets: readonly Target[], judging: Judging): boolean {
  const { host, unit } = judging;
  const [top] = targets as readonly [Target, ...Target[]];
  const ended = signalUntilGone(targets, host);
  const port = unit.environment.PORT;
  host.say(ended ? `ended the old terminal copy that held port ${port}: ${named(top)}` : `the old terminal copy on port ${port}, ${named(top)}, did not end`);
  return ended;
}

/** SIGTERM to the first of `targets`, then SIGKILL on `host` to whichever of them outlives the wait. @returns whether all of them ended */
function signalUntilGone(targets: readonly Target[], host: PortHost): boolean {
  signalIfSame(targets.slice(0, 1), "SIGTERM", host);
  if (!hasEnded(targets, TERM_WAIT_MS, host)) signalIfSame(targets, "SIGKILL", host);
  return hasEnded(targets, KILL_WAIT_MS, host);
}

const isRunning = ({ pid, facts }: Target, host: PortHost): boolean => host.process(pid)?.startTime === facts.startTime;

function signalIfSame(targets: readonly Target[], signal: "SIGTERM" | "SIGKILL", host: PortHost): void {
  for (const target of targets.filter((each) => isRunning(each, host))) host.signal(target.pid, signal);
}

/** Whether every one of `targets` is gone from `host` within `waitMs`. */
function hasEnded(targets: readonly Target[], waitMs: number, host: PortHost): boolean {
  for (let waited = 0; targets.some((target) => isRunning(target, host)); waited += POLL_MS) {
    if (waited >= waitMs) return false;
    host.pause(POLL_MS);
  }
  return true;
}
