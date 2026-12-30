import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { shapeOf } from "../monitoring/own-journal/rules.ts";
import { pressureMarkerPath } from "./host-memory/report.ts";
import { confinedHost, loneHost } from "./host-pressure/lone-host.test.support.ts";
import { GB } from "./host-pressure/samples.test.support.ts";
import type { HealthFigures } from "./instance-health/health-figures.types.ts";
import { noStartForMs } from "./instance-health/no-start.ts";
import { readRecord, watchdogPath } from "./instance-health/watchdog-record.ts";
import { TicketSettingsRefusal } from "./settings/settings-refusal.ts";
import { ACTIVE_GRACE_MS, decide, main, NO_ANSWER_MS, NO_FILL_MS, NO_START_MS, probeHealth, runWatchdog, STARTING_GRACE_MS } from "./watchdog.ts";
import type { ActRun, FigureOverrides, HealthAnswer, NotedVerdict, Observation, Probe, WatchdogDependencies, WatchdogOverOptions } from "./watchdog.types.ts";

const MINUTE = 60_000;
const NOON = Date.parse("2026-10-27T12:00:00Z");

const answered = (figs: HealthFigures | null, boardSnapshotAgeMs = 1000): Probe => ({ kind: "answered", health: { boardSnapshotAgeMs, figures: figs } });
const seen = (probe: Probe, over: Partial<Observation> = {}): Observation => ({ probe, probedAt: NOON, now: NOON, unansweredSince: null, activeForMs: 60 * MINUTE, ...over });
const reasonOf = (verdict: ReturnType<typeof decide>): string | null => (verdict.act === "restart" ? verdict.reason : null);
const detailOf = (verdict: ReturnType<typeof decide>): string => (verdict.act === "restart" ? verdict.detail : "");
/**
 * The `act` of the verdict a run ends with.
 * @param run the run whose verdict is read
 */
const actOf = async (run: ActRun): Promise<string> => {
  const verdict = await run();
  return verdict.act;
};

/** The verdict of the figures `figs`, read from a probe whose snapshot is `boardSnapshotAgeMs` old, seen at `NOON`. */
const judged = (figs: HealthFigures | null, boardSnapshotAgeMs = 1000): ReturnType<typeof decide> => decide(seen(answered(figs, boardSnapshotAgeMs)));

test("a healthy instance is left alone", () => {
  assert.deepEqual(judged(figures()), { act: "none", unansweredSince: null, note: "healthy" });
});

test("trigger 1: queued runs could start, slots are free and nothing has started for 10 minutes restarts the instance; one minute short does not", () => {
  assert.deepEqual(stuckFor(NO_START_MS - MINUTE), { act: "none", unansweredSince: null, note: "healthy" });
  const verdict = stuckFor(NO_START_MS + MINUTE);
  assert.equal(reasonOf(verdict), "no-start");
  assert.match(detailOf(verdict), /2 queued runs could start, 1 slot is free, and nothing has started for 11\.0 min/);
});

/** The three holds a pass of the board makes on purpose (A11-472), as `deliberateHold` words them. */
/** How long the board of 2026-12-04 20:59Z had started nothing when the watchdog restarted it. */
const HELD_FOR = 17 * MINUTE;
const DELIBERATE_HOLDS = ["4 queued, and the host's load is past its 16 cores", "4 queued, and the queue is paused", "4 queued, and the Claude allowance is spent until 2026-12-04T23:00:00.000Z"];

for (const holding of DELIBERATE_HOLDS) {
  test(`trigger 1 does not restart a board that holds starts on purpose, and says why: ${holding} (A11-472)`, () => {
    const verdict = judged(figures({ startable: 4, freeSlots: 5, sinceStart: HELD_FOR, holding }), 0);
    assert.deepEqual(verdict, { act: "none", unansweredSince: null, note: `would restart (no-start), but the board holds starts on purpose: ${holding}` });
  });
}

test("trigger 1 still restarts when queued runs could start and nothing explains why: no hold, an empty one, or one that is not text (A11-472)", () => {
  const stuck = figures({ startable: 4, freeSlots: 5, sinceStart: HELD_FOR });
  for (const holding of [null, "", undefined, NaN]) {
    const verdict = judged({ ...stuck, runs: { ...stuck.runs, holding } } as unknown as HealthFigures, 0);
    assert.equal(reasonOf(verdict), "no-start", `holding: ${JSON.stringify(holding)}`);
  }
});

test("a hold does not keep back a restart for no-fill: a pass that stopped completing is hung, not holding (A11-472)", () => {
  for (const holding of DELIBERATE_HOLDS) {
    const figs = figures({ sinceFill: NO_FILL_MS + MINUTE, startable: 4, sinceStart: HELD_FOR, holding });
    assert.equal(reasonOf(judged(figs, 0)), "no-fill", holding);
  }
});

test("trigger 1 needs both a startable run and a free slot: a full board, or an empty queue, is not a stall however long since the last start", () => {
  assert.equal(judged(figures({ startable: 2, freeSlots: 0, sinceStart: 90 * MINUTE })).act, "none", "no free slot");
  assert.equal(judged(figures({ startable: 0, freeSlots: 2, sinceStart: 90 * MINUTE })).act, "none", "nothing queued that can start");
});

test("trigger 1 counts from the start of an instance younger than the limit: a fresh instance with an old queue has not failed to start anything yet", () => {
  assert.equal(judged(figures({ startable: 2, freeSlots: 1, sinceStart: 3 * 60 * MINUTE, uptimeMs: 4 * MINUTE }), 0).act, "none");
  assert.equal(judged(figures({ startable: 2, freeSlots: 1, noStart: true, uptimeMs: 11 * MINUTE }), 0).act, "restart", "no run ever started, and the instance has been up 11 minutes");
});

test("trigger 2: no fill() pass has completed for 5 minutes restarts the instance, and says why the last pass returned early", () => {
  assert.equal(judged(figures({ sinceFill: NO_FILL_MS - MINUTE }), 0).act, "none");
  const verdict = judged(figures({ sinceFill: NO_FILL_MS + MINUTE, early: "a read of the tracker or the code host failed: fetch failed" }), 0);
  assert.equal(reasonOf(verdict), "no-fill");
  assert.match(detailOf(verdict), /no fill\(\) pass has completed for 6\.0 min; the last returned early: a read of the tracker or the code host failed: fetch failed/);
});

test("trigger 2 counts a fresh instance's missing pass from its start", () => {
  assert.equal(judged(figures({ noFill: true, uptimeMs: 2 * MINUTE }), 0).act, "none");
  assert.equal(judged(figures({ noFill: true, uptimeMs: 6 * MINUTE }), 0).act, "restart");
});

test("the figures are as old as the board's last snapshot: a board thread that stopped posting reads as time since that keeps growing", () => {
  const frozen = figures({ sinceFill: 10_000 });
  assert.equal(judged(frozen, 60_000).act, "none", "a minute-old snapshot of a 10 s pass");
  assert.equal(reasonOf(judged(frozen, NO_FILL_MS)), "no-fill", "five minutes on, the pass the snapshot showed is five minutes older");
});

test("trigger 3: /api/health that has not answered for 30 s restarts the instance; a first failure is only noted, and a refusal that clears is forgotten", () => {
  const hung: Probe = { kind: "unanswered", why: "no answer within 30 s" };
  const verdict = decide(seen(hung, { probedAt: NOON - NO_ANSWER_MS, now: NOON }));
  assert.equal(reasonOf(verdict), "no-answer");
  assert.match(detailOf(verdict), /has not answered for 30 s \(no answer within 30 s\)/);
  const refused: Probe = { kind: "unanswered", why: "ECONNREFUSED" };
  assert.deepEqual(decide(seen(refused)), { act: "none", unansweredSince: NOON, note: "/api/health did not answer (ECONNREFUSED); asked again next time" });
  assert.equal(decide(seen(refused, { unansweredSince: NOON - MINUTE })).act, "restart", "still refused a minute later");
  const healthyAnswer = answered(figures());
  const healthy = decide(seen(healthyAnswer, { unansweredSince: NOON - MINUTE }));
  assert.deepEqual(healthy, { act: "none", unansweredSince: null, note: "healthy" });
});

test("an instance that became active less than 2 minutes ago is still starting, and is not restarted for not answering", () => {
  const refused: Probe = { kind: "unanswered", why: "ECONNREFUSED" };
  assert.equal(decide(seen(refused, { activeForMs: ACTIVE_GRACE_MS - 1000, unansweredSince: NOON - 5 * MINUTE })).act, "none");
  assert.equal(decide(seen(refused, { activeForMs: ACTIVE_GRACE_MS + 1000, unansweredSince: NOON - 5 * MINUTE })).act, "restart");
});

test("the note on an instance that is still starting is no error in the log, whatever its probe says", () => {
  const { note } = decide(seen({ kind: "unanswered", why: "connection refused" }, { activeForMs: ACTIVE_GRACE_MS - 1000 })) as NotedVerdict;
  assert.equal(shapeOf({ _SYSTEMD_USER_UNIT: "atomaut-watchdog.service" }, `watchdog: no restart: ${note}`).level, "info", note);
});

test("an instance that is not running is not restarted: a person stopped it", () => {
  const verdict = decide(seen({ kind: "unanswered", why: "ECONNREFUSED" }, { activeForMs: null, unansweredSince: NOON - 5 * MINUTE }));
  assert.deepEqual(verdict, { act: "none", unansweredSince: null, note: "the instance is not running, so there is nothing to restart" });
});

test("a restart waits while a run is still starting (its agent is not open yet), for no more than 2 minutes, so a restart keeps its runs", () => {
  const held = stuckStarting(STARTING_GRACE_MS - 10_000);
  assert.equal(held.act, "none");
  assert.match(held.act === "none" ? held.note : "", /would restart \(no-fill\), but 1 run is still starting/);
  assert.equal(stuckStarting(STARTING_GRACE_MS + 10_000).act, "restart", "a start that has taken longer than that is stuck, not starting");
});

test("the probe reads the figures and the snapshot's age from /api/health, and says why when it gets none", async () => {
  const figs = figures();
  const ok = await probeHealth(4747, 1000, { fetchImpl: (async () => Response.json({ boardSnapshotAgeMs: 2500, figures: figs }, { status: 200 })) as typeof fetch });
  assert.deepEqual(ok, { kind: "answered", health: { boardSnapshotAgeMs: 2500, figures: figs } satisfies HealthAnswer });
  const older = await probeHealth(4747, 1000, { fetchImpl: (async () => Response.json({ loop: {} }, { status: 200 })) as typeof fetch });
  assert.deepEqual(older, { kind: "answered", health: { boardSnapshotAgeMs: 0, figures: null } }, "an instance from before the figures answers, with none");
  assert.deepEqual(await probeHealth(4747, 1000, { fetchImpl: (async () => new Response("", { status: 503 })) as typeof fetch }), { kind: "unanswered", why: "it answered 503" });
  for (const status of [401, 403]) {
    assert.deepEqual(await probeHealth(4747, 1000, { fetchImpl: (async () => new Response("", { status })) as typeof fetch }), { kind: "refused", why: `it answered ${status}` }, "a refusal is an answer");
  }
  for (const bad of [{}, { ...figs, runs: { ...figs.runs, startable: "2" } }, { ...figs, fill: null }, { ...figs, uptimeMs: NaN }]) {
    const answer = await probeHealth(4747, 1000, { fetchImpl: (async () => Response.json({ boardSnapshotAgeMs: 0, figures: bad }, { status: 200 })) as typeof fetch });
    assert.deepEqual(answer, { kind: "unanswered", why: "it answered with figures the watchdog cannot read" }, `figures that are not figures are no answer: ${JSON.stringify(bad)}`);
  }
  for (const age of [undefined, "2500", null, -Infinity]) {
    const answer = await probeHealth(4747, 1000, { fetchImpl: (async () => Response.json({ boardSnapshotAgeMs: age, figures: figs }, { status: 200 })) as typeof fetch });
    assert.deepEqual(answer, { kind: "unanswered", why: "it answered figures without a readable snapshot age" }, `figures of no readable age are no answer: ${String(age)}`);
  }
  const refused = (async () => { throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }); }) as typeof fetch;
  assert.deepEqual(await probeHealth(4747, 1000, { fetchImpl: refused }), { kind: "unanswered", why: "ECONNREFUSED" });
  const slow = ((_url: unknown, init?: RequestInit) => new Promise((_done, reject) => { init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)); })) as typeof fetch;
  assert.deepEqual(await probeHealth(4747, 20, { fetchImpl: slow }), { kind: "unanswered", why: "no answer within 0 s" });
});

const stuckFor = (sinceStart: number) => judged(figures({ startable: 2, freeSlots: 1, sinceStart }), 0);
const stuckStarting = (oldestStarting: number) => judged(figures({ sinceFill: 10 * MINUTE, starting: 1, oldestStarting }), 0);
const stalledAnswer = () => answered(figures({ sinceFill: 9 * MINUTE }), 0);
const noteOf = (over: Parameters<typeof figures>[0]) => judged(figures({ startable: 0, freeSlots: 9, ...over }), 0);
const staleProbe = async (): Promise<Probe> => answered(figures({ startable: 0, freeSlots: 9, sinceStart: 15 * MINUTE, queued: 1 }), 0);

/**
 * Figures of an instance that has run an hour, with a pass 4 s ago, a run started 2 min ago, and nothing waiting to start unless a test says so.
 * @param over the figures a test sets, each left at its default when not given
 * @param over.uptimeMs how long the instance has been up, in ms
 * @param over.sinceFill ms since a fill pass last completed, or null when none has
 * @param over.sinceStart ms since a run last started, or null when none has
 * @param over.startable how many queued runs could start
 * @param over.freeSlots how many slots are free
 * @param over.starting how many runs are starting
 * @param over.oldestStarting ms the oldest starting run has been starting, or null
 * @param over.early the reason the last fill pass returned early, when it did
 * @param over.holding the reason the board holds starts on purpose, or null
 * @param over.startableFor ms a run has been startable, or null
 * @param over.queued how many runs are queued
 */
function figures(over: FigureOverrides = {}): HealthFigures {
  return {
    at: NOON, uptimeMs: over.uptimeMs ?? 60 * MINUTE,
    loop: { lastMinute: { p50Ms: 1, p99Ms: 5 }, lastHour: { p50Ms: 1, p99Ms: 9 } }, syncHolds: { lastHour: 0, holdMs: 100 },
    calls: { linear: { calls: 0, failures: 0, failuresPer100: 0 }, github: { calls: 0, failures: 0, failuresPer100: 0 }, herdr: { calls: 0, failures: 0, failuresPer100: 0 } },
    outsideCalls: { calls: 0, failures: 0, failuresPer100: 0 },
    runs: runsOf(over),
    fill: { sinceLastCompletedMs: over.noFill === true ? null : (over.sinceFill ?? 4000), lastEarlyReturn: over.early === undefined ? null : { reason: over.early, agoMs: 1000 }, held: [] },
  };
}

/**
 * The `runs` figures a test gives: each one left to its default when absent.
 * @param over the figures the test overrides
 */
function runsOf(over: FigureOverrides): HealthFigures["runs"] {
  return { sinceLastStartMs: over.noStart === true ? null : (over.sinceStart ?? 2 * MINUTE), startable: over.startable ?? 0, freeSlots: over.freeSlots ?? 2, starting: over.starting ?? 0, oldestStartingMs: over.oldestStarting ?? null, holding: over.holding ?? null,
    ...(over.noStartableFor === true && { startableForMs: undefined }), ...(over.startableFor !== undefined && { startableForMs: over.startableFor }), ...(over.queued !== undefined && { queued: over.queued }) };
}

/**
 * A watchdog run over a throwaway record: the probe answers `probes` in turn, the clock is `clock.now`, and every restart and log line is kept.
 * @param probes the answers the probe gives, in turn
 * @param options whether the instance is active, and whether its restart is refused
 * @param options.activeForMs how long the instance has been active
 * @param options.notRunning whether the instance is not running at all
 * @param options.restartFails whether the service manager refuses the restart
 */
function watchdogOver(probes: Probe[], options: WatchdogOverOptions = {}) {
  const recordPath = watchdogPath(temporaryDirectory("watchdog-"));
  const clock = { now: NOON };
  const log: string[] = [];
  const restarts: number[] = [];
  const dependencies: WatchdogDependencies = {
    now: () => clock.now, probe: async () => probes.shift() ?? { kind: "unanswered", why: "no probe" }, activeForMs: () => (options.notRunning === true ? null : (options.activeForMs ?? 60 * MINUTE)),
    restart: () => {
      if (options.restartFails) throw new Error("the service manager refused the restart: Unit not found");
      restarts.push(clock.now);
    },
    recordPath, log: (line) => { log.push(line); },
  };
  return { deps: dependencies, clock, log, restarts, recordPath, run: () => runWatchdog(dependencies) };
}

test("a stalled instance is restarted once, the restart is logged with its reason and counted in the record, and a healthy run restarts nothing", async () => {
  const stalled = answered(figures({ startable: 1, freeSlots: 1, sinceStart: 20 * MINUTE }), 0);
  const watched = watchdogOver([answered(figures()), stalled]);
  assert.equal(await actOf(watched.run), "none");
  assert.deepEqual([watched.restarts, watched.log], [[], []], "healthy: nothing restarted, nothing said");
  assert.equal(await actOf(watched.run), "restart");
  assert.deepEqual(watched.restarts, [NOON]);
  assert.match(watched.log[0], /^watchdog: restarting the instance \(no-start\): 1 queued run could start, 1 slot is free, and nothing has started for 20\.0 min\. Restart 1 in all, 1 this hour$/);
  const record = readRecord(watched.recordPath);
  assert.equal(record.count, 1);
  assert.deepEqual(record.restarts.map(({ at, reason }) => [at, reason]), [[NOON, "no-start"]]);
});

test("more than 2 restarts in an hour is said in the log as a defect for the hour; 2 are not", async () => {
  const watched = watchdogOver([stalledAnswer(), stalledAnswer(), stalledAnswer()]);
  for (const minute of [0, 10, 20]) {
    watched.clock.now = NOON + minute * MINUTE;
    await watched.run();
  }
  assert.equal(watched.restarts.length, 3);
  assert.equal(watched.log.filter((line) => line.includes("asks for a defect ticket")).length, 1, "said at the third restart, not the second");
  assert.match(watched.log[2], /Restart 3 in all, 3 this hour/);
  assert.match(watched.log[3], /3 restarts this hour, so the board asks for a defect ticket for the hour/);
});

test("a restart the service manager refuses is said as an error and not counted, and the run fails", async () => {
  const watched = watchdogOver([answered(figures({ sinceFill: 9 * MINUTE }), 0)], { restartFails: true });
  await assert.rejects(watched.run(), /Unit not found/);
  assert.match(present(watched.log.at(-1), "the last line logged by the watchdog"), /^ERROR watchdog: the restart was refused: the service manager/);
  assert.equal(readRecord(watched.recordPath).count, 0);
});

test("a hung /api/health is restarted on the run that waited 30 s for it, and a refusal is remembered between runs until the next one", async () => {
  const hung = watchdogOver([{ kind: "unanswered", why: "no answer within 30 s" }]);
  let calls = 0;
  const waited = await runWatchdog({ ...hung.deps, now: () => NOON + (calls++ === 0 ? 0 : NO_ANSWER_MS) });
  assert.equal(waited.act, "restart");
  const refused = watchdogOver([{ kind: "unanswered", why: "ECONNREFUSED" }, { kind: "unanswered", why: "ECONNREFUSED" }]);
  assert.equal(await actOf(refused.run), "none");
  assert.equal(readRecord(refused.recordPath).unansweredSince, NOON, "the first refusal is on record");
  refused.clock.now = NOON + MINUTE;
  assert.equal(await actOf(refused.run), "restart", "refused a minute later too");
  assert.equal(readRecord(refused.recordPath).unansweredSince, null, "a restart ends the run of failures");
});

test("a record that cannot be read is set aside, not written over: it is said as an error, kept beside itself, and the restart still happens on a record of its own", async () => {
  const watched = watchdogOver([answered(figures({ sinceFill: 9 * MINUTE }), 0)]);
  mkdirSync(dirname(watched.recordPath), { recursive: true });
  writeFileSync(watched.recordPath, "{ not json");
  assert.equal(await actOf(watched.run), "restart");
  assert.match(watched.log[0], /^ERROR watchdog: .*; it is kept as .*watchdog\.json\.unreadable-2026-10-27T12-00-00-000Z, and restarts are counted from none$/);
  const kept = readdirSync(dirname(watched.recordPath)).filter((name) => name.includes(".unreadable-"));
  assert.equal(kept.length, 1, "what the file held is kept");
  const keptPath = join(dirname(watched.recordPath), kept[0]);
  assert.equal(readFileSync(keptPath, "utf8"), "{ not json");
  assert.equal(readRecord(watched.recordPath).count, 1);
});

test("the record's path is in the board's tickets folder", () => {
  assert.equal(watchdogPath("/state"), join("/state", "tickets", "watchdog.json"));
});

test("the watchdog asks /api/health with the board's key, and a live instance that refuses it is not restarted (A11-377)", async () => {
  let sent: string | null = null;
  const reading = (async (_url: string, init?: RequestInit) => {
    sent = new Headers(init?.headers).get("x-ticket-token");
    return Response.json({ boardSnapshotAgeMs: 0, figures: null }, { status: 200 });
  }) as typeof fetch;
  await probeHealth(4747, 1000, { fetchImpl: reading, key: "k3y" });
  assert.equal(sent, "k3y");
  const refused: Probe = { kind: "refused", why: "it answered 401" };
  const verdict = decide(seen(refused, { unansweredSince: NOON - 10 * MINUTE }));
  assert.equal(verdict.act, "none", "a refusal, however long, is no restart");
  assert.match(verdict.act === "none" ? verdict.note : "", /refused the watchdog \(it answered 401\)/);
});

/** A host whose memory stalls `some` percent, the run HEY-114 the largest. */
const sampleAt = (some: number) => loneHost({ totalBytes: 30 * GB, availableBytes: 3 * GB, swapTotalBytes: 8 * GB, swapFreeBytes: 7.9 * GB, memorySome: some,
  run: { unit: "agent-org-run-HEY_114", bytes: 6.2 * GB } }).seams;

test("HEY-143: under pressure the watchdog logs the state and the largest run each minute, and once when the host is calm again", async () => {
  const watched = watchdogOver(Array.from({ length: 6 }, () => answered(figures())));
  const record = watched.recordPath;
  for (const some of [0, 12, 4, 0, 0]) await runWatchdog({ ...watched.deps, seams: sampleAt(some) });
  assert.deepEqual(watched.log, [
    "watchdog: the host is under pressure (memory some 12.0%); 3.0 of 30.0 GB free, swap 0.1 of 8.0 GB; largest run HEY-114 (6.2 GB)",
    "watchdog: the host is calm again",
  ]);
  assert.equal(readRecord(record).count, 0, "nothing is restarted or counted for memory");
});

test("HEY-143: a sample the watchdog cannot take says nothing and leaves its verdict", async () => {
  const watched = watchdogOver([answered(figures()), answered(figures())]);
  const unread = { ...sampleAt(12), meminfo: async () => { throw new Error("no meminfo"); } };
  assert.equal(await actOf(() => runWatchdog({ ...watched.deps, seams: unread })), "none");
  assert.equal(await actOf(() => runWatchdog({ ...watched.deps, seams: { ...unread, cores: () => { throw new Error("boom"); } } })), "none");
  assert.deepEqual(watched.log, []);
});

for (const { share, lines, isMarked } of [{ share: 0.3, lines: ["watchdog: the host is calm again"], isMarked: false }, { share: 0.9, lines: [], isMarked: true }]) {
  test(`HEY-605: after pressure, a load made by one held run with ${share * 100}% of the processors in use ${isMarked ? "keeps the marker" : "is said calm once"}`, async () => {
    const watched = watchdogOver(Array.from({ length: 3 }, () => answered(figures())));
    await runWatchdog({ ...watched.deps, seams: sampleAt(12) });
    watched.log.length = 0;
    const held = confinedHost(share);
    for (let minute = 0; minute < 2; minute += 1) await runWatchdog({ ...watched.deps, seams: held.fresh(), pause: async () => {} });
    assert.deepEqual(watched.log, lines);
    assert.equal(existsSync(pressureMarkerPath(watched.recordPath)), isMarked);
  });
}

test("HEY-49: the limits are unchanged: 10 minutes to start, 5 to fill, 30 s to answer", () => {
  assert.deepEqual([NO_START_MS, NO_FILL_MS, NO_ANSWER_MS], [600_000, 300_000, 30_000]);
});

test("HEY-49: a queued run that became startable 30 s ago is not restarted, though nothing has started for 15.5 min (the 2026-10-30 09:05 restart was false)", () => {
  const verdict = judged(figures({ startable: 1, freeSlots: 9, sinceStart: 15.5 * MINUTE, startableFor: 30_000, queued: 1 }), 0);
  assert.equal(verdict.act, "none");
});

test("HEY-49: a board whose only queued run waits on a blocker is not restarted, and the watchdog says why", () => {
  const verdict = judged(figures({ startable: 0, freeSlots: 9, sinceStart: 15 * MINUTE, noStartableFor: true, queued: 1 }), 0);
  assert.equal(verdict.act, "none");
  assert.match(verdict.act === "none" ? verdict.note : "", /^would not restart \(no-start\): 1 queued run waits and none could start .*, 9 slots are free, and nothing has started for 15\.0 min$/);
});

test("HEY-49: an empty queue, a young instance and a short wait stay silent", () => {
  const healthy = { act: "none", unansweredSince: null, note: "healthy" };
  assert.deepEqual(noteOf({ sinceStart: 15 * MINUTE, queued: 0 }), healthy, "nothing queued");
  assert.deepEqual(noteOf({ sinceStart: 5 * MINUTE, queued: 1 }), healthy, "a short wait");
  assert.deepEqual(noteOf({ sinceStart: 15 * MINUTE, uptimeMs: 4 * MINUTE, queued: 1 }), healthy, "an instance younger than the limit");
});

test("HEY-49: a run startable for 10.5 min with nothing started in that time restarts the board, and the detail says how long it has been startable", () => {
  const verdict = judged(figures({ startable: 1, freeSlots: 2, sinceStart: 10.5 * MINUTE, startableFor: 10.5 * MINUTE, queued: 1 }), 0);
  assert.equal(reasonOf(verdict), "no-start");
  assert.match(detailOf(verdict), /^1 queued run has been startable for 10\.5 min, 2 slots are free, and nothing has started for 10\.5 min$/);
});

test("HEY-49: a run startable for 9 min is not restarted, though nothing started for 30; a start ends the stall even while others stay startable", () => {
  assert.equal(judged(figures({ startable: 1, freeSlots: 2, sinceStart: 30 * MINUTE, startableFor: 9 * MINUTE }), 0).act, "none");
  assert.equal(judged(figures({ startable: 2, freeSlots: 2, sinceStart: 3 * MINUTE, startableFor: 30 * MINUTE }), 0).act, "none");
});

test("HEY-49: the snapshot's age counts in the time a run has been startable", () => {
  const verdict = judged(figures({ startable: 1, freeSlots: 2, sinceStart: 15 * MINUTE, startableFor: 9 * MINUTE }), 2 * MINUTE);
  assert.match(detailOf(verdict), /startable for 11\.0 min/);
});

test("HEY-49: noStartForMs is null with nothing startable or no free slot, and falls back to the time since a start for an instance that sends no startableForMs", () => {
  const base = figures({ startable: 1, freeSlots: 2, sinceStart: 12 * MINUTE }).runs;
  assert.equal(noStartForMs(base), 12 * MINUTE, "an older instance: the time since the last start");
  assert.equal(noStartForMs({ ...base, startableForMs: 4 * MINUTE }), 4 * MINUTE);
  assert.equal(noStartForMs({ ...base, startableForMs: 20 * MINUTE }, 6 * MINUTE), 6 * MINUTE, "uptime caps it");
  assert.equal(noStartForMs({ ...base, startable: 0 }), null);
  assert.equal(noStartForMs({ ...base, freeSlots: 0 }), null);
});

test("HEY-49: runWatchdog logs why it left a board with a waiting queue alone, and restarts nothing", async () => {
  const lines: string[] = [];
  let restarts = 0;
  const directory = temporaryDirectory("watchdog-wait");
  const verdict = await runWatchdog({ now: () => NOON, probe: staleProbe, activeForMs: () => 60 * MINUTE, restart: () => { restarts += 1; }, recordPath: watchdogPath(directory), log: (line) => { lines.push(line); } });
  assert.equal(verdict.act, "none");
  assert.equal(restarts, 0);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^watchdog: no restart: would not restart \(no-start\): 1 queued run waits and none could start/);
});

test("HEY-49: figures whose startableForMs or queued is not a number are not an answer, so they cannot hold back a restart", async () => {
  const figs = figures({ startable: 1, freeSlots: 1 });
  for (const runs of [{ ...figs.runs, startableForMs: "10" }, { ...figs.runs, queued: "1" }]) {
    const probe = await probeHealth(1, 1000, { fetchImpl: (async () => Response.json({ boardSnapshotAgeMs: 0, figures: { ...figs, runs } })) as typeof fetch });
    assert.equal(probe.kind, "unanswered", JSON.stringify(runs));
  }
  const probe = await probeHealth(1, 1000, { fetchImpl: (async () => Response.json({ boardSnapshotAgeMs: 0, figures: { ...figs, runs: { ...figs.runs, startableForMs: null, queued: 1 } } })) as typeof fetch });
  assert.equal(probe.kind, "answered");
  assert.equal(probe.kind === "answered" && "startableForMs" in (probe.health.figures?.runs ?? {}), false, "a null an earlier release wrote reads as left out");
});

test("HEY-374: a settings refusal is one line and exit 2, which launchd does not restart", async () => {
  const said: string[] = [];
  const status = await main([], { readSettings: () => { throw new TicketSettingsRefusal("clones", "it is empty"); }, err: (line) => { said.push(line); } });
  assert.equal(status, 2);
  assert.equal(said.length, 1);
  assert.match(said[0], /^atomaut ticket:watchdog: .*clones.*it is empty/);
});
