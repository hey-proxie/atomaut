/**
 * @file Which process a pane runs, asked of herdr once (HEY-677): the shell of a live pane cannot change, and its Claude process can only change by ending or
 * leaving the foreground, both of which `/proc/<pid>/stat` shows. Only the pid and its start are kept, so everything else is read from `/proc` each time.
 * herdr never gives a closed pane's id to another pane, so a kept pid that still runs is still that pane's. Only reads.
 */
import { parseStat } from "../host-pressure/host-readings/run-processes.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import type { HerdrAsync } from "../pool/pool-herdr.types.ts";
import { shellPidOf } from "../run-scope/herdr-answers.ts";
import type { KeptProcess, PaneAsk, PaneRole, PaneStat } from "./pane-process.types.ts";

/** What is kept, by the herdr that answered, so that one pool's readers share it and it goes with the pool. */
const keptBy = new WeakMap<HerdrAsync, Map<string, KeptProcess>>();

/** The pid of the foreground `claude` process of the pane `ask` names, or null when herdr names none, which is never kept. Rejects when herdr does. */
export function claudePidIn(ask: PaneAsk): Promise<number | null> {
  return pidIn(ask, { name: "claude", pidIn: claudePidOf, isStillThere: (stat) => stat.comm === "claude" && stat.isForeground });
}

/** The pid of the shell of the pane `ask` names, or null when herdr names none. Rejects when herdr does. */
export function shellPidIn(ask: PaneAsk): Promise<number | null> {
  return pidIn(ask, { name: "shell", pidIn: shellPidOf, isStillThere: () => true });
}

/**
 * The pid of the foreground `claude` process herdr reports for a pane, or null. PURE.
 * @param processInfo the JSON herdr prints for the pane's process info
 */
export function claudePidOf(processInfo: string): number | null {
  const processes = foregroundProcessesOf(processInfo);
  if (!Array.isArray(processes)) return null;
  const claude = processes.find((each) => each?.name === "claude" && Number.isSafeInteger(each?.pid));
  return claude === undefined ? null : Number(claude.pid);
}

function foregroundProcessesOf(processInfo: string): unknown {
  try {
    return JSON.parse(processInfo)?.result?.process_info?.foreground_processes;
  } catch {
    return null;
  }
}

async function pidIn(ask: PaneAsk, role: PaneRole): Promise<number | null> {
  const kept = keptFor(ask.herdrCall);
  const key = `${role.name} ${ask.herdrSession} ${ask.pane}`;
  const held = kept.get(key);
  if (held !== undefined && (await isSame(ask, role, held))) return held.pid;
  kept.delete(key);
  const pid = role.pidIn(await ask.herdrCall(["--session", ask.herdrSession, "pane", "process-info", "--pane", ask.pane], HERDR_CALL_MS));
  const stat = pid === null ? null : await statOf(ask, pid);
  if (pid !== null && stat !== null) kept.set(key, { pid, started: stat.started });
  return pid;
}

function keptFor(herdr: HerdrAsync): Map<string, KeptProcess> {
  const kept = keptBy.get(herdr) ?? new Map<string, KeptProcess>();
  keptBy.set(herdr, kept);
  return kept;
}

/** Whether the process `held` names, read through `ask`, is still there and still the one `role` wants. */
async function isSame(ask: PaneAsk, role: PaneRole, held: KeptProcess): Promise<boolean> {
  const stat = await statOf(ask, held.pid);
  return stat !== null && stat.started === held.started && role.isStillThere(stat);
}

/** What the `stat` of process `pid`, read through `ask`, says now, or null when it cannot be read: a process that cannot be checked is asked about again. */
async function statOf(ask: PaneAsk, pid: number): Promise<PaneStat | null> {
  try {
    return paneStatOf(await ask.read(`/proc/${pid}/stat`));
  } catch {
    return null;
  }
}

/**
 * The name, the start and whether the process is in the foreground of its terminal, from the `text` of its `stat`, or null. After the name that file gives the state, the parent, the process group, the
 * session, the terminal and the terminal's foreground group (`tpgid`): a process is in the foreground when its group is that one. PURE.
 */
function paneStatOf(text: string): PaneStat | null {
  const parsed = parseStat(text);
  if (parsed === null) return null;
  const fields = text.slice(text.lastIndexOf(")") + 1).trim().split(/\s+/);
  return { comm: parsed.comm, started: parsed.started, isForeground: fields[2] === fields[5] };
}
