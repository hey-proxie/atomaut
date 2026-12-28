/** HEY-143: `board_status`'s pressure line, after the load line */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { UpdateStatus } from "../../install/update/update-safety.types.ts";
import { valuesOf } from "../../ticket-mode/board-figures/flow-figures.test.support.ts";
import { flowFigures } from "../../ticket-mode/board-figures/flow-figures.ts";
import type { HostRead, PressureRead } from "../../ticket-mode/board-routes/host-route.types.ts";
import { statusText } from "../../ticket-mode/claude-limits/reading.test.support.ts";
import { mergedLimits } from "../../ticket-mode/claude-limits/reading.ts";
import { hostLines } from "./host-lines.ts";
import type { CacheStatusOptions, ReadPressure } from "./host-lines.types.ts";

const GB = 1024 ** 3;

const host = (over: Partial<HostRead> = {}): HostRead => ({ load: [1, 1, 1], cores: 16, services: [], update: { kind: "absent" }, ...over });

const stalled = (avg10: number) => ({ some: { avg10, avg60: avg10 }, full: { avg10: 0, avg60: 0 } });

/** The pressure of a busy host, with `over` in place of what it names. */
const pressure = (over: Partial<ReadPressure> = {}): PressureRead => ({
  state: "busy", psi: { memory: stalled(3.1), cpu: stalled(22), io: stalled(0.4) }, availableBytes: 18.2 * GB, totalBytes: 30 * GB, swapUsedBytes: 2.9 * GB, swapTotalBytes: 8 * GB, load: 9.1, cores: 16,
  held: [], frozen: [], services: [], ...over,
});

const lineOf = (read: HostRead, now: number = 0): string | undefined => hostLines(read, null, { now })[1];

/** The pressure line of a busy host, with `over` in place of what it names; "" when there is none. */
const pressureLine = (over: Partial<ReadPressure> = {}): string => lineOf(host({ pressure: pressure(over) })) ?? "";

/** The load line of a host whose load is 20, with a board that set aside `setAside`. */
const loadLineOf = (setAside: readonly ("io" | "load")[]): string | undefined => hostLines(host({ load: [20, 1, 1], pressure: pressure({ board: { share: null, setAside } }) }), null, { now: 0 })[0];

test("HEY-143: the pressure line follows the load line, with what stalls, the memory and swap free and the load", () => {
  assert.equal(pressureLine(), "Pressure: busy (memory 3.1%, cpu 22%, io 0.4%); 18.2 of 30.0 GB free, swap 2.9 of 8.0 GB; load 9.1 of 16 cores");
});

test("HEY-143: the line names what waits to fit and what is frozen, only when there is any", () => {
  const held = [{ run: "HEY-12", reason: "waits for memory: needs about 6.0 GB (assumed), 4.1 GB free", brief: "needs 6.0 GB" }];
  const read = host({ pressure: pressure({ held, frozen: [{ run: "HEY-7", since: 0, bytes: GB }] }) });
  assert.match(lineOf(read, 3 * 60_000) ?? "", /; load 9\.1 of 16 cores; held: HEY-12 \(needs 6\.0 GB\); frozen: HEY-7 for 3 min/);
});

test("HEY-143: a host that cannot be read says why, and a board that serves no pressure has no line", () => {
  const unavailable = host({ pressure: { unavailable: "no /proc/pressure", held: [], frozen: [] } });
  assert.equal(lineOf(unavailable), "Pressure: not read on this host (no /proc/pressure)");
  assert.equal(hostLines(host(), null, { now: 0 }).some((line) => line.startsWith("Pressure")), false);
});

test("HEY-143: the line names each service that holds a token, and what it lately used when that is more", () => {
  const services = [{ service: "atomaut-herdr.service", bytes: 8 * GB, recentBytes: 8 * GB }, { service: "bookctx-mcp.service", bytes: GB, recentBytes: 10.7 * GB }];
  assert.match(pressureLine({ services }), /; services: atomaut-herdr 8\.0 GB, bookctx-mcp 1\.0 GB \(lately 10\.7 GB\)$/);
});

test("HEY-156: board_status names what holds the tokens, who holds each lease, and what is kept for short work", () => {
  const tokens = {
    cores: 16, free: 0, reserve: { tokens: 2, memoryBytes: 2 * GB }, runs: 2, services: 1,
    leases: [{ name: "dev-loop", holder: "HEY-140", jobs: 13, memoryBytes: 6 * GB }],
  };
  assert.match(pressureLine({ tokens }), /; tokens: 0 of 16 free, held by dev-loop of HEY-140 \(13 jobs, 6\.0 GB\), 2 runs, 1 service; 2 cores and 2\.0 GB kept for short work$/);
});

test("HEY-156: the token part says only what is so: a shell's lease, no runs or services, no reserve, and nothing from an older board", () => {
  const alone = { cores: 2, free: 1, reserve: { tokens: 0, memoryBytes: 0 }, runs: 0, services: 0, leases: [{ name: "build", holder: "a shell", jobs: 1, memoryBytes: GB }] };
  assert.match(pressureLine({ tokens: alone }), /; tokens: 1 of 2 free, held by build from a shell \(1 job, 1\.0 GB\)$/);
  assert.equal(pressureLine(), "Pressure: busy (memory 3.1%, cpu 22%, io 0.4%); 18.2 of 30.0 GB free, swap 2.9 of 8.0 GB; load 9.1 of 16 cores");
});

test("HEY-274: the board's share of the disk's writes and the CPU stands beside the pressure figure, and an older board says none", () => {
  const share = { disk: { ofWrites: 0.62, ofMoved: 0.6, writtenPerSecond: 31_000_000 }, cpu: 0.12 };
  assert.match(pressureLine({ board: { share, setAside: [] } }), /load 9\.1 of 16 cores; the board's share: 62% of disk writes \(31\.0 MB\/s\), 12% of CPU used$/);
  assert.match(pressureLine({ board: { share: { disk: null, cpu: 0.12 }, setAside: [] } }), /; the board's share: 12% of CPU used$/);
  assert.match(pressureLine({ board: { share: null, setAside: [] } }), /load 9\.1 of 16 cores$/);
  assert.match(pressureLine({ board: { share, setAside: ["io", "load"] } }), /; the board is the main cause of the io stall, which holds no start$/);
});

test("HEY-274: a load past the cores says that nothing starts, unless the board causes that load itself", () => {
  assert.equal(loadLineOf(["io"]), "Host: load 20.0 (1 min) of 16 cores, past them: the board starts nothing");
  assert.equal(loadLineOf(["io", "load"]), "Host: load 20.0 (1 min) of 16 cores, past them, which the board causes itself, so that holds no start");
});

const NOW = Date.parse("2026-12-22T16:34:00.000Z");

/** The version line of a host whose auto-update saw `over`, on 2026-12-19 unless it says when. */
const versionOf = (over: Partial<UpdateStatus>): string | undefined => {
  const status: UpdateStatus = { checkedAt: "2026-12-19T15:34:00.000Z", channel: "release", installed: "v0.423.2", latest: "v0.423.2", latestSince: "2026-12-19T13:00:00Z", ...over };
  return hostLines(host({ update: { kind: "status", status } }), null, { now: NOW }).find((line) => line.startsWith("Version: "));
};

test("HEY-280: an old check does not say what the newest release is, on either channel, nor when its time cannot be read", () => {
  assert.equal(versionOf({}), "Version: v0.423.2 at the last check, 3 d 1 h ago; whether a newer release is out is not known");
  assert.equal(versionOf({ latest: "v0.423.3" }), "Version: v0.423.2 at the last check, 3 d 1 h ago, when v0.423.3 was already out; whether a newer release is out is not known");
  assert.equal(versionOf({ channel: "main", installed: "main-2f3f57e", latest: "main" }), "Version: follows main, at main-2f3f57e at the last check, 3 d 1 h ago; whether main has moved since is not known");
  assert.equal(versionOf({ checkedAt: "yesterday" }), "Version: v0.423.2 at the last check, at yesterday; whether a newer release is out is not known");
});

test("HEY-280: a check of the last hour reads as it did", () => {
  const checkedAt = "2026-12-22T15:34:00.000Z";
  assert.equal(versionOf({ checkedAt }), "Version: v0.423.2 deployed, which is the newest release");
  assert.equal(versionOf({ checkedAt, latest: "v0.427.3" }), "Version: v0.423.2 deployed, newest release v0.427.3 (behind since 2026-12-19T13:00:00Z)");
  assert.equal(versionOf({ checkedAt, channel: "main", installed: "main-2f3f57e", latest: "main" }), "Version: follows main at main-2f3f57e");
});

const figure = (entries: number, gb: number) => ({ entries, bytes: gb * 1e9 });
const HOUR = 3_600_000;
const cacheStatus = { firstRunAt: "1970-01-01T00:00:00.000Z", endedAt: "1970-01-01T00:00:00.000Z", complete: true, removed: figure(24_000, 0.3), left: figure(212_000, 2.7), waiting: figure(0, 0) };
const cacheLine = (compileCache: HostRead["compileCache"]): string | undefined => hostLines(host({ compileCache }), null, { now: 3 * HOUR }).find((line) => line.startsWith("Compile cache"));
const withStatus = (over: object, { clearingAllowed = false }: CacheStatusOptions = {}) => cacheLine({ kind: "status", clearingAllowed, status: { ...cacheStatus, ...over } });

test("HEY-320: board_status says what is left of the compile cache and what was removed, after the pressure line", () => {
  assert.equal(withStatus({}), "Compile cache: 212,000 entries, 2.7 GB left; removed 24,000 (0.3 GB) 3 h 0 min ago");
  const lines = hostLines(host({ pressure: pressure(), compileCache: { kind: "status", clearingAllowed: false, status: cacheStatus } }), null, { now: 0 });
  assert.match(lines.at(2) ?? "", /^Compile cache: /);
});

test("HEY-390: board_status ends the compile cache line with the folder last set aside, its index and when", () => {
  const lastSetAside = { folder: "v24.21.0-x64-964aae3f-1000", at: "1970-01-01T00:00:00.000Z", indexBytes: 716_550_144 };
  assert.equal(withStatus({ lastSetAside, waiting: figure(5, 1) }),
    "Compile cache: 212,000 entries, 2.7 GB left; removed 24,000 (0.3 GB) 3 h 0 min ago; 5 entries (1.0 GB) wait for: atomaut prune-compile-cache --allow-clearing; set aside v24.21.0-x64-964aae3f-1000 (index 717 MB) 3 h 0 min ago");
});

test("HEY-320: the pile that waits is named with the command that lets it go, and once it is given, without", () => {
  const waiting = figure(7_600_000, 105);
  assert.match(withStatus({ waiting }) ?? "", /; 7,600,000 entries \(105\.0 GB\) wait for: atomaut prune-compile-cache --allow-clearing$/);
  assert.match(withStatus({ waiting }, { clearingAllowed: true }) ?? "", /; 7,600,000 entries \(105\.0 GB\) are to be cleared by the coming runs$/);
});

test("HEY-320: an unfinished pass says its figures are at least", () => {
  assert.equal(withStatus({ complete: false, waiting: figure(5, 1) }),
    "Compile cache: at least 212,000 entries, 2.7 GB left; removed 24,000 (0.3 GB) 3 h 0 min ago; at least 5 entries (1.0 GB) wait for: atomaut prune-compile-cache --allow-clearing");
});

test("HEY-320: with no run finished the line says not read yet, an unreadable file says why, and an older board has no line", () => {
  assert.equal(cacheLine({ kind: "absent", clearingAllowed: false }), "Compile cache: not read yet");
  assert.equal(cacheLine({ kind: "status", clearingAllowed: false, status: { firstRunAt: cacheStatus.firstRunAt } }), "Compile cache: not read yet");
  assert.equal(cacheLine({ kind: "unreadable", clearingAllowed: false, why: "bad\nmore" }), "Compile cache: unknown (bad)");
  assert.equal(cacheLine(undefined), undefined);
});

test("HEY-397: what the board serves of Codex's limits stands under the load line, and a board that serves none adds no line", () => {
  const reviewLimits = { limits: { kind: "missing" }, pace: { fiveHour: "unknown", week: "unknown" }, fallback: false } as const;
  assert.deepEqual(hostLines(host({ reviewLimits }), null, { now: 0 })[0]?.split("\n"), ["Host: load 1.0 (1 min) of 16 cores", "Codex limits: not known: no session has been read yet"]);
  assert.equal(hostLines(host(), null, { now: 0 })[0], "Host: load 1.0 (1 min) of 16 cores");
});

test("HEY-446: board_status says the cores the live runs hold together, and says nothing of runs with none live and none used", () => {
  const tokens = { cores: 16, free: 13, reserve: { tokens: 2, memoryBytes: 2 * GB }, runs: 5, runCores: 1, services: 0, leases: [] };
  assert.match(pressureLine({ tokens }), /; tokens: 13 of 16 free, 5 runs \(1 core\); /);
  assert.match(pressureLine({ tokens: { ...tokens, runs: 0, runCores: 3 } }), /, 0 runs \(3 cores\); /);
  assert.match(pressureLine({ tokens: { ...tokens, runs: 0, runCores: 0 } }), /; tokens: 13 of 16 free; /);
});

/** The first line of a board that says the share in use, with `over` in place of what its figures say, on a load of `load`, the board having set aside `setAside`. */
function confinedLine(load: number, over: Partial<NonNullable<ReadPressure["processors"]>> = {}, setAside: readonly "load"[] = []): string | undefined {
  const processors = { inUse: 0.31, isHolding: false, runnable: 54, most: { run: "A11-1011", runnable: 50 }, ...over };
  return hostLines(host({ load: [1, 1, 1], pressure: pressure({ load, processors, board: { share: null, setAside } }) }), null, { now: 0 })[0];
}

test("HEY-451: the load line gives the share in use that decided, and names the run with the most runnable processes", () => {
  assert.equal(confinedLine(9.1, { inUse: 0.41 }), "Host: load 9.1 (1 min) of 16 cores, 41% of the processors in use");
  assert.equal(confinedLine(52.1), "Host: load 52.1 (1 min) of 16 cores, past them, but only 31% of the processors in use, so that holds no start; most runnable: A11-1011 (50 of 54)");
  assert.equal(confinedLine(41, { inUse: 0.85, isHolding: true, runnable: 40, most: { run: "HEY-140", runnable: 22 } }),
    "Host: load 41.0 (1 min) of 16 cores, past them, and 85% of the processors in use: the board starts nothing; most runnable: HEY-140 (22 of 40)");
});

test("HEY-451: the line leaves out what it does not know, and keeps the board's own words", () => {
  assert.equal(confinedLine(52.1, { most: null }), "Host: load 52.1 (1 min) of 16 cores, past them, but only 31% of the processors in use, so that holds no start");
  assert.match(confinedLine(52.1, { runnable: null }) ?? "", /; most runnable: A11-1011 \(50\)$/);
  assert.equal(confinedLine(20, {}, ["load"]), "Host: load 20.0 (1 min) of 16 cores, past them, which the board causes itself, so that holds no start");
});

/** The line of the files `texts` at `now`, and the percentages and resets sent of them. */
function saidAndSent(texts: Parameters<typeof mergedLimits>[0], now: number) {
  const claudeLimits = mergedLimits(texts);
  const sent = flowFigures("h", { own: null, github: null, repositories: [], limits: null, claude: claudeLimits, deploy: null, now });
  const lines = hostLines(host(claudeLimits === null ? {} : { claudeLimits }), null, { now })[0]!.split("\n").slice(1);
  return { lines, used: valuesOf(sent, "atomaut_allowance_used_percent"), resets: valuesOf(sent, "atomaut_allowance_resets_at_seconds") };
}

test("HEY-497: check_in's Claude line and what is sent agree for the same files", () => {
  const [now, fiveHour, week] = [Date.parse("2026-12-27T12:00:00Z"), Date.parse("2026-12-27T14:00:00Z"), Date.parse("2026-12-30T09:00:00Z")];
  const idle = { at: now - HOUR, text: statusText({ fiveHour: [30, fiveHour], week: [50, week] }) };
  const busy = { at: now, text: statusText({ fiveHour: [44, fiveHour] }) };
  assert.deepEqual(saidAndSent([busy, idle], now), {
    lines: ["Claude: 44% of the 5-hour limit used (resets 14:00Z), read 0 min ago", "Claude: 50% of the weekly limit used (resets 30 Dec 09:00Z), read 1 h 0 min ago"],
    used: ["claude five_hour = 44", "claude week = 50"], resets: [`claude five_hour = ${fiveHour / 1000}`, `claude week = ${week / 1000}`],
  });
  assert.deepEqual(saidAndSent([busy], now), { lines: ["Claude: 44% of the 5-hour limit used (resets 14:00Z), read 0 min ago"], used: ["claude five_hour = 44"], resets: [`claude five_hour = ${fiveHour / 1000}`] });
  assert.deepEqual(saidAndSent([], now), { lines: [], used: [], resets: [] });
});

test("HEY-497: Claude's line stands under Codex's", () => {
  const reviewLimits = { limits: { kind: "missing" }, pace: { fiveHour: "unknown", week: "unknown" }, fallback: false } as const;
  const claudeLimits = { week: { usedPercent: 1, resetsAt: HOUR, at: 0 } };
  assert.deepEqual(hostLines(host({ reviewLimits, claudeLimits }), null, { now: 0 })[0]?.split("\n").slice(1), ["Codex limits: not known: no session has been read yet", "Claude: 1% of the weekly limit used (resets 01:00Z), read 0 min ago"]);
});
