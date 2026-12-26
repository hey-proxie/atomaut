// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the clock, the serve check and the host's reads are injected; the pool is driven over fakes and nothing is read of the machine
/**
 * Refused serves are asked again every fifth check (pool-exposure.ts), so the pass that finds them back is that far on.
 */
import { test } from "node:test";
import { poolFixture } from "../pool/pool-fixture.ts";
import { captureStderr } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import { chmodSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { firstLogTime, hangDifference, HOST_ALERTS_EVERY_MS, prefixOf, softLockupInJournal, TMP_ENTRY_LIMIT, liveHostAlertReads, TMP_WRITERS_NAMED, TMP_WRITERS_WINDOW_MS, topPrefixes, withinMs, temporaryWritersIn } from "./host-alerts.ts";
import type { HostReads } from "../../host/hang-settings.types.ts";
import type { HostAlertReads, HostFixture, WatchedOptions, HostAnswer, PoolWithAlerts } from "./host-alerts.types.ts";
import { TMP_READINGS_FILE } from "./temporary-entry-readings.ts";
import assert from "node:assert/strict";

const T0 = Date.UTC(2026, 9, 25, 16, 0, 0);
const LOCKUP_AT = Date.UTC(2026, 9, 25, 15, 20, 0);
const HANG_DIFFERS = "kernel.softlockup_panic is 1 now, wanted 0. The chairman applies the text host-kernel.ts holds.";


/** A pool over a clock the test moves, whose host reads and serve check answer what `host` holds now, `over` being how it starts. A false `withReads` is a pool made without host reads, as every other test makes one; a `withoutUnitPrefix` is a project with no units, so the /tmp alert names no job. */
function watched({ withReads = true, withoutUnitPrefix = false, ...over }: WatchedOptions = {}) {
  let clock = T0;
  const host: HostFixture = { tmp: 100, writers: [], writersSince: [], lockup: undefined, hang: undefined, failing: new Set(), hanging: new Set(), gate: null, asked: 0, serves: [], checkouts: [], ...over };
  const read = <T>(name: string, answer: HostAnswer<T>) => async () => { host.asked += 1; if (host.failing.has(name)) throw new Error(`${name} refused`); if (host.hanging.has(name)) await new Promise<never>(() => {}); if (host.gate !== null) await host.gate; return answer(); };
  const reads: HostAlertReads = { unitPrefix: withoutUnitPrefix ? undefined : "atomaut-", tmpEntries: read("tmp", () => host.tmp), tmpWriters: (since) => read("writers", () => { host.writersSince.push(since); return host.writers; })(), softLockupAt: read("lockup", () => host.lockup), hangSettings: () => { if (host.failing.has("hang")) throw new Error("hang refused"); return host.hang; }, projectCheckouts: read("checkouts", () => host.checkouts) };
  const made = poolFixture({ keys: [], now: () => clock });
  const pool = made.restart({ hostReadMs: 20, serveCheck: async () => host.serves, ...(withReads ? { hostAlertReads: reads } : {}) });
  const historyFile = join(made.settings.stateDir, TMP_READINGS_FILE);
  const history = (): unknown[] => (existsSync(historyFile) ? readFileSync(historyFile, "utf8").trim().split("\n").map((line) => JSON.parse(line) as unknown) : []);
  return { host, pool, history, advance: async (ms: number) => { clock += ms; await pool.tick(); await pool.hostAlertsSettled(); } };
}

const ids = (pool: PoolWithAlerts): string[] => pool.hostAlerts().map(({ id }) => id);

test("A11-279: a /tmp over the limit is an alert with its count, and /tmp at the limit is not", async () => {
  const run = watched({ tmp: TMP_ENTRY_LIMIT });
  await run.advance(0);
  assert.deepEqual(run.pool.hostAlerts(), [], "1,000 entries is the limit, not over it");
  run.host.tmp = 19_960;
  await run.advance(HOST_ALERTS_EVERY_MS);
  const [alert, ...rest] = run.pool.hostAlerts();
  assert.deepEqual(rest, []);
  assert.equal(alert.id, "tmp-entries");
  assert.match(alert.sentence, /^\/tmp holds 19,960 entries, over the 1,000 it should stay under\./);
  assert.equal(alert.since, T0 + HOST_ALERTS_EVERY_MS, "it began when the board first saw it");
});

test("A11-348: the /tmp alert names the pruning job, and says what it removes, and stops when the count is back under the limit", async () => {
  const run = watched({ tmp: 1_738 });
  await run.advance(0);
  assert.match(run.pool.hostAlerts()[0].sentence, / atomaut-tmp-prune\.timer removes the entries of the agent user that nothing has written for 24 hours and no running process holds;/);
  run.host.tmp = TMP_ENTRY_LIMIT - 1;
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.deepEqual(run.pool.hostAlerts(), [], "back under 1,000, the note stops");
});

test("HEY-35: the live reads name the job under the primary project's own unit prefix, the one the install writes the timer under", () => {
  const root = temporaryDirectory("host-alerts-prefix-");
  const settings = join(root, "settings");
  mkdirSync(join(settings, ".agent-org"), { recursive: true });
  writeFileSync(join(settings, ".agent-org/project.json"), JSON.stringify({ units: { prefix: "widgets-" } }));
  const hostFile = (host: object): string => {
    writeFileSync(join(root, "host.json"), JSON.stringify(host));
    return join(root, "host.json");
  };
  const projects = [{ id: "widgets", checkout: join(root, "checkout"), settings }];
  assert.equal(liveHostAlertReads(hostFile({ primary: "widgets", projects })).unitPrefix, "widgets-");
  assert.equal(liveHostAlertReads(hostFile({ clones: {} })).unitPrefix, undefined, "a ticket-only host has no project, so no job to name");
  assert.equal(liveHostAlertReads(join(root, "no-such-host.json")).unitPrefix, undefined, "a host file that cannot be read does not stop the board");
});

test("HEY-35: a board with no unit prefix says /tmp is over its limit and names no job", async () => {
  const run = watched({ tmp: 1_738, withoutUnitPrefix: true });
  await run.advance(0);
  assert.doesNotMatch(run.pool.hostAlerts()[0].sentence, /tmp-prune/);
});

test("A11-279: an alert keeps the time it began while its condition holds, and clears with it; a later return begins again", async () => {
  const run = watched({ tmp: 5_000 });
  await run.advance(0);
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.equal(run.pool.hostAlerts()[0].since, T0, "a second look does not move the time it began");
  run.host.tmp = 200;
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.deepEqual(run.pool.hostAlerts(), [], "the alert clears itself");
  run.host.tmp = 5_000;
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.equal(run.pool.hostAlerts()[0].since, T0 + 3 * HOST_ALERTS_EVERY_MS, "back again, it began again");
});

test("A11-279: a soft lockup this boot is an alert that began when the kernel logged it, not when the board looked", async () => {
  const run = watched({ lockup: LOCKUP_AT });
  await run.advance(0);
  const [alert] = run.pool.hostAlerts();
  assert.equal(alert.id, "soft-lockup");
  assert.equal(alert.since, LOCKUP_AT);
  assert.match(alert.sentence, /^The kernel logged a soft lockup this boot\b.*The host is not rebooted for one/);
  run.host.lockup = undefined;
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.deepEqual(run.pool.hostAlerts(), [], "a new boot has none in its log");
});

test("A11-279: hang settings that differ from the text host-kernel.ts holds are an alert that says what differs, and it clears when they match", async () => {
  const run = watched({ hang: HANG_DIFFERS });
  await run.advance(0);
  assert.deepEqual(run.pool.hostAlerts().map(({ id, sentence }) => [id, sentence]), [["hang-settings", HANG_DIFFERS]]);
  run.host.hang = undefined;
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.deepEqual(run.pool.hostAlerts(), []);
});

test("A11-279: a serve the board could not put back and a port another entry holds are alerts, and each clears in the pass its serve is present", async () => {
  const run = watched({ serves: [{ service: "ui", state: "refused", port: 9443, why: "Tailscale is Stopped, not Running" }, { service: "terminal", state: "foreign", port: 9444, why: "port 9444 already serves http://127.0.0.1:9999 on the tailnet" }] });
  await run.advance(0);
  assert.deepEqual(run.pool.hostAlerts().map(({ id, sentence }) => [id, sentence]), [
    ["serve:ui", "The board serve on port 9443 is not in place, and the board could not put it back: Tailscale is Stopped, not Running. Terminal links stop working until it is."],
    ["serve:terminal", "The terminal serve on port 9444 is held by another entry, which the board leaves alone: port 9444 already serves http://127.0.0.1:9999 on the tailnet."],
  ]);
  run.host.serves = [{ service: "ui", state: "reapplied", port: 9443 }, { service: "terminal", state: "present", port: 9444 }];
  await run.advance(25_000 * 5);
  assert.deepEqual(run.pool.hostAlerts(), [], "cleared in the pass that found the serves in place");
});

test("A11-279: the host is read once a minute and not on each tick", async () => {
  const run = watched();
  await run.advance(0);
  const first = run.host.asked;
  assert.equal(first, 3, "the /tmp listing, the kernel log and the project checkouts are asked; the hang settings are a plain read");
  await run.advance(HOST_ALERTS_EVERY_MS - 1);
  assert.equal(run.host.asked, first, "a wake just after a read asks nothing again");
  await run.advance(1);
  assert.equal(run.host.asked, 2 * first);
});

test("A11-279: a read that fails keeps the last answer, so a failing journalctl neither raises nor clears the lockup alert", async () => {
  const run = watched({ lockup: LOCKUP_AT, tmp: 5_000 });
  await run.advance(0);
  run.host.failing = new Set(["lockup", "tmp", "hang"]);
  run.host.lockup = undefined;
  run.host.tmp = 10;
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.deepEqual(ids(run.pool), ["tmp-entries", "soft-lockup"], "what was last read still stands, since an unread host is not a well one");
});

test("one failed read of the host is logged as information, the second in a row as an error, and an answer starts the count again", async () => {
  const run = watched();
  const loggedAfter = async (failing: string[]) => {
    run.host.failing = new Set(failing);
    const lines = await captureStderr(() => run.advance(HOST_ALERTS_EVERY_MS));
    return lines.join("\n").split("\n").filter((line) => line.includes("kernel log could not be read"));
  };
  const [first, ...more] = await loggedAfter(["lockup"]);
  assert.match(first, /keeps the last answer: lockup refused level=info$/);
  assert.deepEqual(more, []);
  assert.deepEqual(await loggedAfter([]), [], "an answer is not logged");
  const [again] = await loggedAfter(["lockup"]);
  assert.match(again, / level=info$/, "after an answer a failure is the first again");
  const [second] = await loggedAfter(["lockup"]);
  assert.match(second, /keeps the last answer: lockup refused \(2 times in a row\)$/);
  assert.deepEqual(await loggedAfter(["lockup"]), [], "a read that goes on failing is not logged at every pass");
});

test("A11-279: a read that fails before it has ever answered raises nothing", async () => {
  const run = watched({ failing: new Set(["lockup", "tmp", "hang"]), lockup: LOCKUP_AT, tmp: 5_000, hang: "differs" });
  await run.advance(0);
  assert.deepEqual(run.pool.hostAlerts(), []);
});

test("A11-279: a pool made without host reads shows the exposure's alerts alone and reads nothing", async () => {
  const run = watched({ withReads: false, tmp: 5_000, lockup: LOCKUP_AT, serves: [{ service: "ui", state: "refused", port: 9443, why: "no" }] });
  await run.advance(0);
  assert.deepEqual(ids(run.pool), ["serve:ui"]);
  assert.equal(run.host.asked, 0);
  assert.deepEqual(run.history(), [], "nothing read, so nothing kept of /tmp");
});

test("A11-279: firstLogTime reads the first line's time out of journalctl's short-unix output, in ms", () => {
  assert.equal(firstLogTime("1792941622.123456 agents kernel: watchdog: BUG: soft lockup - CPU#8 stuck for 26s! [ioq-2:717575]\n1792941700.5 agents kernel: watchdog: BUG: soft lockup - CPU#8 stuck for 22s!\n"), 1792941622123);
  assert.equal(firstLogTime(""), undefined);
  assert.equal(firstLogTime("-- No entries --\n"), undefined);
});

/** An environment whose PATH holds a stand-in for `journalctl` alone: a script that prints `stdout`, then `stderr`, and exits with `code`. */
function journalctl(stdout: string, code: number, stderr = ""): NodeJS.ProcessEnv {
  const directory = temporaryDirectory("host-alerts-journal-");
  const path = join(directory, "journalctl");
  writeFileSync(path, `#!/bin/sh\nprintf '%s' '${stdout}'\nprintf '%s' '${stderr}' >&2\nexit ${code}\n`);
  chmodSync(path, 0o755);
  return { ...process.env, PATH: `${directory}:/usr/bin:/bin` };
}

test("A11-279: the kernel log read answers the first soft lockup's time, none when journalctl finds no line, and an error when it fails", async () => {
  assert.equal(await softLockupInJournal(journalctl("1792941622.5 agents kernel: watchdog: BUG: soft lockup - CPU#8 stuck for 26s!\n", 0)), 1792941622500);
  assert.equal(await softLockupInJournal(journalctl("", 1)), undefined, "journalctl exits 1 with nothing printed when no entry matches");
  await assert.rejects(softLockupInJournal(journalctl("", 1, "Failed to open journal")), "an exit 1 that says something is a failure, not 'none'");
  await assert.rejects(softLockupInJournal(journalctl("", 2)));
  await assert.rejects(softLockupInJournal({ ...process.env, PATH: temporaryDirectory("host-alerts-none-") }), "no journalctl on the PATH is an error");
});

test("A11-279: a read of the host that does not answer is given up on, so the tick does not wait for a stalled listing; its alert keeps the last answer", async () => {
  const run = watched({ tmp: 5_000 });
  await run.advance(0);
  run.host.hanging = new Set(["tmp", "lockup"]);
  run.host.lockup = LOCKUP_AT;
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.deepEqual(ids(run.pool), ["tmp-entries"], "the pass ended, the listing kept its last answer, and the hung kernel-log read raised nothing");
  await assert.rejects(withinMs(() => new Promise<never>(() => {}), 10, "a read"), /a read did not answer in 10 ms/);
  assert.equal(await withinMs(() => 7, 10, "a read"), 7);
});

/** The reads of a host whose hang file holds `file` (null: there is none) and whose live values are `live`. */
function hangHost(file: string | null, live: string): HostReads {
  return { readFile: (path) => { if (path.startsWith("/proc/")) return live; if (file === null) throw Object.assign(new Error("no such file"), { code: "ENOENT" }); return file; }, listDir: () => [] };
}
const WANTED = "kernel.softlockup_panic = 0\nkernel.panic_on_rcu_stall = 1\nkernel.panic_on_oops = 1\nkernel.panic = 10\n";

test("A11-279: the hang settings alert says what differs on a host that has the file, and is silent on one that has none (a laptop, a CI runner)", () => {
  const hungHost = hangHost(WANTED.replace("softlockup_panic = 0", "softlockup_panic = 1"), "0");
  assert.match(hangDifference(hungHost) ?? "", /softlockup_panic = 1, wanted 0/);
  assert.equal(hangDifference(hangHost(null, "1")), undefined, "no file: not set up for it, so not drifted");
});

test("A11-279: the tick does not wait for the host's reads: a slow listing of /tmp leaves the pass to run on, and the alert appears when the read answers", async () => {
  const gate = Promise.withResolvers<void>();
  const run = watched({ tmp: 5_000, gate: gate.promise });
  await run.pool.tick();
  assert.deepEqual(run.pool.hostAlerts(), [], "the pass ended with the read still out");
  assert.ok(run.host.asked > 0, "and the read was started");
  const asked = run.host.asked;
  await run.pool.tick();
  assert.equal(run.host.asked, asked, "a read is not started again while one is out");
  gate.resolve();
  await run.pool.hostAlertsSettled();
  assert.deepEqual(ids(run.pool), ["tmp-entries"]);
});

test("A11-303: a /tmp over the limit names the prefixes of the entries modified in the last hour, most first, asked for the hour before the board's clock", async () => {
  const run = watched({ tmp: 10_689, writers: [{ prefix: "ae-pw-*", count: 212 }, { prefix: "tmp.*", count: 130 }, { prefix: "a11-*", count: 1_040 }] });
  await run.advance(0);
  assert.deepEqual(run.host.writersSince, [T0 - TMP_WRITERS_WINDOW_MS], "the hour is the board's clock, not the machine's");
  assert.equal(run.pool.hostAlerts()[0].sentence, "/tmp holds 10,689 entries, over the 1,000 it should stay under. Listing a directory that size stalled the host's kernel on 2026-10-25."
    + " atomaut-tmp-prune.timer removes the entries of the agent user that nothing has written for 24 hours and no running process holds; if the count stays up, read `journalctl --user -u atomaut-tmp-prune.service`."
    + " Entries modified in the last hour start with ae-pw-* (212), tmp.* (130), a11-* (1,040).", "named in the order the read gave them, with the count of each");
});

test("A11-303: nothing modified in the last hour says the pile is old, and who is writing is not asked while /tmp is under its limit", async () => {
  const run = watched({ tmp: 10_689, writers: [] });
  await run.advance(0);
  assert.match(run.pool.hostAlerts()[0].sentence, /Nothing in it was modified in the last hour: it is all old\.$/);
  const under = watched({ tmp: TMP_ENTRY_LIMIT, writers: [{ prefix: "x-*", count: 1 }] });
  await under.advance(0);
  assert.deepEqual([under.host.writersSince, under.pool.hostAlerts()], [[], []], "a directory under its limit is not listed again entry by entry");
});

test("A11-303: a read of the writers that fails leaves the alert it had, without the names; and a host that cannot name them still raises the count", async () => {
  const run = watched({ tmp: 10_689, writers: [{ prefix: "ae-*", count: 5 }] });
  run.host.failing.add("writers");
  await run.advance(0);
  assert.equal(run.pool.hostAlerts()[0].sentence, "/tmp holds 10,689 entries, over the 1,000 it should stay under. Listing a directory that size stalled the host's kernel on 2026-10-25. atomaut-tmp-prune.timer removes the entries of the agent user that nothing has written for 24 hours and no running process holds; if the count stays up, read `journalctl --user -u atomaut-tmp-prune.service`.");
  run.host.failing.delete("writers");
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.match(run.pool.hostAlerts()[0].sentence, / start with ae-\* \(5\)\.$/, "and names them the next time it can");
  run.host.tmp = 200;
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.deepEqual(run.pool.hostAlerts(), []);
});

test("A11-303: prefixOf keeps the words a name starts with and drops the random tail, so one source is one prefix", () => {
  const cases: [string, string][] = [
    ["ae-pw-Xk3j2L", "ae-pw-*"], ["ae-tar-9f3a2c", "ae-tar-*"], ["tmp.Xk3j2L", "tmp.*"], ["a11-290-mutation-base", "a11-*"], ["pr-review-verdict-abc123", "pr-review-verdict-*"],
    ["v8-compile-cache-1000", "v8-compile-cache-*"], ["rv2-1554-corpus.mjs.orig", "rv2-*"], ["20261026T210000Z-12", "(other)"], ["plain", "(other)"], ["averyveryverylongword-x", "(other)"],
  ];
  assert.deepEqual(cases.map(([name]) => prefixOf(name)), cases.map(([, prefix]) => prefix));
});

test("A11-303: topPrefixes counts a prefix once for every name that carries it and keeps the most, most first and by name among equals", () => {
  const names = [...Array.from({ length: 4 }, (_, at) => `ae-pw-${at}x`), "tmp.a", "tmp.b", "b-q", "a-q", ...Array.from({ length: TMP_WRITERS_NAMED + 3 }, (_, at) => `fam${at}-1`)];
  const top = topPrefixes(names);
  assert.deepEqual(top.slice(0, 3), [{ prefix: "ae-pw-*", count: 4 }, { prefix: "tmp.*", count: 2 }, { prefix: "a-*", count: 1 }]);
  assert.equal(top.length, TMP_WRITERS_NAMED, "no more than the alert names");
});

test("A11-303: tmpWritersIn reads a real directory: the entries modified since the time given, by prefix, and none that are older", async () => {
  const root = temporaryDirectory("host-alerts-writers-");
  const since = Date.now() - TMP_WRITERS_WINDOW_MS;
  const stamp = (path: string, at: number): void => { utimesSync(path, new Date(at), new Date(at)); };
  for (const name of ["ae-pw-aaa111", "ae-pw-bbb222", "tmp.ccc333"]) { writeFileSync(join(root, name), ""); stamp(join(root, name), since + 60_000); }
  mkdirSync(join(root, "ae-tar-ddd444"));
  stamp(join(root, "ae-tar-ddd444"), since + 1);
  for (const name of ["ae-pw-old111", "a11-290-old222"]) { writeFileSync(join(root, name), ""); stamp(join(root, name), since - 60_000); }
  assert.deepEqual(await temporaryWritersIn(root, since), [{ prefix: "ae-pw-*", count: 2 }, { prefix: "ae-tar-*", count: 1 }, { prefix: "tmp.*", count: 1 }]);
  assert.deepEqual(await temporaryWritersIn(root, Date.now() + 60_000), [], "nothing is newer than the future");
});

test("HEY-45: the history does not depend on tmp-prune.service: the board's own read adds a line with its count, under the limit too, and raises no alert", async () => {
  const run = watched({ tmp: 38 });
  await run.advance(0);
  run.host.tmp = 233;
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.deepEqual(run.history(), [{ at: new Date(T0).toISOString(), count: 38 }, { at: new Date(T0 + HOST_ALERTS_EVERY_MS).toISOString(), count: 233 }]);
  assert.deepEqual(run.pool.hostAlerts(), []);
});

test("HEY-45: a /tmp that cannot be listed adds a line that says why and holds no count, while the alert keeps its last answer", async () => {
  const run = watched({ tmp: 5_000 });
  await run.advance(0);
  run.host.failing.add("tmp");
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.deepEqual(run.history()[1], { at: new Date(T0 + HOST_ALERTS_EVERY_MS).toISOString(), count: null, error: "tmp refused" });
  assert.deepEqual(ids(run.pool), ["tmp-entries"]);
});

test("HEY-45: a listing of /tmp that does not answer is kept as a failed read, not as the last count", async () => {
  const run = watched({ tmp: 38 });
  await run.advance(0);
  run.host.hanging.add("tmp");
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.deepEqual(run.history()[1], { at: new Date(T0 + HOST_ALERTS_EVERY_MS).toISOString(), count: null, error: "the host's /tmp listing did not answer in 20 ms" });
});

test("HEY-247: a project checkout that is behind is a host alert named for its project, from when the board first saw it, and it clears when the checkout has moved", async () => {
  const sentence = "The project checkout /srv/a11y-witness (a11ign) is 18 commits behind origin/main, the oldest from 26 h ago, so the board may be reading an old declaration.";
  const run = watched({ checkouts: [{ id: "a11ign", sentence }] });
  await run.advance(0);
  assert.deepEqual(run.pool.hostAlerts(), [{ id: "project-checkout:a11ign", sentence, since: T0 }]);
  run.host.checkouts = [];
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.deepEqual(run.pool.hostAlerts(), [], "the checkout has moved");
});

test("HEY-247: a read of the project checkouts that fails keeps the last answer and does not hide the other alerts", async () => {
  const run = watched({ checkouts: [{ id: "a11ign", sentence: "behind" }], tmp: 5_000 });
  await run.advance(0);
  run.host.failing.add("checkouts");
  await run.advance(HOST_ALERTS_EVERY_MS);
  assert.deepEqual(ids(run.pool), ["tmp-entries", "project-checkout:a11ign"]);
});

test("HEY-247: the live reads take the project checkouts of the host file", async () => {
  const root = temporaryDirectory("host-alerts-checkouts-");
  mkdirSync(join(root, "checkout"), { recursive: true });
  writeFileSync(join(root, "host.json"), JSON.stringify({ primary: "widgets", projects: [{ id: "widgets", checkout: join(root, "checkout") }] }));
  assert.deepEqual(await liveHostAlertReads(join(root, "host.json")).projectCheckouts?.(), [], "a checkout that is not a repository says nothing");
});
