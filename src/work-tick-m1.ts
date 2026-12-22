/**
 * Split out of `src/work-tick.ts` so every part stays within 500 lines (max-lines burndown, module 38 declarations).,Moved: EXIT, HEARTBEAT_ACTIONS_NAME, HEARTBEAT_COMMENT_ID, HEARTBEAT_COMMENT_MARKER, HEARTBEAT_TIMEOUT_MS, KB, MICROSECONDS_PER_MS, MS_PER_SECOND, PrestartStep, Run, TICK_COST_BYTES, TICK_RECORD_ROW_LABELS, appendTickCost, basenameOf, beginTickHealth, createMeter, createTickRecordRow, finish, gateSpansOf, ghRun, heartbeatAgeSeconds, heartbeatCommentBody, parsePrestartSteps, parseSystemdTime, queuedOrderCount, readCostText, readCpu, readUnitFacts, recordCost, reportIfSlow, round, tickCostLine, tickRecordIo, whatGhSaid, wholeOrderLines, writeHeartbeat, writeHeartbeatComment, writeHeartbeatVariable. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import {
  appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { loadavg } from "node:os";
import { dirname, join } from "node:path";
import {
  HOME_SETTINGS, PROJECT_DECLARATION_PATH, homeProjectDeclaration,
} from "./project-config.ts";
import { BACKLOG_LABEL, LANE_PREFIX, OUT_OF_RELEASE_LABEL } from "./project-vocabulary.ts";
import { writeCompletion } from "./lib/tick-completion.ts";
import {
  TICK_RECORD_MARKER, TICK_RECORD_ROW_TITLE, clearOwnMarker, deliverTickOrders, killedTickOrders,
  readKilledTick, readTickRecordState, recordSlowTick, slowThresholdSeconds, standingRowFor,
  tickRecordPath, tickRecordRowBody, writeStartMarker, type RecordIo,
} from "./work-tick-health.ts";
import {
  createRow, editComment, keyedCommentsOf, postRowComment,
} from "./ticket-port/approved-unqueued-reads.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { rows } from "./plugins/rows.ts";
import {
  childrenCpuMs, largestSpans, readCensus, readGateSpans, setCensusPhase, summariseCensus,
} from "./lib/spawn-census.ts";
import { readHandoffs } from "./wake/seat-reset.ts";

/**
 * `0` the tick completed (quiet or delivered); `1` orders had nowhere to go; `2` a read was refused; `70` it CRASHED (#3038).
 *
 * `CRASH` is `src/lib/crash-exit.ts`'s code, and is the one the unit does NOT declare a success. It is a code of its own because `node`
 * exits `1` on any uncaught exception and `1` is ATTENTION here, so a crash used to read as "orders had nowhere to go".
 */
export const EXIT = { QUIET: 0, ATTENTION: 1, CANNOT_ASK: 2, CRASH: 70 };

/**
 * The file is cut to its newest half past this size, so the half must hold a day of ticks for the tick-wall readback (a11ign/agent-org#1210) to read
 * 24 hours. That reading had 410 ticks in 15.7 h, about 26 an hour and about 2.5 KiB each: a day is about 1.6 MiB, which the half of the old 2 MiB cap
 * (1 MiB) could not hold. At 4 MiB the half is 2 MiB, about 800 ticks and 30 hours at that rate.
 */
export const TICK_COST_BYTES = 4 * 1024 * 1024;

export const MS_PER_SECOND = 1000;

const KB = 1024;

const MICROSECONDS_PER_MS = 1000;

/** One `ExecStartPre` command of the unit and how long it ran: `wallMs` is `null` when its start or exit time cannot be read, which is not zero. */
export type PrestartStep = { command: string; wallMs: number | null };

/**
 * What one tick carries from its start to `finish`: where it records, the meter, how many wakes `wake` reported, and how to run `wake` for the two reports a tick makes about itself (`work-tick-health.ts`).
 */
export type Run = { recordPath: string, costPath: string, censusPath: string, gateSpansPath: string, markerPath: string, start: { at: number, pid: number }, wakeCommand: { node: string, args: string[] }, meter: ReturnType<typeof createMeter>, wakes: number, gateKilled: boolean };

/**
 * THE TICK RECORD ROW IS CREATED ON THE BOARDING PATH (agent-org#1229, a11ign#5275). A bare `gh issue create` with `lane:ceo` alone never reached Project 1, and the
 * gate's `row-off-board` order then asked for a Status the sanctioned `row-file --board` refuses to give a standing record (no Region, Acceptance or Open-check). The
 * labels are what `row-file` writes for a Backlog row: the gate's `settleOffBoardRows` boards a row whose one state label names a Status, so this row is boarded at
 * Backlog by the next tick past the grace and no order is sent; `out-of-release` is its release declaration, and `lane:ceo` keeps it from being claimed as work.
 */
export const TICK_RECORD_ROW_LABELS: readonly string[] = [`${LANE_PREFIX}ceo`, BACKLOG_LABEL, OUT_OF_RELEASE_LABEL];

/** The one GitHub object the last completion lives in (a11ign/a11ign#3880): a variable of EACH declared tracker's repository (#4080; the standing comment is the first's alone), because it is ONE value overwritten in place, where a comment stream grows. */
export const HEARTBEAT_ACTIONS_NAME = "GATE_LAST_TICK";

/**
 * ITS SIBLING FOR A READER WITH NO TOKEN (a11ign/a11ign#3896): the control plane's token has no scopes, and GitHub answers it `403` for an Actions variable
 * while it reads every public object of the repository. So the tick also EDITS one standing comment of the tracker repository, whose `updated_at` is the last
 * completion on GitHub's own clock. It is comment `HEARTBEAT_COMMENT_ID` on a11ign/a11ign#3880, a CLOSED issue, so the gate never offers it as a row (an open
 * unlabelled issue is a stall, #3212). Created by hand once, as the variable was, by `a11ign-ai-workers`: only a comment's author (or an admin) may edit it, and that
 * is the identity the work-tick unit's `GH_CONFIG_DIR` runs as. The tick only edits: a deleted comment fails loudly and is never recreated in a loop.
 */
export const HEARTBEAT_COMMENT_ID = 6026375754;

/** The first line of the comment body, so a reader (or a person) can tell the object from a stray comment. */
export const HEARTBEAT_COMMENT_MARKER = "<!-- gate-heartbeat -->";

const HEARTBEAT_TIMEOUT_MS = 30_000;

/** Seconds since the receiver's heartbeat file (`<queue>.alive`, an ISO time) was written, or null for none: absent, unparseable, or from the future, each of which cannot vouch for the receiver. */
export function heartbeatAgeSeconds(path: string, nowMs: number): number | null {
  try {
    const at = Date.parse(readFileSync(path, "utf8").trim());
    return Number.isNaN(at) || at > nowMs ? null : Math.floor((nowMs - at) / 1000);
  } catch {
    return null;
  }
}

/**
 * THE ONE WAY OUT OF `main()`, so that REACHING IT is what the completion record means (#3040). A tick that decided an exit -- quiet, orders with nowhere
 * to go, a refused read -- COMPLETED, and the organisation waiting is not the gate crashing, so every one of those is recorded. A tick that threw
 * never gets here (the preload exits it with `CRASH`), and a tick ending with `CRASH` because a child crashed is not recorded either.
 *
 * A record that cannot be written is said on stderr and does not change the exit: the watcher then reads a stale record and says so, which is the
 * outcome that counts, and a tick that did its work must not be turned into a failure by the file that reports on it. The cost line follows the
 * same two rules, and is written SECOND: the record is what an incident reads, the cost is what a person does.
 *
 * @param code @param {Run} run @returns {never}
 */
export function finish(code: number, run: Run): never {
  if (code !== EXIT.CRASH) {
    const at = Date.now();
    try {
      writeCompletion(run.recordPath, { at, exit: code });
      writeHeartbeat(at);
    } catch (err) {
      process.stderr.write(`COMPLETION NOT RECORDED at ${run.recordPath}: ${String((err as any)?.message ?? err)}. incident:gate-crash will read this tick as not having completed.\n`);
    }
    reportIfSlow(recordCost(code, run), run);
  }
  process.exit(code);
}

/**
 * THE COMPLETION, WHERE SOMETHING OFF THIS HOST CAN READ IT (#3851, incident #3846 1c). `work-tick-completion.json` is a file on a machine that may be
 * frozen, so the control plane could not read it without an ssh into that machine. The value is the same epoch milliseconds the file holds, written
 * AFTER the file, and ONLY IF the file was written (a record that failed leaves the reader off this host with the stale value the file's reader has too), because the file is what `incident:gate-crash` reads on this host, and only from `finish`, so it means what the file means: a tick
 * that reached the end, not a tick that started.
 *
 * Two writes, each failing alone: the variable (the host's own readers) and the standing comment (the reader with no token, #3896). A write that fails is said on
 * stderr and changes nothing else, for the reason `finish` gives: the reader then sees a stale value, which is the outcome that counts. The variable must already
 * exist (`gh api -X POST repos/<repo>/actions/variables`) and so must the comment; a missing one fails here and says so.
 * @param at epoch milliseconds
 * @param [readTrackers] the declared trackers; a seam so a test needs no project declaration @returns {void}
 */
export function writeHeartbeat(at: number, readTrackers: () => readonly { repo: string; }[] = () => homeProjectDeclaration().tracker): void {
  let trackers: readonly { repo: string; }[];
  try {
    trackers = readTrackers();
  } catch (err) {
    process.stderr.write(`HEARTBEAT NOT WRITTEN to the tracker variable ${HEARTBEAT_ACTIONS_NAME}: ${whatGhSaid(err)}. A reader off this host will see the previous value.\n`);
    return;
  }
  // #4080: EVERY declared tracker's repository holds the variable, a refusal on one naming that repository and stopping no other write. The standing comment is
  // the FIRST tracker's alone: `HEARTBEAT_COMMENT_ID` is an object of that repository (a PATCH of it through another repository's path is a 404), and the one reader
  // of it (`gate-heartbeat.mjs` of the control repository) reads that one object, so a second comment would have no reader.
  trackers.forEach(({ repo }, index) => {
    writeHeartbeatVariable({ at, repo });
    if (index === 0) writeHeartbeatComment({ at, repo });
  });
}

/**
 * @param write @returns {void}
 * @param write.at the number
 * @param write.repo the string
 */
function writeHeartbeatComment({ at, repo }: { at: number; repo: string; }): void {
  try {
    editComment({ repo, id: HEARTBEAT_COMMENT_ID, body: heartbeatCommentBody(at), run: ghRun() });
  } catch (err) {
    process.stderr.write(`HEARTBEAT COMMENT NOT WRITTEN to ${repo} comment ${HEARTBEAT_COMMENT_ID}: ${whatGhSaid(err)}. A reader with no token will see the previous value.\n`);
  }
}

/**
 * The comment's body for one completion. It MUST differ on every tick: MEASURED 2026-10-06 on this very comment, an edit that changes nothing leaves
 * `updated_at` where it was, so a body that repeated would read as a gate that stopped. The epoch milliseconds are unique per completion; the ISO stamp is for a person.
 * @param at epoch milliseconds @returns {string}
 */
export function heartbeatCommentBody(at: number): string {
  return `${HEARTBEAT_COMMENT_MARKER}\n${at} ${new Date(at).toISOString()}\n`;
}

/**
 * @param write @returns {void}
 * @param write.at the number
 * @param write.repo the string
 */
function writeHeartbeatVariable({ at, repo }: { at: number; repo: string; }): void {
  try {
    rows().writeHeartbeatVariable({ repo, variable: HEARTBEAT_ACTIONS_NAME, value: String(at), run: ghRun() });
  } catch (err) {
    process.stderr.write(`HEARTBEAT NOT WRITTEN to ${repo} variable ${HEARTBEAT_ACTIONS_NAME}: ${whatGhSaid(err)}. A reader off this host will see the previous value.\n`);
  }
}

/** @param err @returns {string} what `gh` said, else the error's own message */
export function whatGhSaid(err: unknown): string {
  return String((err as any)?.stderr ?? "").trim() || String((err as any)?.message ?? err);
}

/**
 * Said on stderr and never thrown, like the completion record below: a tick that did its work must not become a failure because the file that
 * reports on its cost could not be written. The census file is removed either way. Returns the line, which is what "was this tick slow" reads, or
 * `null` when it could not be made: a tick whose cost cannot be read is not reported slow on a guess.
 * @param exit @param {Run} run @returns {ReturnType<typeof tickCostLine> | null}
 */
function recordCost(exit: number, run: Run): ReturnType<typeof tickCostLine> | null {
  try {
    const line = tickCostLine(exit, run);
    appendTickCost(run.costPath, line);
    return line;
  } catch (err) {
    process.stderr.write(`TICK COST NOT RECORDED at ${run.costPath}: ${String((err as any)?.message ?? err)}.\n`);
    return null;
  } finally {
    rmSync(run.censusPath, { force: true });
    rmSync(run.gateSpansPath, { force: true });
  }
}

/**
 * Appends one line, and cuts the file to its newest half past {@link TICK_COST_BYTES}, from a whole line (the cut lands mid-line, so the first
 * partial line is dropped) and by rename, so a reader never sees half a file.
 * @param path @param {object} line
 */
export function appendTickCost(path: string, line: object) {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(line)}\n`);
  if (statSync(path).size <= TICK_COST_BYTES) return;
  const text = readFileSync(path, "utf8");
  const newest = text.slice(-TICK_COST_BYTES / 2);
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, newest.slice(newest.indexOf("\n") + 1));
  renameSync(temporary, path);
}

/**
 * AT THE END, after the cost line, which is what it reads. The marker is cleared FIRST: a tick killed while it reports must not be reported again as
 * killed by the next one, and one report per tick is the row's own rule. A SLOW tick is RECORDED on the standing row and wakes nobody (agent-org#1208); the
 * same call retries a record an earlier tick could not write. It never throws, and the file's own `recordSlowTick` says what was refused.
 * @param line @param {Run} run
 */
function reportIfSlow(line: ReturnType<typeof tickCostLine> | null, run: Run) {
  clearOwnMarker(run.markerPath, process.pid);
  recordSlowTick({ line, costText: readCostText(run.costPath), now: Date.now(), thresholdSeconds: slowThresholdSeconds(), costPath: run.costPath,
    statePath: tickRecordPath(run.markerPath), io: () => tickRecordIo(tickRecordPath(run.markerPath)) });
}

/**
 * The line, as the tick stands when it is about to exit. The wall is read BEFORE systemd is asked anything, so asking is not charged to the tick.
 * @param exit @param {Run} run
 */
function tickCostLine(exit: number, run: Run) {
  const reading = run.meter.reading();
  const { commands, ghRepos, subcommands, phaseCalls, slowest, hottest } = summariseCensus(readCensus(run.censusPath));
  const gateSpans = gateSpansOf(readGateSpans(run.gateSpansPath), run.gateKilled ? reading.phases.gate?.wallMs : undefined);
  return { v: 1, at: Date.now(), exit, load1: loadavg()[0], ...reading, ...readUnitFacts(), wakes: run.wakes, spawns: commands, ghRepos, subcommands, phaseCalls, slowest, hottest, gateSpans };
}

/**
 * What only systemd knows about this run: how long `ExecStartPre` took (the gap between the unit starting to activate and its main process being
 * forked, which no line of this file can time because it runs before this process exists), each of its commands' own wall (`prestartSteps`, so
 * `primary:update` and the tool update are told apart, #920) and the unit's peak memory, the figure the row's table quotes. `null` for all off
 * systemd or when the reading cannot be made, said on stderr: an unknown is not zero. A step whose start or exit time is not in the output has a `null` wall of its own.
 * @param [sources]
 * @param sources.env the env
 * @param sources.readText the function
 * @param sources.run the function
 * @returns
 */
export function readUnitFacts({ env = process.env, readText = (path) => readFileSync(path, "utf8"),
  run = (file, args) => execFileSync(file, args, { encoding: "utf8" }) }: { env?: NodeJS.ProcessEnv; readText?: (path: string) => string; run?: (file: string, args: string[]) => string; } = {}): { prestartMs: number | null; prestartSteps: PrestartStep[] | null; cgroupPeakKb: number | null; } {
  const unknown = { prestartMs: null, prestartSteps: null, cgroupPeakKb: null };
  if (!env.INVOCATION_ID) return unknown;
  try {
    const cgroup = readText("/proc/self/cgroup").split("\n").map((line) => line.split("::")[1]).find(Boolean) ?? "";
    const unit = basenameOf(cgroup);
    const shown = run("systemctl", ["--user", "--timestamp=us+utc", "show", unit, "--property=InactiveExitTimestampMonotonic", "--property=ExecMainStartTimestampMonotonic", "--property=ExecStartPre"]);
    const at = Object.fromEntries(shown.trim().split("\n").filter((line) => !line.startsWith("ExecStartPre=")).map((line) => line.split("=")));
    const prestartMs = (Number(at.ExecMainStartTimestampMonotonic) - Number(at.InactiveExitTimestampMonotonic)) / MICROSECONDS_PER_MS;
    const peakBytes = Number(readText(`/sys/fs/cgroup${cgroup}/memory.peak`));
    const steps = parsePrestartSteps(shown);
    return { prestartMs: Number.isFinite(prestartMs) ? round(prestartMs) : null, prestartSteps: steps, cgroupPeakKb: Number.isFinite(peakBytes) ? round(peakBytes / KB) : null };
  } catch (error) {
    process.stderr.write(`TICK COST: systemd's own figures could not be read (${String((error as any)?.message ?? error).split("\n")[0]}).\n`);
    return unknown;
  }
}

/** @param path @returns {string} */
const basenameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/**
 * Each `ExecStartPre=` line of `systemctl show` (one per command, in the order they ran) as its command and wall. The line is
 * `{ path=... ; argv[]=<command> ; ignore_errors=yes ; start_time=[...] ; stop_time=[...] ; pid=... ; code=exited ; status=0 }`.
 * @param shown @returns {PrestartStep[]}
 */
export function parsePrestartSteps(shown: string): PrestartStep[] {
  const field = /^(?:path|ignore_errors|start_time|stop_time|pid|code|status)=/;
  return shown.split("\n").filter((line) => line.startsWith("ExecStartPre=") && line.length > "ExecStartPre=".length).map((line) => {
    const items = line.slice("ExecStartPre=".length).replace(/^\{\s*/, "").replace(/\s*\}$/, "").split(" ; ");
    const at = Object.fromEntries(items.filter((item) => field.test(item)).map((item) => [item.slice(0, item.indexOf("=")), item.slice(item.indexOf("=") + 1).replace(/^\[(.*)\]$/, "$1")]));
    const from = items.findIndex((item) => item.startsWith("argv[]="));
    const stop = items.findIndex((item, index) => index > from && field.test(item));
    const command = from < 0 ? (at.path ?? "") : items.slice(from, stop < 0 ? undefined : stop).join(" ; ").slice("argv[]=".length);
    const [start, exit] = [parseSystemdTime(at.start_time), parseSystemdTime(at.stop_time)];
    return { command, wallMs: start !== null && exit !== null && exit >= start ? round(exit - start) : null };
  });
}

/**
 * `systemctl --timestamp=us+utc` prints `Sun 2026-10-11 16:25:20.953680 UTC` (whole seconds without the fraction), the one form that is both
 * microsecond-exact and the same zone on every host; `[n/a]` and a missing field are `null`.
 * @param text @returns {number | null} epoch milliseconds
 */
function parseSystemdTime(text: string | undefined): number | null {
  const parts = /(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)(?:\.(\d+))? UTC/.exec(text ?? "");
  if (!parts) return null;
  const whole = Date.parse(`${parts[1]}T${parts[2]}Z`);
  return Number.isFinite(whole) ? whole + Number(`0.${parts[3] ?? "0"}`) * MS_PER_SECOND : null;
}

/**
 * THE GATE'S FIVE LARGEST SPANS for the cost line (agent-org#1050), or `null` when the gate reported none: `[]` would say the gate was free. A gate
 * killed at its budget never ended the span it was in, which is the largest on the tick that matters, so its wall (the gate phase's, `killedWallMs`)
 * beyond the spans that did end is added as one span named for the last step that finished, with no CPU or `gh` count (unread, not zero).
 * @param spans @param {number | undefined} killedWallMs set only for a gate the tick killed
 */
export function gateSpansOf(spans: import("./lib/spawn-census.ts").GateSpan[] | null, killedWallMs?: number) {
  if (spans === null) return null;
  const unfinished = killedWallMs === undefined ? [] : [{ name: `unfinished after ${spans[spans.length - 1].name}`, wallMs: Math.max(0, Math.round(killedWallMs - spans.reduce((sum, span) => sum + span.wallMs, 0))), cpuMs: null, ghCalls: null }];
  return largestSpans([...spans, ...unfinished]);
}

/** The cost file as text, or `""` when it cannot be read: the record then rests on this tick's own line, and says so by counting one tick. @param {string} path */
function readCostText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/**
 * The standing comment through the ticket port's argument builders and `ghRun`. The row is the declared `units.tickRecordIssue`, else the one this tick created before, else
 * one created NOW, once, `lane:ceo` and not `ready` so it is never offered as work (`standingRowFor`); it is never found by title. `{ refusal }` when it can be neither named
 * nor created, which is a refused write like any other (never a wake). Asked only when a write is due, so an ordinary tick reads and creates nothing.
 * @param statePath @returns {RecordIo | { refusal: string }}
 */
function tickRecordIo(statePath: string): RecordIo | { refusal: string } {
  let declarationText: string;
  try {
    declarationText = readFileSync(join(HOME_SETTINGS, PROJECT_DECLARATION_PATH), "utf8");
  } catch (err) {
    return { refusal: `the project declaration could not be read (${String((err as any)?.message ?? err).split("\n")[0]})` };
  }
  const run = (args: string[]) => ghRun()(args);
  const target = standingRowFor({ declarationText, state: readTickRecordState(statePath), statePath,
    create: (repo) => createTickRecordRow(repo, run) });
  if ("refusal" in target) return target;
  const { repo, issue } = target;
  return {
    find: () => keyedCommentsOf({ repo, row: issue, marker: TICK_RECORD_MARKER, since: "1970-01-01T00:00:00Z", run }).at(-1)?.id ?? null,
    post: (body) => { postRowComment({ repo, row: issue, body, run }); return null; },
    edit: (id, body) => editComment({ repo, id, body, run }),
  };
}

/**
 * THE CODE HOST'S OWN RUNNER for the heartbeat's two writes and the tick record's reads and writes (agent-org#1208): the bound a call may take, and what it prints on stderr kept to the failure (a refusal throws with
 * `stderr` on the error, which `whatGhSaid` and `recordSlowTick` say). Asked when a call is made, so a tick that cannot reach the code host says so in the line of the write that needed it (A11-160, step 9).
 * @returns
 */
function ghRun(): RowsRun {
  return rows().runnerWith({ timeoutMs: HEARTBEAT_TIMEOUT_MS, echo: false });
}

/** Create the tick's standing row in `repo` with {@link TICK_RECORD_ROW_LABELS}; answers its number. */
export function createTickRecordRow(repo: string, run: (args: string[]) => string): number {
  return createRow({ repo, title: TICK_RECORD_ROW_TITLE, labels: [...TICK_RECORD_ROW_LABELS], body: tickRecordRowBody(), run });
}

/**
 * The whole order lines of a gate that was killed at its budget (#1080). The gate prints one JSON line per order, so the segment after the last newline
 * is the one the kill cut (empty when the output ended on a newline); it is dropped, and so is any line that is not JSON.
 */
export function wholeOrderLines(printed: string): string[] {
  return printed.split("\n").slice(0, -1).filter((line) => {
    try {
      JSON.parse(line);
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * AT THE START: read what a killed predecessor left, then leave a marker of our own, in that order. The marker is cleared by `exit`, which runs when
 * the process ends BY ITSELF, whatever the code, a crash included, and does not run when a signal ends it: a marker still standing is exactly a tick
 * that was killed. The report goes out here, before the gate, because a gate that is the slow part must not delay the news that it was.
 */
export function beginTickHealth(run: Run) {
  try {
    const killed = readKilledTick(run.markerPath);
    writeStartMarker(run.markerPath, run.start);
    process.on("exit", () => clearOwnMarker(run.markerPath, process.pid));
    deliverTickOrders(killedTickOrders(killed, { foundAt: Date.now(), costPath: run.costPath }), run.wakeCommand);
  } catch (err) {
    process.stderr.write(`TICK HEALTH NOT RECORDED at ${run.markerPath}: ${String((err as any)?.message ?? err)}. A killed tick will not be reported.\n`);
  }
}

/**
 * Times named steps of one tick, wall and CPU (children included), and reads the totals. Every source is a parameter so a test can run a tick of two
 * phases with numbers it states; the defaults are the real ones.
 *
 * `startup` is there from the start: it is node's boot and the imports (`wake.ts` is six thousand lines), which no step of `main()` can time.
 * `begun` is told each phase's name as it starts, before its wall is taken, so the start marker can name the phase a killed tick sat in (agent-org#1542).
 * @param [sources]
 * @param sources.clock the function
 * @param sources.cpu the function
 * @param sources.uptimeMs the function
 * @param sources.maxRssKb the function
 * @param sources.begun `begun` is told each phase's name as it starts, before its wall is taken, so the start marker can name the phase a killed tick sat in (agent-org#1542).
 */
export function createMeter({ clock = () => performance.now(), cpu = readCpu, uptimeMs = () => process.uptime() * MS_PER_SECOND,
  maxRssKb = () => process.resourceUsage().maxRSS, begun = () => {} }: { clock?: () => number; cpu?: () => { selfMs: number; childrenMs: number; }; uptimeMs?: () => number; maxRssKb?: () => number; begun?: (name: string) => void; } = {}) {
  const totalCpuMs = () => { const { selfMs, childrenMs } = cpu(); return selfMs + childrenMs; };
  const phases: Record<string, { wallMs: number; cpuMs?: number; }> = { startup: { wallMs: round(uptimeMs()), cpuMs: round(totalCpuMs()) } };
  return {
    /** @template T @param {string} name @param {() => T} step @returns {T} */
    phase<T>(name: string, step: () => T): T {
      begun(name);
      const [wallFrom, cpuFrom] = [clock(), totalCpuMs()];
      setCensusPhase(name);
      let result: T;
      try {
        result = step();
      } finally {
        setCensusPhase(undefined);
      }
      phases[name] = { wallMs: round(clock() - wallFrom), cpuMs: round(totalCpuMs() - cpuFrom) };
      return result;
    },
    /**
     * A phase some OTHER process timed and said, so there is a wall and no CPU: the field is absent, because an unknown CPU is not zero. It sits inside
     * the phase that relayed it, so it is read beside that one and never added to it.
     * @param name @param {number} wallMs
     */
    note(name: string, wallMs: number) {
      phases[name] = { wallMs: round(wallMs) };
    },
    reading() {
      const { selfMs, childrenMs } = cpu();
      return { wallMs: round(uptimeMs()), cpuMs: { self: round(selfMs), children: round(childrenMs) }, maxRssKb: maxRssKb(), phases };
    },
  };
}

const round = (ms: number) => Math.round(ms);

/** @returns */
function readCpu(): { selfMs: number; childrenMs: number; } {
  const { user, system } = process.cpuUsage();
  return { selfMs: (user + system) / MICROSECONDS_PER_MS, childrenMs: childrenCpuMs() };
}

/**
 * How many authored orders are waiting -- `0`, WITH A DIAGNOSTIC, when the queue cannot be read.
 *
 * THIS IS ASKED BEFORE THE GATE'S OWN ORDERS ARE DELIVERED, so a corrupt queue must not take the tick
 * down with it: `readHandoffs` throws on a malformed line (deliberately -- a skipped order is the defect
 * that queue exists to remove), and letting that throw here would stop real work over a bad line in a
 * file that has nothing to do with it. `wake` reads the same queue a moment later and reports the same
 * failure with the same throw, where it costs only the orders it is about.
 *
 * @param path @returns {number}
 */
export function queuedOrderCount(path: string): number {
  try {
    return readHandoffs(path).length;
  } catch (err) {
    process.stderr.write(`QUEUE UNREADABLE at ${path} `
      + `(${String((err as any)?.message ?? err).split("\n")[0].slice(0, 120)}). Any authored `
      + "order in it is NOT being counted; a quiet gate will not deliver it until this file is fixed.\n");
    return 0;
  }
}
