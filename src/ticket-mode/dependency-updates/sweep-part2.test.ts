/**
 * Split out of `src/ticket-mode/dependency-updates/sweep.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Ticket } from "../source.ts";
import { MAX_ATTEMPTS, RETRY_MS, SLOW_RETRY_MS } from "./sweep.ts";
import { runningToolVersion } from "../../install/tool-versions.ts";
import type { Entry } from "./filed.ts";
import type { TicketRequest } from "./request.ts";

import {
  DEPENDENCY_EPIC, JOB_URL, REPO, TEN_MINUTES, board, exhaustedGroup, failedEntry, retiredLine,
} from "./sweep.test.support.ts";

test("A11-267: the team is read from the epic each sweep, so a team the epic moves to is the next request's", async () => {
  const rig = board();
  rig.major(9);
  await rig.sweep();
  assert.equal(rig.writers()[0]!.team, "A11");
  rig.setEpic({ key: DEPENDENCY_EPIC, title: "Dependencies", team: "OPS" } as Ticket);
  rig.major(10, "deps: bump @z/w from 1.0.0 to 2.0.0", "", "dependabot/npm_and_yarn/z/w-2.0.0");
  await rig.sweep();
  assert.equal(rig.writers()[1]!.team, "OPS");
});

test("A11-267: an epic the tracker cannot read, does not have, or that names no team asks for nothing, says why once, and the next sweep asks", async () => {
  for (const [epic, why] of [["throws", /the tracker is down/], [null, /the tracker has no such ticket/], [{ key: DEPENDENCY_EPIC, title: "x", team: "" } as Ticket, /it names no team/]] as const) {
    const rig = board({ epic });
    await rig.majorAndGroup();
    assert.equal(rig.writers().length, 0, `nothing is asked for: ${String(why)}`);
    assert.deepEqual(rig.state().tickets, {}, "and nothing is recorded as requested, so the next sweep asks");
    assert.deepEqual(rig.host.checksAndClaims.reruns, [[JOB_URL]], "the rest of the sweep goes on: the red group is rerun once");
    assert.equal(rig.logs.filter((line) => /the team of A11-251 is not known/.test(line) && why.test(line)).length, 1, "said once");
  }
});

test("A11-267: once the epic can be read again, the sweep asks for what it had left, in the epic's team", async () => {
  const rig = board({ epic: "throws" });
  rig.major(9);
  await rig.sweep();
  assert.equal(rig.writers().length, 0);
  rig.setEpic({ key: DEPENDENCY_EPIC, title: "Dependencies", team: "A11" } as Ticket);
  await rig.sweep();
  assert.equal(rig.writers().length, 1);
  assert.equal(rig.writers()[0]!.team, "A11");
});

test("A11-267: a repository the code host cannot list is still said while the epic cannot be read, so an outage of the tracker hides nothing else", async () => {
  const rig = board({ epic: "throws", repositories: () => ["o/never-given", REPO] });
  rig.major(9);
  await rig.sweep();
  assert.ok(rig.logs.some((line) => /o\/never-given's pull requests could not be listed/.test(line)));
  assert.equal(rig.writers().length, 0);
});

test("a failed major whose pull request merged is dropped", async () => {
  const rig = board();
  const { url } = rig.major(23, "deps: bump eslint from 9.0.0 to 10.0.0", "", "dependabot/npm_and_yarn/eslint-10.0.0");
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
  rig.major(9);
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
  const { url } = rig.major(9, "deps: bump transformers from 4.0.0 to 5.0.0", "", "dependabot/pip/transformers-5.0.0");
  rig.host.pullAt(url)!.state = "closed";
  const filed: Record<string, Entry> = { "o/r:transformers@5": { state: "filed", ticket: "A11-262", queue: true, queued: true } };
  rig.holds(filed);
  await rig.sweep();
  assert.deepEqual(rig.state().tickets, filed);
  assert.equal(rig.writers().length, 0);
});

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
  rig.major(9);
  rig.holds({ "o/r:@x/y@2": failedEntry({ release: "v1.0.0" }), [own.key]: failedEntry({ release: "v1.0.0" }) });
  await rig.sweep();
  assert.equal(rig.writers().length, 0);
  rig.moveTo("v1.1.0");
  await rig.sweep();
  assert.deepEqual(Object.values(rig.state().tickets).map(({ state }) => state), ["requested", "requested"]);
});

test("HEY-27: a release does not cut short the hour between a request's first runs", async () => {
  const rig = board({ release: "v2.0.0" });
  rig.major(9);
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
  rig.major(9);
  rig.red(rig.group(147).url);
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
  assert.deepEqual([...filed].sort(), ["A11-262", "A11-269", "A11-300", "A11-301"], "each ticket under one key, and nothing but filed entries is left");
  assert.equal(Object.keys(rig.state().tickets).length, filed.length);
  assert.equal(rig.writers().length, 2, "no filed key is asked for again");
});
