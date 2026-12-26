// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is the fake, the writer queue is the real pure one in memory, the tracker is a stub and the state directory is temporary
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_ATTEMPTS, RETRY_MS, SLOW_RETRY_MS } from "../sweep.ts";
import type { TicketRequest } from "../request.types.ts";
import { runningToolVersion } from "../../../install/tool-copy/tool-versions.ts";
import type { Entry } from "../filed.types.ts";
import { board, REPO } from "./board-fixture.ts";
import type { Overrides } from "./board-fixture.types.ts";
import type { FailedEntryOptions } from "./retirement-and-releases.types.ts";
import { compareCodeUnits } from "../../../lib/code-unit-order.ts";

/**
 * A request whose runs made no ticket: `attempts` of them, the last `ago` ms before the rig's first sweep, recorded by `release` (none: an entry with no release).
 * @param given the entry's attempts, when its last run ended, and the release it failed in
 * @param given.attempts how many runs made no ticket
 * @param given.ago how long before the rig's first sweep the last run ended, in ms
 * @param given.release the release the runs failed in, when one is recorded
 */
const failedEntry = ({ attempts = MAX_ATTEMPTS, ago = 0, release }: FailedEntryOptions = {}): Entry =>
  ({ state: "failed", attempts, at: 1_700_000_000_000 - ago, reason: "No team is known", ...(release === undefined ? {} : { release }) });
const TEN_MINUTES = 10 * 60 * 1000;
const retiredLine = (key: string): string => `dependency updates: ${key} retired: its pull request is no longer open`;

test("a failed major whose pull request merged is dropped", async () => {
  const rig = board();
  const { url } = rig.major({ number: 23, title: "deps: bump eslint from 9.0.0 to 10.0.0", body: "", headRefName: "dependabot/npm_and_yarn/eslint-10.0.0" });
  rig.host.pullAt(url)!.state = "merged";
  rig.holds({ "o/r:eslint@10": failedEntry({ attempts: 1 }) });
  await rig.sweep();
  assert.deepEqual(rig.state().tickets, {});
  assert.equal(rig.writers().length, 0);
  assert.deepEqual(rig.logs.filter((line) => line.includes("retired")), [retiredLine("o/r:eslint@10")]);
});

test("a failed red group whose pull request closed is dropped", async () => {
  const rig = board();
  rig.host.pullAt(rig.group(5725).url)!.state = "closed";
  rig.holds({ "o/r#5725@head-5725": failedEntry() });
  await rig.sweep();
  assert.deepEqual(rig.state().tickets, {});
});

test("HEY-27: a failed entry is kept while its pull request is open, and a red group's is dropped once the pull request is at another head", async () => {
  const rig = board({ release: "v1.0.0" });
  rig.major({ number: 9 });
  rig.group(7);
  rig.group(8);
  const kept = { "o/r:@x/y@2": failedEntry({ release: "v1.0.0" }), "o/r#7@head-7": failedEntry({ release: "v1.0.0" }) };
  rig.holds({ ...kept, "o/r#8@an-older-head": failedEntry({ release: "v1.0.0" }), "o/r:@x/y@1": failedEntry() });
  await rig.sweep();
  assert.deepEqual(rig.state().tickets, kept);
});

test("HEY-27: only failed pull-request keys of a listed repository are retired: not a request still running, not another repository's, not the board's own requests", async () => {
  const rig = board();
  rig.host.seedPull(REPO, 1);
  const kept: Record<string, Entry> = {
    "o/r:gone@2": { state: "filed", ticket: "A11-262", queue: true, queued: true },
    "o/r2:@x/y@2": failedEntry(),
    "o/r2#7@head-7": failedEntry(),
    "main-red:o/r:test": failedEntry(),
    "watchdog-restarts:2026-10-25T10": failedEntry(),
    "unrouted-wait:ask:1": failedEntry(),
  };
  rig.holds(kept);
  await rig.sweep();
  assert.deepEqual(rig.state().tickets, kept);
  const running = board();
  const asked = running.major().url;
  await running.sweep();
  running.host.pullAt(asked)!.state = "closed";
  await running.sweep();
  assert.equal(running.state().tickets["o/r:@x/y@2"]!.state, "requested", "a run that has not ended is left to end");
});

test("a repository that could not be listed loses nothing", async () => {
  const rig = board({ repositories: () => ["o/never-given", REPO] });
  rig.holds({ "o/never-given#147@31c010c9": failedEntry(), "o/never-given:eslint@10": failedEntry(), "o/r#147@31c010c9": failedEntry() });
  await rig.sweep();
  assert.ok(rig.logs.some((line) => /o\/never-given's pull requests could not be listed/.test(line)));
  assert.deepEqual(Object.keys(rig.state().tickets), ["o/never-given#147@31c010c9", "o/never-given:eslint@10"], "the listed repository's is the positive control");
});

test("a filed entry stays when its pull request closes", async () => {
  const rig = board();
  const { url } = rig.major({ number: 9, title: "deps: bump transformers from 4.0.0 to 5.0.0", body: "", headRefName: "dependabot/pip/transformers-5.0.0" });
  rig.host.pullAt(url)!.state = "closed";
  const filed: Record<string, Entry> = { "o/r:transformers@5": { state: "filed", ticket: "A11-262", queue: true, queued: true } };
  rig.holds(filed);
  await rig.sweep();
  assert.deepEqual(rig.state().tickets, filed);
  assert.equal(rig.writers().length, 0);
});

/**
 * A rig set up `over` the defaults with lab#147 as the live file held it: red group 147, open and red at its head, rerun once already, with three failed runs, the last ten minutes ago and none recording a release.
 * @param over the settings the rig replaces, each field one of the defaults
 */
function exhaustedGroup(over: Overrides = {}) {
  const rig = board({ release: "v2.0.0", ...over });
  rig.red({ url: rig.group(147).url });
  rig.holds({ "o/r#147@head-147": failedEntry({ ago: TEN_MINUTES }) }, { "o/r#147": "head-147" });
  return rig;
}

test("an exhausted failure on an open pull request is asked once more in a newer release", async () => {
  const rig = exhaustedGroup();
  await rig.sweep();
  assert.equal(rig.writers().length, 1);
  assert.deepEqual(rig.state().tickets["o/r#147@head-147"], { state: "requested", writerRun: rig.writers()[0]!.id, at: rig.clock.at, attempts: MAX_ATTEMPTS });
  assert.equal(rig.host.checksAndClaims.reruns.length, 0, "its failed jobs are not rerun again");
});

test("that extra run is the only one for the release", async () => {
  const rig = exhaustedGroup();
  await rig.sweep();
  rig.finish(0, []);
  await rig.sweep();
  const endedAt = rig.clock.at;
  rig.advance(RETRY_MS + 60_000);
  await rig.sweep();
  assert.deepEqual(rig.state().tickets["o/r#147@head-147"], { state: "failed", attempts: MAX_ATTEMPTS + 1, at: endedAt, reason: "the run made no ticket", release: "v2.0.0" });
  assert.equal(rig.writers().length, 1);
  await rig.again()();
  assert.equal(rig.writers().length, 1, "nor after a restart on the same release");
  rig.moveTo("v2.1.0");
  await rig.sweep();
  assert.equal(rig.writers().length, 2, "POSITIVE CONTROL: the next release gets its own one run");
});

test("HEY-27: an exhausted major, and an exhausted request of the board's own, are each asked once more in a newer release, and neither in the release that recorded the failure", async () => {
  const own: TicketRequest = { key: "main-red:o/r:test", repository: REPO, request: () => "unattended: file one ticket for a red check." };
  const rig = board({ release: "v1.0.0", requests: [own] });
  rig.major({ number: 9 });
  rig.holds({ "o/r:@x/y@2": failedEntry({ release: "v1.0.0" }), [own.key]: failedEntry({ release: "v1.0.0" }) });
  await rig.sweep();
  assert.equal(rig.writers().length, 0);
  rig.moveTo("v1.1.0");
  await rig.sweep();
  assert.deepEqual(Object.values(rig.state().tickets).map(({ state }) => state), ["requested", "requested"]);
});

test("HEY-27: a release does not cut short the hour between a request's first runs", async () => {
  const rig = board({ release: "v2.0.0" });
  rig.major({ number: 9 });
  rig.holds({ "o/r:@x/y@2": failedEntry({ attempts: MAX_ATTEMPTS - 1, ago: TEN_MINUTES }) });
  await rig.sweep();
  assert.equal(rig.writers().length, 0);
});

test("HEY-27: a release that cannot be read asks nothing early: the daily rule alone applies", async () => {
  const rig = exhaustedGroup({ release: null });
  await rig.sweep();
  assert.equal(rig.writers().length, 0);
  rig.advance(SLOW_RETRY_MS);
  await rig.sweep();
  assert.equal(rig.writers().length, 1);
  rig.finish(0, []);
  await rig.sweep();
  assert.ok(!Object.hasOwn(rig.state().tickets["o/r#147@head-147"]!, "release"), "and no release is recorded");
});

test("HEY-27: a sweep handed no release, as the board's is, runs on the tool version that is running", async () => {
  const running = runningToolVersion()!;
  const same = exhaustedGroup({ handsNoRelease: true });
  same.holds({ "o/r#147@head-147": failedEntry({ ago: TEN_MINUTES, release: running }) }, { "o/r#147": "head-147" });
  await same.sweep();
  assert.equal(same.writers().length, 0);
  const older = exhaustedGroup({ handsNoRelease: true });
  await older.sweep();
  assert.equal(older.writers().length, 1);
  older.finish(0, []);
  await older.sweep();
  const entry = older.state().tickets["o/r#147@head-147"]!;
  assert.equal(entry.state === "failed" ? entry.release : null, running);
});

test("HEY-27: a re-ask whose run is no longer on the board records the release it failed in", async () => {
  const rig = board({ queueRefuses: true, release: "v3.0.0" });
  await rig.filed(["A11-300"]);
  rig.store.set({ ...rig.store.get(), writers: rig.writers().slice(0, 1) });
  await rig.sweep();
  const entry = rig.state().tickets["o/r:@x/y@2"]!;
  assert.equal(entry.state === "failed" ? entry.release : null, "v3.0.0");
});

test("no ticket is filed twice", async () => {
  const rig = board({ release: "v2.0.0" });
  rig.major({ number: 9 });
  rig.red({ url: rig.group(147).url });
  rig.holds({
    "o/r:eslint@10": failedEntry({ attempts: 1 }),
    "o/r#5725@80fe2530": failedEntry(),
    "o/r#5725@ec25128d": { state: "filed", ticket: "A11-269", queue: true, queued: true },
    "o/r:transformers@5": { state: "filed", ticket: "A11-262", queue: true, queued: true },
    "o/r:@x/y@2": failedEntry({ ago: TEN_MINUTES }),
    "o/r#147@head-147": failedEntry({ ago: TEN_MINUTES }),
  }, { "o/r#147": "head-147" });
  await rig.sweep();
  assert.equal(rig.writers().length, 2, "the major and the group that are still open");
  rig.finish(0, ["A11-300"]);
  rig.finish(1, ["A11-301"]);
  await rig.sweep();
  rig.moveTo("v2.1.0");
  rig.advance(SLOW_RETRY_MS);
  await rig.sweep();
  const filed = Object.values(rig.state().tickets).flatMap((entry) => (entry.state === "filed" ? [entry.ticket] : []));
  assert.deepEqual([...filed].toSorted(compareCodeUnits), ["A11-262", "A11-269", "A11-300", "A11-301"], "each ticket under one key, and nothing but filed entries is left");
  assert.equal(Object.keys(rig.state().tickets).length, filed.length);
  assert.equal(rig.writers().length, 2, "no filed key is asked for again");
});
