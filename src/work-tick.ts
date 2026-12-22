#!/usr/bin/env node
// @ts-check
// command: work-tick -- one tick of the org: ask work-gate, hand the orders to wake. Runs on a timer.
//
// THIS EXISTS BECAUSE A SHELL PIPE GETS THE ONE CASE WRONG THAT MATTERS.
// `work-gate.ts | wake.ts` looks like the whole job and is a silent-failure machine: the gate writes
// NOTHING to stdout when it cannot read GitHub and exits `CANNOT_ASK` (2), so `wake` reads an empty stdin,
// finds no orders, and exits QUIET. A refused read would report as a quiet org -- the exact reading both
// of those files spend a paragraph refusing to allow. `sh` keeps only the LAST exit status, so the gate's
// 2 is gone before anything could act on it, and `pipefail` is not portable to the `sh` pnpm runs scripts
// with.
//
// So the tick is a program: it reads the gate's exit code, and a gate that could not ask stops the tick
// rather than feeding its silence forward as an answer.
//
// THE TICK IS CHEAP ON PURPOSE. Two `gh` calls, no model. That is the whole point of #912 -- the clock was
// never the defect, the defect was that the clock woke a MODEL. Run this as often as the rate limit allows;
// it costs nothing when the org is quiet, which is most of the time.
//
// ... AND "CHEAP" IS A CLAIM THE TICK NOW CARRIES THE EVIDENCE FOR (a11ign/a11ign#3566). Two to ten minutes of wall clock was measured on 2026-10-04
// and nobody could say whether it was the host or the children, so every tick appends one `tick-cost` line: wall and CPU per phase, children's CPU
// included, and the commands started, by name.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { tellBlocked, BLOCKED_TOLD_FILE } from "./worker-state.ts";
import { EVENT_QUEUE_ENTRY, homeHostConfig, stateEntryPath, type HostConfig } from "./host-config.ts";
import { ackThrough, changedRepos, readNewEvents, scopesOf, type Scope } from "./event-queue.ts";
import { dueRepos, readDueIndex } from "./due-index.ts";
import { writeTickScopes } from "./tick-scopes.ts";
import { defaultRun, promptOrQueue, STANCE, EXIT as PROMPT_EXIT } from "./prompt-session.ts";
import { PANE_DIALOG_RAISED_FILE, raisePaneDialogs, readRaised, writeRaised } from "./pane-dialog.ts";
import { homeProjectDeclaration } from "./project-config.ts";
import { completionPath } from "./lib/tick-completion.ts";
import { toolVersionLine } from "./lib/tool-version.ts";
import { refreshTickSnapshot, type TickEvents } from "./tick-snapshot.ts";
import { TICK_COST_FILE, phaseMarker, tickMarkerPath } from "./work-tick-health.ts";
import {
  CENSUS_ENV, GATE_SPANS_ENV, childrenCpuMs, installSpawnCensus, readCensus,
} from "./lib/spawn-census.ts";

// Where the reader now lives (the census times each spawn's CPU with it); the tick's tests and callers still import it from here.
export { childrenCpuMs };
// THE ONE THING THIS FILE ASKS THAT IS NOT ABOUT DELIVERY. A session herdr reports as `blocked` is
// stopped on a question nobody will answer, and `wake.ts`'s `WAKEABLE` is `idle`/`done` -- so it is
// never offered another cause and never mentioned anywhere. It has to be reported from HERE rather than
// from `wake`, because `afterGate` returns `deliver: false` on a QUIET gate and `wake` is then never
// run at all -- which is exactly the state it was found in: a quiet queue and a session stuck behind a
// menu since nobody knows when.
import { herdrAgentName, readAgents } from "./herdr-agents.ts";
import { handoffQueuePath, ledgerPathFrom, tearDownReviewers } from "./wake/seat-reset.ts";
import { tearDownSpares, recoverNow } from "./wake/ci-class-and-spares.ts";
import { startAbsentSeats, checkChairmanPath } from "./wake/release-line-and-seats.ts";
import { paneReader } from "./wake/exit-and-limits.ts";
import { EXIT, MS_PER_SECOND, beginTickHealth, createMeter, finish, heartbeatAgeSeconds, queuedOrderCount, whatGhSaid, wholeOrderLines } from "./work-tick-m1.ts";
import type { Run } from "./work-tick-m1.ts";
export { EXIT, HEARTBEAT_ACTIONS_NAME, HEARTBEAT_COMMENT_ID, HEARTBEAT_COMMENT_MARKER, TICK_COST_BYTES, TICK_RECORD_ROW_LABELS, appendTickCost, createMeter, createTickRecordRow, gateSpansOf, heartbeatCommentBody, parsePrestartSteps, readUnitFacts, wholeOrderLines, writeHeartbeat } from "./work-tick-m1.ts";
export type { PrestartStep, Run } from "./work-tick-m1.ts";

/**
 * THE PRELOAD EVERY CHILD THE TICK STARTS RUNS UNDER, whatever started the tick. `work-gate` exits `1` for "found work" (`GATE.WORK`), so a
 * gate that threw would be read as a busy org whose orders were handed to `wake` with nothing on stdin, and `wake` exits `1` for ATTENTION.
 * The unit's own `--import` covers the tick itself and cannot reach a child, so the tick passes it down.
 */
const CRASH_PRELOAD = ["--import", new URL("./lib/crash-exit.ts", import.meta.url).href];

/** work-gate's own contract, named here so the mapping below reads as a mapping and not as magic numbers. */
export const GATE = { QUIET: 0, WORK: 1, CANNOT_ASK: 2, PARTIAL: 3, PACED: 4 };

/**
 * THE GATE'S WALL BUDGET, in ms (a11ign/agent-org#1080). The gate was spawned with no deadline, so one slow read spent the unit's whole `TimeoutStartSec`
 * and the tick yielded nothing: no `GATE` line, no orders, and no way to say which read it was in. Measured wall was 77-193 s over the ticks that read it;
 * five minutes is well above that and well under the unit's 600 s.
 */
export const GATE_BUDGET_MS = 300_000;
/**
 * What the unit's `TimeoutStartSec` still leaves beside the gate's budget: the steps before the gate (seats, the chairman's path, the snapshot) and the
 * wake after it, which has no bound of its own. The test that pins it reads `TimeoutStartSec` from `host/work-tick.service.in`.
 */
export const WAKE_ROOM_MS = 240_000;

// ---- THE COST OF A TICK (a11ign/a11ign#3566)

/** One JSON object per tick, beside the wake ledger. NOT IN the ledger: that file is tab-separated deliveries, and a line of another shape is read as one. */
export { TICK_COST_FILE }; // named in `work-tick-health.ts` (a leaf), which the gate and the weekly report read the cost file through

// ---- A TICK THAT REPORTS ITSELF (a11ign/a11ign#3567)

/** The gate's line about GitHub's status page (`holdForIncidentNow`): all three states say the call's wall, `N ms`, and a read that never got one says `wall not read`. */
const GITHUB_STATUS_WALL = /^(?:github-status: operational \(call |github-status: UNKNOWN \(.*; |GITHUB INCIDENT: .* \(call )(\d+) ms\)/m;

/** The sender a pane-dialog order is attributed to: the tick is not a session, and an order with no sender is also recorded as an unidentified caller's. */
const PANE_DIALOG_SENDER = "work-tick";

/** The receiver writes its heartbeat every 30 s (`event-receiver.ts`); one older than this is a dead receiver, not a quiet queue (agent-org#981). */
export const HEARTBEAT_MAX_AGE_SECONDS = 120;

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
/** The due-index the gate writes (`due-index.ts`), and beside it the time the last webhook tick looked at it, in ms. */
export const DUE_INDEX_ENTRY = "due-index.json";
export const DUE_TICK_ENTRY = "due-index.last-tick";

function main() {
  refuseUnknownFlags(["--ledger", "--roster"], {
    entry: import.meta.url, command: "node packages/agent-org/src/work-tick.ts",
  });
  const passthrough = process.argv.slice(2);
  const ledgerPath = ledgerPathFrom(passthrough);
  const here = (name: string) => fileURLToPath(new URL(name, import.meta.url));
  const run = startRun(ledgerPath, [...CRASH_PRELOAD, here("./wake.ts"), ...passthrough]);
  beginTickHealth(run);
  const { meter } = run;
  // FIRST, BEFORE ANYTHING CAN DECIDE (#3443): the host runs one atomaut version and a journal read must say which made each decision. Read from the
  // checkout at this tick, never remembered; a checkout at no release says so rather than naming one.
  console.log(meter.phase("version", toolVersionLine));

  // THEN THE SEATS THE ROSTER MARKS PERSISTENT (#3539): the first tick after a release moves the tag reads THAT tag's roster and starts what it
  // names and is absent. Before the gate and before the quiet exit, because a seat nobody started is most invisible on the tick that has nothing else to say.
  for (const line of meter.phase("seats", () => startAbsentSeats())) process.stderr.write(`${line}\n`);

  // THEN THE CHAIRMAN'S PATH (#3540): the first tick after a release that touched the messaging code, the queue or the roster's readers sends one synthetic inbound through it. After the seats
  // step, so a liaison this tick just started is the seat the check meets; a no-op on every other tick. Its red reaches `ceo`'s queue (written here, so the gate below delivers it) and never the chairman.
  for (const line of meter.phase("chairmanPath", () => checkChairmanPath())) process.stderr.write(`${line}\n`);

  // THEN THE SNAPSHOT (#4148): after the seats and the chairman's path (they read nothing it would change), before the first read the gate or any child of it makes.
  process.stderr.write(`${meter.phase("snapshot", refreshSnapshotOrSay)}\n`);

  const gatePhase = (): { overBudget: boolean; handed: string[] | undefined; gateStatus: number | null; gateStdout: string; } => {
    rmSync(run.gateSpansPath, { force: true }); // a file a killed tick of the same pid left would be read as this gate's spans
    const gate = meter.phase("gate", () => spawnSync(process.execPath, [...CRASH_PRELOAD, here("./work-gate.ts")], { encoding: "utf8", timeout: GATE_BUDGET_MS, killSignal: "SIGTERM", env: { ...process.env, [GATE_SPANS_ENV]: run.gateSpansPath } }));
    // A GATE KILLED AT ITS BUDGET IS ETIMEDOUT, NOT A GATE THAT COULD NOT RUN (#1080): the two read differently in the journal and in the next step.
    const overBudget = (gate.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT"; run.gateKilled = overBudget;
    if (gate.error && !overBudget) { process.stderr.write(`CANNOT ASK: could not run work-gate (${gate.error.message}).\n`); finish(EXIT.CANNOT_ASK, run); }
    if (gate.stderr) process.stderr.write(gate.stderr);
    const statusWallMs = githubStatusWallMs(gate.stderr);
    if (statusWallMs !== undefined) meter.note("github-status", statusWallMs);
    // WHAT A KILLED GATE PRINTED IS HANDED ON ONLY AS WHOLE ORDER LINES: the one the kill cut is not an order, and `wake` must not read half of one.
    const handed = overBudget ? wholeOrderLines(gate.stdout ?? "") : undefined;
    if (overBudget) process.stderr.write(`${gateBudgetLine(run.censusPath, handed?.length ?? 0)}\n`);
    return { overBudget, handed, gateStatus: gate.status, gateStdout: gate.stdout };
  };
  const { overBudget, handed, gateStatus, gateStdout } = gatePhase();

  // BEFORE THE QUIET EXIT, DELIBERATELY. A blocked session is most invisible precisely when the queue is
  // quiet -- there is no other output that tick, and nothing else looks at the roster.
  const roster = meter.phase("roster", readAgents);
  if (roster !== null) tidyRoster(roster, ledgerPath, meter);

  const queued = meter.phase("queue", () => queuedOrderCount(handoffQueuePath(ledgerPath)));
  // The budget line above already says what happened, so a budget stop does not repeat the gate's own reason (its PARTIAL reason names an unread lane).
  const next = handed !== undefined && handed.length === 0 ? { deliver: false, exit: EXIT.CANNOT_ASK }
    : afterGate(overBudget ? GATE.PARTIAL : gateStatus ?? EXIT.CANNOT_ASK, { queued });
  if (next.why && !overBudget) process.stderr.write(`${next.why}\n`);
  if (!next.deliver) finish(next.exit ?? EXIT.CANNOT_ASK, run);

  const runWake = (): never => {
    const wake = meter.phase("wake", () => spawnSync(run.wakeCommand.node, run.wakeCommand.args, { encoding: "utf8", input: handed === undefined ? gateStdout : handed.map((line) => `${line}\n`).join("") }));
    if (wake.error) { process.stderr.write(`CANNOT ASK: could not run wake (${wake.error.message}). The gate found work and it was NOT delivered.\n`); finish(EXIT.CANNOT_ASK, run); }
    if (wake.stdout) process.stdout.write(wake.stdout);
    if (wake.stderr) process.stderr.write(wake.stderr);
    run.wakes = (wake.stdout ?? "").split("\n").filter((line) => line.startsWith("WOKE ")).length;
    if (wake.status === EXIT.CRASH) process.stderr.write("wake CRASHED (its stack is above): the orders the gate found were NOT delivered.\n");
    finish(wake.status ?? EXIT.CANNOT_ASK, run);
  };
  runWake();
}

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
export function refreshSnapshotOrSay({ declaration = homeProjectDeclaration, configDir = process.env.GH_CONFIG_DIR, refresh = refreshTickSnapshot, env = PROCESS_ENV, host = pollingHostOrUndefined, nowMs = Date.now() }: { declaration?: () => import("./project-config.ts").ProjectDeclaration; configDir?: string | undefined; refresh?: typeof refreshTickSnapshot; env?: HandedEnv; host?: () => HostConfig | undefined; nowMs?: number; } = {}): string {
  env.unset("A11Y_TICK_SNAPSHOT");
  env.unset(TICK_SCOPES_ENV);
  if (configDir === undefined || configDir === "") return "SNAPSHOT OFF: GH_CONFIG_DIR is unset, so there is no account store to hold one; every read goes to GitHub this tick.";
  try {
    const project = declaration();
    const repos = [...new Set([...project.tracker.map((t) => t.repo), ...project.code.map((c) => c.repo)])];
    const declaredHost = host();
    const tick = declaredHost === undefined ? null : eventsForTick({ host: declaredHost, repos, nowMs });
    const lines = tick === null ? refresh({ repos, homeRepo: project.repo, configDir }) : refresh({ repos, homeRepo: project.repo, configDir, nowMs, events: tick.events });
    env.set("A11Y_TICK_SNAPSHOT", "1");
    return snapshotSay({ lines, tick, declaredHost, repos, env, nowMs });
  } catch (err) {
    return `SNAPSHOT NOT REFRESHED (${whatGhSaid(err)}): every read goes to GitHub this tick.`;
  }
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
 */
function handOverScopes({ host, scopes, env }: { host: HostConfig; scopes: Scope[] | null; env: HandedEnv; }): string | null {
  if (scopes === null) return null;
  const path = stateEntryPath(TICK_SCOPES_ENTRY, { host, home: host.home });
  try {
    writeTickScopes({ path, scopes });
  } catch (err) {
    return `SCOPES NOT HANDED (${whatGhSaid(err)}): the gate reads whole`;
  }
  env.set(TICK_SCOPES_ENV, path);
  return null;
}

/**
 * Keeps this tick's time for the next tick's due window. Called after the ack, and whether or not the ack moved the cursor: the repositories due in this tick are
 * already in its `changed` set. Returns a say fragment only on failure, which costs the next tick a re-look at this window (harmless).
 */
function recordTickTime({ host, nowMs }: { host: HostConfig; nowMs: number; }): string | null {
  const path = stateEntryPath(DUE_TICK_ENTRY, { host, home: host.home });
  const partial = `${path}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(partial, `${nowMs}\n`);
    renameSync(partial, path);
    return null;
  } catch (err) {
    return `DUE TICK NOT RECORDED (${whatGhSaid(err)}): the next tick looks at this window again`;
  }
}

/**
 * (agent-org#981) WHAT THE EVENT QUEUE SAYS THIS TICK, for a host whose `events.source` is `webhook`; null for `poll` or no block, which passes no `events` and is today's behaviour.
 * Events are read and handed over even when the receiver looks dead (the probes then cover them; the cursor still moves). An event that names no repository, or a queue line that did not
 * parse, cannot say WHICH repository moved, so it names all of them: fail towards reading. `ack` is for the caller to run only AFTER the generations are written (agent-org#979).
 * `scopes` is what the gate is told about (see `handOverScopes`); the repositories whose dated wait came due are added to `changed`.
 * @returns
 */
export function eventsForTick({ host, repos, nowMs }: { host: HostConfig; repos: string[]; nowMs: number; }): { events: TickEvents; say: string; ack: () => string | null; scopes: Scope[] | null; } | null {
  const declared = host.events;
  if (declared === undefined || declared.source !== "webhook") return null;
  const queuePath = stateEntryPath(EVENT_QUEUE_ENTRY, { host, home: host.home });
  const cursorPath = `${queuePath}.cursor`;
  const age = heartbeatAgeSeconds(`${queuePath}.alive`, nowMs);
  const healthy = age !== null && age < HEARTBEAT_MAX_AGE_SECONDS;
  const reconcileEverySeconds = declared.reconcileMinutes * 60;
  const unhealthy = (why: string) => `EVENTS UNHEALTHY (${why}), probes run`;
  const heartbeat = age === null ? "heartbeat absent" : `heartbeat ${age}s`;
  let read;
  try {
    read = readNewEvents({ queuePath, cursorPath });
  } catch (err) {
    return { events: { changed: new Set(), healthy: false, reconcileEverySeconds }, say: unhealthy(`queue unreadable: ${whatGhSaid(err)}`), ack: () => null, scopes: null };
  }
  const everything = read.unreadable > 0 || read.events.some((event) => typeof event.repo !== "string" || event.repo === "");
  const due = dueRepositories({ host, repos, nowMs });
  const changed = new Set([...(everything ? repos : changedRepos(read.events)), ...due]);
  const stamps = read.events.map((event) => Date.parse(event.receivedAt)).filter((at) => !Number.isNaN(at));
  const waited = stamps.length === 0 ? "" : `, oldest event waited ${Math.max(0, Math.floor((nowMs - Math.min(...stamps)) / 1000))}s`;
  const count = read.events.length;
  const dueNote = due.length === 0 ? "" : `; due ${due.join(", ")}`;
  const eventsSay = count === 0 ? "EVENTS no events" : `EVENTS ${count} event${count === 1 ? "" : "s"}${waited}`;
  const say = (healthy ? eventsSay : unhealthy(heartbeat)) + dueNote;
  const consumed = count + read.unreadable > 0;
  const ack = () => {
    if (!consumed) return null;
    try {
      ackThrough({ cursorPath, through: read.through });
      return null;
    } catch (err) {
      return `EVENTS cursor not moved (${whatGhSaid(err)}): the events are read again next tick`; // generations are already written, so the snapshot stands; a re-bump is harmless
    }
  };
  // The scopes name the pull requests the events named, and they are trusted only from a live receiver that lost nothing: a dead one delivers no events, so
  // `[]` would tell the gate that nothing changed. `null` is "not known", and the gate reads whole.
  const scopes = healthy && !everything ? scopesOf(read.events) : null;
  return { events: { changed, healthy, reconcileEverySeconds }, say, ack, scopes };
}

/** The declared repositories with a dated wait that came due since the previous tick. A corrupt index says nothing about what passed, so every declared repository is due. */
function dueRepositories({ host, repos, nowMs }: { host: HostConfig; repos: string[]; nowMs: number; }): string[] {
  const read = readDueIndex(stateEntryPath(DUE_INDEX_ENTRY, { host, home: host.home }));
  if (read.status === "corrupt") return repos;
  return dueRepos({ index: read.index, afterMs: previousTickMs(host), nowMs }).filter((repo) => repos.includes(repo));
}

/** The time the previous webhook tick looked at the due-index, or null for the first tick and for a file that is not a whole number of ms. Null counts every passed instant once: fail towards reading. */
function previousTickMs(host: HostConfig): number | null {
  try {
    const at = Number(readFileSync(stateEntryPath(DUE_TICK_ENTRY, { host, home: host.home }), "utf8").trim());
    return Number.isSafeInteger(at) ? at : null;
  } catch {
    return null;
  }
}

/**
 * The three tear-downs and the blocked-session report, each one a phase. BEFORE the quiet exit, deliberately, all four: each is an event that
 * produces no order, so a quiet gate is the tick on which it most needs doing.
 * @param roster @param {string} ledgerPath @param {Run["meter"]} meter
 */
export function tidyRoster(roster: NonNullable<ReturnType<typeof readAgents>>, ledgerPath: string, meter: Run["meter"]) {
  // #460: A BLOCKED WORKER IS TOLD ONCE PER STALL to declare `blocked <row> <reason>` or decide and record why, and then it is no longer a line said every
  // tick (seven lines in fourteen minutes for `worker-4202`, 2026-10-09). What could not be told keeps the report it always had.
  const told = tellBlocked({ roster, path: stateEntryPath(BLOCKED_TOLD_FILE),
    send: (label, text) => { defaultRun(["--session", "org", "agent", "prompt", herdrAgentName(label), text]); },
    report: (line) => process.stderr.write(`${line}\n`) });
  if (told.sent.length > 0) process.stderr.write(`BLOCKED ${told.sent.join(", ")} -- told to declare \`worker:state blocked <row> <reason>\` or decide and record why (once per stall).\n`);
  const blocked = told.untold;
  if (blocked.length > 0) {
    process.stderr.write(`BLOCKED ${blocked.join(", ")} -- stopped on a question nobody is going to `
      + "answer. A blocked session is NOT wakeable, so it takes no further cause until a human clears "
      + "it: read its pane (`herdr --session org agent read <name>`) and answer, or restart it.\n");
  }
  // A spawned engineer's row closing is an event that produces no order (#2323).
  meter.phase("tearDownSpares", () => tearDownSpares(roster, ledgerPath));
  // AND ITS SIBLING FOR REVIEWER INSTANCES (#2401): ended when their pull request merges or closes.
  meter.phase("tearDownReviewers", () => tearDownReviewers(roster, ledgerPath));
  // AND THE RECOVERY OF WORK A RESTART OR A KILL DROPPED (#2470): a pane whose last line reads `Interrupted`, and a delivery the ledger
  // recorded that never arrived. It QUEUES (a resume is an authored handoff), and the queue is what makes a quiet gate deliver.
  meter.phase("recover", () => recoverNow(roster, ledgerPath));
  // AND A PANE THAT SHOWS A MENU OR DIALOG (#463): after the tear-downs, so a session this tick ended is not read, and a phase of its own because it is one herdr read per session.
  meter.phase("paneDialogs", () => raiseDialogsNow(roster, ledgerPath));
}

/**
 * #463: EVERY LIVE SESSION'S PANE IS READ FOR A MENU OR DIALOG, and the first tick that sees one orders its owner (`dialogOwner`), once per dialog text. `DECISION` because an
 * incident is the order a deep queue must still accept (`deepQueueRefusal`) and a lead seat must not hold as an FYI. An order that was not accepted is not remembered, so the next
 * tick asks again; the memory is written after, and a memory that cannot be written is said and the tick goes on (a repeat order is a nuisance, a stopped tick is not).
 * @param roster @param {string} ledgerPath
 */
function raiseDialogsNow(roster: NonNullable<ReturnType<typeof readAgents>>, ledgerPath: string) {
  const say = (line: string) => process.stderr.write(`${line}\n`);
  const path = stateEntryPath(PANE_DIALOG_RAISED_FILE);
  const memory = readRaised(path);
  const queue = handoffQueuePath(ledgerPath);
  const raising = raisePaneDialogs({ roster, memory, report: say, read: paneReader(defaultRun),
    order: (owner, text) => {
      const code = promptOrQueue({ run: defaultRun, label: owner, text, agents: roster, path: queue, stance: STANCE.DECISION, sender: PANE_DIALOG_SENDER });
      return code === PROMPT_EXIT.OK || code === PROMPT_EXIT.QUEUED;
    } });
  try {
    writeRaised(path, memory, raising.raised);
  } catch (err) {
    say(`PANE DIALOG memory could not be written at ${path} (${whatGhSaid(err)}); a dialog raised this tick is raised again next tick.`);
  }
  for (const { label, owner, dialog } of raising.sent) say(`PANE DIALOG ${label} -- raised to ${owner}: ${dialog.question} [${dialog.choices.join(" | ")}]`);
  if (raising.refused.length > 0) say(`PANE DIALOG ${raising.refused.join(", ")} -- the order was not accepted; tried again next tick.`);
}

/**
 * The wall of the gate's GitHub-status call, read from the stderr the tick relays (a11ign/a11ign#3730), so it is a phase of the line and nobody greps the
 * journal for it. `undefined` when the line is absent or has no number: the tick must not fail, nor claim a zero, for a line it could not read.
 * @param gateStderr @returns {number | undefined}
 */
export function githubStatusWallMs(gateStderr: string | null | undefined): number | undefined {
  const wall = GITHUB_STATUS_WALL.exec(gateStderr ?? "")?.[1];
  return wall === undefined ? undefined : Number(wall);
}

/**
 * The journal line for a gate that ran out of its budget (#1080): the read it was in and how many had finished, from this tick's census, and what the
 * tick did with what the gate printed. The census's gate reads are the ones with no `phase`: the tick's own spawns in a phase are the snapshot's, the
 * seats' and the gate's own spawn, which is written only when the kill returns. A synchronous read killed mid-call writes no census line at all, so
 * when none is on record the line says so rather than naming a read it cannot see.
 *
 * @param censusPath this tick's census file @param handed how many whole orders were kept for `wake`
 */
export function gateBudgetLine(censusPath: string, handed: number): string {
  let reads: string;
  try {
    if (existsSync(censusPath)) {
      const gateReads = readCensus(censusPath).filter((record) => (record as { phase?: string }).phase === undefined);
      const inFlight = gateReads.filter((record) => record.ms === null);
      const finished = gateReads.length - inFlight.length;
      const named = inFlight.length === 0 ? "no unfinished read on record (a synchronous read killed mid-call writes none)"
        : `in ${inFlight.map((record) => record.line).join("; ")}`;
      reads = `${named}, ${finished} reads finished`;
    }
    else reads = "no census file";
  } catch (error) {
    reads = `census unreadable (${(error as Error).message})`;
  }
  const outcome = handed > 0 ? `${handed} whole order(s) handed on to wake` : "no whole order printed, so CANNOT ASK and nothing was woken";
  return `GATE OUT OF BUDGET after ${GATE_BUDGET_MS / 1000} s: ${reads}. ${outcome}.`;
}

/**
 * THE CENSUS STARTS HERE, before the first spawn, and reaches every process the tick starts two ways: this process is patched in place (it runs the
 * tear-downs itself), and `NODE_OPTIONS` preloads the patch into every `node` below it, the gate and the `node` the gate starts included. One file
 * per tick process, so a tick run by hand beside the timer's cannot read the other's commands.
 * @param ledgerPath @param {string[]} wakeArgs the arguments that run `wake` as a child, after `node` @returns {Run}
 */
function startRun(ledgerPath: string, wakeArgs: string[]): Run {
  const censusPath = join(dirname(ledgerPath), `tick-census.${process.pid}.jsonl`);
  const preload = `--import=${new URL("./lib/spawn-census.ts", import.meta.url).href}`;
  process.env[CENSUS_ENV] = censusPath;
  process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, preload].filter(Boolean).join(" ");
  installSpawnCensus(censusPath);
  const gateSpansPath = join(dirname(ledgerPath), `tick-gate-spans.${process.pid}.jsonl`); // handed to the gate alone (`GATE_SPANS_ENV`), never put in this process's environment
  const markerPath = tickMarkerPath(ledgerPath);
  // The start the marker keeps for the whole run (agent-org#1542): every phase boundary rewrites the marker with this same start and the phase begun.
  const start = { at: Math.round(Date.now() - process.uptime() * MS_PER_SECOND), pid: process.pid };
  return { recordPath: completionPath(ledgerPath), costPath: tickCostPath(ledgerPath), censusPath, gateSpansPath, markerPath, start,
    wakeCommand: { node: process.execPath, args: wakeArgs }, meter: createMeter({ begun: phaseMarker(markerPath, start) }), wakes: 0, gateKilled: false };
}

/** @param ledgerPath @returns {string} */
export function tickCostPath(ledgerPath: string): string {
  return join(dirname(ledgerPath), TICK_COST_FILE);
}

/**
 * What the tick should do next, given how the gate exited.
 *
 * `PARTIAL` (3) PROCEEDS, and that is the interesting one. `PACED` (4) is its twin for a gate whose only unread lanes were skipped by design, and proceeds too. The gate reports PARTIAL when one lane answered
 * and the other did not: the orders it printed are real and worth delivering, and the unread lane is
 * reported rather than waited for. Holding real work back because a different queue was unreachable would
 * be the quiet-org reading in the other direction.
 *
 * A QUIET GATE IS NOT AN IDLE TICK WHEN SOMEBODY HAS QUEUED AN ORDER (#1966). `prompt-session.ts` leaves
 * an order it could not deliver in a queue `wake.ts` delivers from -- and the case that queue exists for
 * is a reviewer who is busy REVIEWING, which is very often a tick with nothing else outstanding. Exiting
 * here on the gate's code alone would have held that order back exactly when it was the only work there
 * was, and the author would have been told it was queued by something that then never ran.
 *
 * @param code the number
 * @param [waiting] how many authored orders are waiting in the handoff queue
 * @param waiting.queued the number
 * @returns
 */
export function afterGate(code: number, { queued = 0 }: { queued?: number; } = {}): { deliver: boolean; exit?: number; why?: string; } {
  // BEFORE THE `WORK` BRANCH, which a crash used to land in: node's own exit for a throw is 1, and the preload moves it to 70.
  if (code === EXIT.CRASH) {
    return { deliver: false, exit: EXIT.CRASH,
      why: `work-gate CRASHED (exit ${code}; its stack is above) -- nothing was examined, so NOTHING was woken. This is not a quiet org and not a busy one.` };
  }
  if (code === GATE.QUIET) {
    if (queued === 0) return { deliver: false, exit: EXIT.QUIET };
    return { deliver: true,
      why: `the gate is quiet, but ${queued} authored order(s) are queued for delivery` };
  }
  if (code === GATE.WORK) return { deliver: true };
  if (code === GATE.PARTIAL) return { deliver: true, why: "one lane could not be read; see the gate's stderr" };
  // agent-org#1414: every unread lane was skipped BY DESIGN (pacing, or no event named it) and none was refused: a position reading, not a fault.
  if (code === GATE.PACED) return { deliver: true, why: "lane(s) skipped by pacing, none refused; see the gate's stderr" };
  return { deliver: false, exit: EXIT.CANNOT_ASK,
    why: `work-gate exited ${code} -- nothing was examined, so NOTHING was woken. This is not a quiet org.` };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
