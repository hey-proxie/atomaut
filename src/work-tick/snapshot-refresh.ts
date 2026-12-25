/**
 * The tick's repository snapshot, refreshed once before anything reads GitHub, and the scopes and clock the tick hands on after it.
 */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { homeHostConfig, stateEntryPath, type HostConfig } from "../host/host-config.ts";
import type { Scope } from "../events/event-queue.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { writeTickScopes } from "../ticks/tick-scopes.ts";
import { refreshTickSnapshot } from "../ticks/tick-snapshot.ts";
import type { TickEvents } from "../ticks/tick-snapshot.types.ts";
import { whatGhSaid } from "./tick-error-text.ts";
import { DUE_TICK_ENTRY, eventsForTick } from "./tick-events.ts";

/** The scopes the tick hands the gate (`tick-scopes.ts`), named in `A11Y_TICK_SCOPES_FILE` only for a webhook tick that hand over one. */
export const TICK_SCOPES_ENTRY = "tick-scopes.json";
export const TICK_SCOPES_ENV = "A11Y_TICK_SCOPES_FILE";
/** Where the tick hands variables down: the gate, wake and every child it starts inherit what is set here. */
export type HandedEnv = { set(name: string, value: string): void; unset(name: string): void; };
/** This process's own environment, which every child the tick starts inherits. */
const PROCESS_ENV: HandedEnv = {
  set: (name, value) => {
    process.env[name] = value;
  },
  unset: (name) => {
    delete process.env[name];
  },
};

type SnapshotRun = { declaration: () => import("../project/project-config.ts").ProjectDeclaration; configDir: string; refresh: typeof refreshTickSnapshot; env: HandedEnv; host: () => HostConfig | undefined; nowMs: number; };

/**
 * (#4148) THE TICK'S SNAPSHOT, refreshed once and BEFORE anything reads GitHub: one conditional REST probe pair per declared repository (a 304 costs no point), after which every
 * reader this tick starts is answered from the wrapper's store for a repository that did not change. `A11Y_TICK_SNAPSHOT` is set only when the refresh RAN, in this process's own
 * environment so the gate, wake and every child inherit it; a refresh that could not run unsets it, and every read then goes to GitHub as it did before this existed. Returns the one line the tick logs.
 * IN `webhook` MODE (agent-org#981) the event queue answers instead and a quiet tick makes no call; `source: "poll"` in `host.json` is the one-line revert, and a host that declares
 * none, or whose declaration cannot be read, polls.
 * @param [deps]
 * @param deps.declaration the function
 * @param deps.configDir the string
 * @param deps.refresh the refresh
 * @param deps.env the HandedEnv
 * @param deps.host the function
 * @param deps.nowMs the number
 * @returns
 */
export function refreshSnapshotOrSay({ declaration = homeProjectDeclaration, configDir = process.env.GH_CONFIG_DIR, refresh = refreshTickSnapshot, env = PROCESS_ENV, host = pollingHostOrUndefined, nowMs = Date.now() }: { declaration?: () => import("../project/project-config.ts").ProjectDeclaration; configDir?: string | undefined; refresh?: typeof refreshTickSnapshot; env?: HandedEnv; host?: () => HostConfig | undefined; nowMs?: number; } = {}): string {
  env.unset("A11Y_TICK_SNAPSHOT");
  env.unset(TICK_SCOPES_ENV);
  if (configDir === undefined || configDir === "") return "SNAPSHOT OFF: GH_CONFIG_DIR is unset, so there is no account store to hold one; every read goes to GitHub this tick.";
  return refreshedOrFailureSay({ declaration, configDir, refresh, env, host, nowMs });
}

function refreshedOrFailureSay(run: SnapshotRun): string {
  try {
    return refreshedSay(run);
  } catch (err) {
    return `SNAPSHOT NOT REFRESHED (${whatGhSaid(err)}): every read goes to GitHub this tick.`;
  }
}

function refreshedSay({ declaration, configDir, refresh, env, host, nowMs }: SnapshotRun): string {
  const project = declaration();
  const repos = [...new Set([...project.tracker.map((t) => t.repo), ...project.code.map((c) => c.repo)])];
  const declaredHost = host();
  const tick = declaredHost === undefined ? null : eventsForTick({ host: declaredHost, repos, nowMs });
  const lines = tick === null ? refresh({ repos, homeRepo: project.repo, configDir }) : refresh({ repos, homeRepo: project.repo, configDir, nowMs, events: tick.events });
  env.set("A11Y_TICK_SNAPSHOT", "1");
  return snapshotSay({ lines, tick, declaredHost, repos, env, nowMs });
}

/**
 * What the tick says once the snapshot refresh has run: the scopes handed to the gate, the event queue's ack and the tick's record time -- each only when the host
 * declared events -- after the changed-repositories line, joined with the tick's own say. `lines` and `repos` are the refresh's answer; `tick` and `declaredHost` are
 * what the host declared; `env` takes the scopes file and `nowMs` stamps the record.
 */
function snapshotSay({ lines, tick, declaredHost, repos, env, nowMs }: { lines: string[]; tick: { events: TickEvents; say: string; ack: () => string | null; scopes: Scope[] | null; } | null; declaredHost: HostConfig | undefined; repos: string[]; env: HandedEnv; nowMs: number; }): string {
  const parts: (string | null)[] = declaredHost === undefined || tick === null ? [] : [handOverScopes({ host: declaredHost, scopes: tick.scopes, env }), tick.ack(), recordTickTime({ host: declaredHost, nowMs })];
  const changed = lines.filter((line) => line.includes(": CHANGED"));
  const base = `SNAPSHOT ${repos.length} repositories, ${changed.length} changed${changed.length > 0 ? ` (${changed.map((line) => line.split(":")[0]).join(", ")})` : ""}`;
  return tick === null ? base : [base, tick.say, ...parts].filter((part) => part !== null).join("; ");
}

/** The host's declaration, or undefined when it cannot be read: the tick then polls, as it did before a host could declare events. */
function pollingHostOrUndefined(): HostConfig | undefined {
  try {
    return homeHostConfig();
  } catch {
    return undefined;
  }
}

/**
 * Writes the scopes and names the file in `env` for the gate. `null` scopes (not known) hand nothing over, so the gate reads whole. A failed write also leaves
 * the variable unset and says so, because the file it would leave is the previous tick's scopes. Returns a say fragment only on failure.
 * @param options the host, the scopes and the env they are handed through
 * @param options.host the host whose scopes file is written
 * @param options.scopes the scopes the gate reads, or null when not known
 * @param options.env where the path of the scopes file is set
 */
function handOverScopes({ host, scopes, env }: { host: HostConfig; scopes: Scope[] | null; env: HandedEnv; }): string | null {
  if (scopes === null) return null;
  const path = stateEntryPath(TICK_SCOPES_ENTRY, { host, home: host.home });
  const failure = writeScopesOrSay({ path, scopes });
  if (failure !== null) return failure;
  env.set(TICK_SCOPES_ENV, path);
  return null;
}

function writeScopesOrSay({ path, scopes }: { path: string; scopes: Scope[]; }): string | null {
  try {
    writeTickScopes({ path, scopes });
    return null;
  } catch (err) {
    return `SCOPES NOT HANDED (${whatGhSaid(err)}): the gate reads whole`;
  }
}

/**
 * Keeps this tick's time for the next tick's due window. Called after the ack, and whether or not the ack moved the cursor: the repositories due in this tick are
 * already in its `changed` set. Returns a say fragment only on failure, which costs the next tick a re-look at this window (harmless).
 * @param options the host whose state is written and the time of this tick
 * @param options.host the host whose state is written
 * @param options.nowMs the time of this tick, in ms
 */
function recordTickTime({ host, nowMs }: { host: HostConfig; nowMs: number; }): string | null {
  const path = stateEntryPath(DUE_TICK_ENTRY, { host, home: host.home });
  try {
    writeAtomically(path, `${nowMs}\n`);
    return null;
  } catch (err) {
    return `DUE TICK NOT RECORDED (${whatGhSaid(err)}): the next tick looks at this window again`;
  }
}

function writeAtomically(path: string, text: string): void {
  const partial = `${path}.${process.pid}.tmp`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(partial, text);
  renameSync(partial, path);
}
