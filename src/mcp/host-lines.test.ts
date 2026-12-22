// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a host read held in memory
/** HEY-143: `board_status`'s pressure line, after the load line */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { HostRead, PressureRead } from "../ticket-mode/host-route.ts";
import type { UpdateStatus } from "../install/update-safety.ts";
import { hostLines } from "./host-lines.ts";

const GB = 1024 ** 3;

const host = (over: Partial<HostRead> = {}): HostRead => ({ load: [1, 1, 1], cores: 16, services: [], update: { kind: "absent" }, ...over });

const stalled = (avg10: number) => ({ some: { avg10, avg60: avg10 }, full: { avg10: 0, avg60: 0 } });

/** The pressure of a busy host, with `over` in place of what it names. */
const pressure = (over: Partial<Extract<PressureRead, { state: string }>> = {}): PressureRead => ({
  state: "busy", psi: { memory: stalled(3.1), cpu: stalled(22), io: stalled(0.4) }, availableBytes: 18.2 * GB, totalBytes: 30 * GB, swapUsedBytes: 2.9 * GB, swapTotalBytes: 8 * GB, load: 9.1, cores: 16,
  held: [], frozen: [], services: [], ...over,
});

const lineOf = (read: HostRead, now: number = 0): string | undefined => hostLines(read, null, { now })[1];

test("HEY-143: the pressure line follows the load line, with what stalls, the memory and swap free and the load", () => {
  assert.equal(lineOf(host({ pressure: pressure() })), "Pressure: busy (memory 3.1%, cpu 22%, io 0.4%); 18.2 of 30.0 GB free, swap 2.9 of 8.0 GB; load 9.1 of 16 cores");
});

test("HEY-143: the line names what waits to fit and what is frozen, only when there is any", () => {
  const held = [{ run: "HEY-12", reason: "waits for memory: needs about 6.0 GB (assumed), 4.1 GB free", brief: "needs 6.0 GB" }];
  const read = host({ pressure: pressure({ held, frozen: [{ run: "HEY-7", since: 0, bytes: GB }] }) });
  assert.match(lineOf(read, 3 * 60_000) ?? "", /; load 9\.1 of 16 cores; held: HEY-12 \(needs 6\.0 GB\); frozen: HEY-7 for 3 min/);
});

test("HEY-143: a host that cannot be read says why, and a board that serves no pressure has no line", () => {
  assert.equal(lineOf(host({ pressure: { unavailable: "no /proc/pressure", held: [], frozen: [] } })), "Pressure: not read on this host (no /proc/pressure)");
  assert.equal(hostLines(host(), null, { now: 0 }).some((line) => line.startsWith("Pressure")), false);
});

test("HEY-143: the line names each service that holds a token, and what it lately used when that is more", () => {
  const services = [{ service: "atomaut-herdr.service", bytes: 8 * GB, recentBytes: 8 * GB }, { service: "bookctx-mcp.service", bytes: GB, recentBytes: 10.7 * GB }];
  assert.match(lineOf(host({ pressure: pressure({ services }) })) ?? "", /; services: atomaut-herdr 8\.0 GB, bookctx-mcp 1\.0 GB \(lately 10\.7 GB\)$/);
});

test("HEY-156: board_status names what holds the tokens, who holds each lease, and what is kept for short work", () => {
  const tokens = {
    cores: 16, free: 0, reserve: { tokens: 2, memoryBytes: 2 * GB }, runs: 2, services: 1,
    leases: [{ name: "dev-loop", holder: "HEY-140", jobs: 13, memoryBytes: 6 * GB }],
  };
  assert.match(lineOf(host({ pressure: pressure({ tokens }) })) ?? "", /; tokens: 0 of 16 free, held by dev-loop of HEY-140 \(13 jobs, 6\.0 GB\), 2 runs, 1 service; 2 cores and 2\.0 GB kept for short work$/);
});

test("HEY-156: the token part says only what is so: a shell's lease, no runs or services, no reserve, and nothing from an older board", () => {
  const alone = { cores: 2, free: 1, reserve: { tokens: 0, memoryBytes: 0 }, runs: 0, services: 0, leases: [{ name: "build", holder: "a shell", jobs: 1, memoryBytes: GB }] };
  assert.match(lineOf(host({ pressure: pressure({ tokens: alone }) })) ?? "", /; tokens: 1 of 2 free, held by build from a shell \(1 job, 1\.0 GB\)$/);
  assert.equal(lineOf(host({ pressure: pressure() })), "Pressure: busy (memory 3.1%, cpu 22%, io 0.4%); 18.2 of 30.0 GB free, swap 2.9 of 8.0 GB; load 9.1 of 16 cores");
});

test("HEY-274: the board's share of the disk's writes and the CPU stands beside the pressure figure, and an older board says none", () => {
  const share = { disk: { ofWrites: 0.62, ofMoved: 0.6, writtenPerSecond: 31_000_000 }, cpu: 0.12 };
  assert.match(lineOf(host({ pressure: pressure({ board: { share, setAside: [] } }) })) ?? "", /load 9\.1 of 16 cores; the board's share: 62% of disk writes \(31\.0 MB\/s\), 12% of CPU used$/);
  assert.match(lineOf(host({ pressure: pressure({ board: { share: { disk: null, cpu: 0.12 }, setAside: [] } }) })) ?? "", /; the board's share: 12% of CPU used$/);
  assert.match(lineOf(host({ pressure: pressure({ board: { share: null, setAside: [] } }) })) ?? "", /load 9\.1 of 16 cores$/);
  assert.match(lineOf(host({ pressure: pressure({ board: { share, setAside: ["io", "load"] } }) })) ?? "", /; the board is the main cause of the io stall, which holds no start$/);
});

test("HEY-274: a load past the cores says that nothing starts, unless the board causes that load itself", () => {
  const loadLineOf = (setAside: readonly ("io" | "load")[]) => hostLines(host({ load: [20, 1, 1], pressure: pressure({ board: { share: null, setAside } }) }), null, { now: 0 })[0];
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
