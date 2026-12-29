// @ts-check
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createLedger } from "../ledger/ledger.ts";
import { createFakeProvider } from "../providers/fake-provider.ts";
import { assertReadOnlyGh, createGhReader, HOST_SOURCES, main, runWatch } from "../watch-program.ts";
import { ORG_ACCOUNT_LOGINS, ORG_APP_SLUGS, ORG_LOGINS, readLastMerge, readTrunkRuns, readWaitingRows } from "./readers.ts";
import type { RedMainCase } from "./readers.types.ts";
import { closedPulls, failingGithub, fakeGithub, freshDirectory, healthy, iso, linesLoggedByWatch, MINUTE, NOW, PULLS, readersFor, REPO, stateFileAged, TRUNK_RUNS, trunkRun, WAITING, waitingRow } from "./readers/readers-fixture.test.support.ts";
import { unreadGithub } from "./requests-fixture.ts";

describe("readLastMerge", () => {
  test("is the newest merged_at, ignoring a closed-unmerged pull request that was updated more recently", async () => {
    const github = fakeGithub({ [PULLS]: closedPulls(null, "2026-10-02T09:00:00Z", "2026-10-02T11:30:00Z", "2026-10-01T08:00:00Z") });
    assert.equal(await readLastMerge({ github, repo: REPO }), Date.parse("2026-10-02T11:30:00Z"));
    assert.match(github.calls[0], /^repos\/example\/project\/pulls\?state=closed&base=main&sort=updated&direction=desc&per_page=30$/);
  });

  test("a failing call throws, and so does a window with no merge in it (no merge time is not 'a very old merge')", async () => {
    await assert.rejects(readLastMerge({ github: failingGithub(), repo: REPO }), /502/);
    const unmerged = fakeGithub({ [PULLS]: closedPulls(null, null) });
    await assert.rejects(readLastMerge({ github: unmerged, repo: REPO }), /no merge time is known/);
    await assert.rejects(readLastMerge({ github: fakeGithub({ [PULLS]: { message: "Not Found" } }), repo: REPO }), /array was expected/);
  });
});

describe("readWaitingRows (the `ready` placeholder's count)", () => {
  test("a ready row with no hold is waiting; a held, blocked or answer-awaiting row and a pull request are not", async () => {
    const github = healthy({ waiting: [
      waitingRow(1), waitingRow(2, ["ready", "blocked"]), waitingRow(3, ["ready", "hold:worker-9"]), waitingRow(4, ["ready", "answer:ceo"]), { ...waitingRow(5), pull_request: {} }, waitingRow(6, ["ready", "hold"]),
    ] });
    assert.deepEqual(await readWaitingRows({ github, repo: REPO }), [{ number: 1 }], "only row 1, the positive control, is waiting");
  });

  test("a failing call throws, and so does an answer that is not a list (no rows read is not 'none waiting')", async () => {
    await assert.rejects(readWaitingRows({ github: failingGithub(), repo: REPO }), /502/);
    await assert.rejects(readWaitingRows({ github: fakeGithub({ [WAITING]: { message: "Not Found" } }), repo: REPO }), /array was expected/);
  });
});

describe("readTrunkRuns", () => {
  test("is the workflow's runs on main, as the source reads them", async () => {
    const runs = [trunkRun({ id: 2, conclusion: "failure" }), trunkRun({ id: 1 })];
    const github = fakeGithub({ [TRUNK_RUNS]: { total_count: 2, workflow_runs: runs } });
    assert.deepEqual(await readTrunkRuns({ github, repo: REPO }), runs);
    assert.equal(github.calls.length, 1);
  });

  test("a failing call and a body with no runs both throw", async () => {
    await assert.rejects(readTrunkRuns({ github: failingGithub(), repo: REPO }), /502/);
    await assert.rejects(readTrunkRuns({ github: fakeGithub({ [TRUNK_RUNS]: { message: "Not Found" } }), repo: REPO }), /array was expected/);
  });

  test("DONE-WHEN 2 through the real core: a red main at 29 minutes sends nothing and at 31 sends ONE, and a green main sends nothing", async () => {
    const redSince = NOW - 30 * MINUTE;
    const red = [trunkRun({ id: 5, conclusion: "failure", updated_at: iso(redSince) }), trunkRun({ id: 4, updated_at: iso(redSince - 20 * MINUTE) })];
    const cases: [number, unknown[], number][] = [[29, red, 0], [31, red, 1], [31, [trunkRun({ id: 6, updated_at: iso(redSince) })], 0]];
    for (const [minutes, trunk, expected] of cases) {
      await assertRedMainMessages({ redSince, minutes, trunk, expected });
    }
  });
});

async function assertRedMainMessages({ redSince, minutes, trunk, expected }: RedMainCase) {
  let now = redSince + minutes * MINUTE;
  const { readers } = readersFor({ github: healthy({ trunk }) });
  const provider = createFakeProvider();
  const ledger = createLedger({ path: join(freshDirectory(), "ledger.jsonl"), now: () => now });
  const base = { github: unreadGithub(), provider, ledger, now: () => now, repo: REPO, milestonesPath: null, failureLogPath: null, readers, summary: { at: "08:00", timezone: "Europe/London" }, sources: HOST_SOURCES };
  await runWatch(base);
  const trunkMessages = provider.sent.filter((message) => /main is red/.test(message.text));
  assert.equal(trunkMessages.length, expected, `${minutes} minutes, ${trunk.length} run(s)`);
  if (expected === 0) return;
  now += MINUTE;
  await runWatch(base);
  assert.equal(provider.sent.filter((message) => /main is red/.test(message.text)).length, 1, "a second pass sends nothing more");
}

describe("the read-only gh allowlist covers `gh api`", () => {
  const READS = [
    "repos/example/project/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=30",
    "repos/example/project/issues?labels=ready&state=open&per_page=100",
    "repos/example/project/issues?labels=incident&state=open&per_page=100",
    "repos/example/project/issues/3500/comments?per_page=100&page=2",
    "repos/example/project/actions/runs?status=completed&per_page=20",
    "repos/example/project/actions/workflows/trunk.yml/runs?branch=main&per_page=20",
    "repos/example/project/actions/runs/37018902747/jobs?per_page=100",
    "repos/example/project/check-runs/5002/annotations?per_page=100",
  ];

  test("every path the readers use is allowed", () => {
    for (const path of READS) assert.doesNotThrow(() => assertReadOnlyGh(["api", path]), path);
  });

  test("a method flag, a field, an input, another path and another verb are each refused", () => {
    const path = READS[0];
    for (const argv of [["api", path, "-X", "POST"], ["api", "-X", "DELETE", path], ["api", path, "-f", "state=closed"], ["api", path, "--input", "x.json"],
      ["api", "repos/example/project/issues/1/labels"], ["api", "repos/example/project/issues/1/comments/2"], ["api", "repos/example/project/git/refs"], ["api", "user"], ["api", "graphql"], ["api", "repos/example/project/pulls/1/merge"]]) {
      assert.throws(() => assertReadOnlyGh(argv), /reads only/, argv.join(" "));
    }
  });

  test("the real reader's `api` asks the code host for the document at the path and returns it", async () => {
    const host = createFakeCodeHost();
    host.rowsWorld.reports.messaging.rest.set(READS[3], { workflow_runs: [] });
    const watched: string[] = [];
    const asked = host.rows.restGetAsync;
    host.rows.restGetAsync = (request) => { watched.push(request.path); return asked(request); };
    substituteCodeHost(host);
    assert.deepEqual(await createGhReader().api(READS[3]), { workflow_runs: [] });
    assert.deepEqual(watched, [READS[3]]);
    host.rowsWorld.failures.set("restGetAsync", new Error("HTTP 502"));
    await assert.rejects(createGhReader().api(READS[3]), /HTTP 502/, "CONTROL: a refused read is thrown, never an empty document");
  });

  test("the real reader's `api` refuses a path that writes before anything is run: the allowlist is a guard on the `run` the operation is handed", async () => {
    const host = createFakeCodeHost();
    substituteCodeHost({ ...host, rows: { ...host.rows, restGetAsync: async ({ path, run }) => JSON.parse(await run(["api", path])) } });
    const commands: string[][] = [];
    const reader = createGhReader({ run: async (argv) => { commands.push([...argv]); return '{"workflow_runs": []}'; } });
    assert.deepEqual(await reader.api(READS[3]), { workflow_runs: [] });
    assert.deepEqual(commands, [["api", READS[3]]], "POSITIVE CONTROL: a read the allowlist admits is run");
    await assert.rejects(reader.api("repos/example/project/issues/1/labels"), /reads only/);
    assert.equal(commands.length, 1, "and the write was refused before `run` was asked");
  });
});

const ask = async (readers: Parameters<typeof runWatch>[0]["readers"]) => {
  const logged: string[] = ([]);
  const reads = { ...unreadGithub(), issuesLabelled: async () => [], issueComments: async () => [], mergedPullsSince: async () => [], redPulls: async () => [] };
  const ledger = createLedger({ path: join(freshDirectory(), "ledger.jsonl"), now: () => NOW });
  const result = await runWatch({ milestonesPath: null, failureLogPath: null, github: reads, provider: createFakeProvider(), ledger, now: () => NOW, repo: REPO, readers, summary: { at: "23:59", timezone: "UTC" }, log: (line) => { logged.push(line); } });
  return { logged, result };
};

describe("what one run costs and what `main` does with the readers", () => {
  test("DONE-WHEN 4: a run with nothing failing makes TWO gh api calls on the core pool, one per reader that asks GitHub (A11-503: no stall sample or last-merge read)", async () => {
    const github = healthy({ waiting: [waitingRow(1)] });
    const { readers } = readersFor({ github });
    const provider = createFakeProvider();
    const ledger = createLedger({ path: join(freshDirectory(), "ledger.jsonl"), now: () => NOW });
    await runWatch({ milestonesPath: null, failureLogPath: null, github: unreadGithub(), provider, ledger, now: () => NOW, repo: REPO, readers, summary: { at: "08:00", timezone: "Europe/London" }, sources: HOST_SOURCES });
    assert.deepEqual(github.calls.map((path) => path.replace(/\?.*$/, "").replace(/^repos\/example\/project\//, "")), [
      "actions/workflows/trunk.yml/runs", "actions/runs",
    ]);
  });

  test("fleet-watch runs HOURLY, so a state file 59 minutes old is a reading and one 3 hours old is cannot-ask (the margin lives in watch.ts)", async () => {
    for (const [ageMinutes, expectedCannotAsk] of [[59, 0], [180, 1]]) {
      const logged = await linesLoggedByWatch(stateFileAged(ageMinutes));
      assert.equal(logged.filter((line) => /cannot-ask incident:fleet-down/.test(line)).length, expectedCannotAsk, `${ageMinutes} minutes old`);
    }
  });

  test("runWatch without readers does not ask the host sources, and with them it does (and a missing reader is cannot-ask, not a crash)", async () => {
    const unwired = await ask(undefined);
    assert.deepEqual(unwired.logged, []);
    const partial = await ask({});
    assert.deepEqual(partial.result.failures, []);
    assert.ok(partial.logged.some((line) => /cannot-ask incident:trunk-red: .*no reader named `readTrunkRuns`/.test(line)), partial.logged.join("\n"));
    assert.equal(partial.logged.some((line) => /stall/.test(line)), false, "A11-503: no stall source is asked");
  });

  test("`main` hands a real host's readers to the run only when it builds its own reader, so an injected one never reaches systemd or herdr", async () => {
    const root = freshDirectory();
    mkdirSync(join(root, ".agent-org"));
    writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({
      tracker: [{ key: "", repo: REPO }], messaging: { provider: "telegram", tokenFile: "~/.config/agent-org/t", chairmanFile: "~/.config/agent-org/c" },
    }));
    const error: string[] = ([]);
    const reads = { ...unreadGithub(), issuesLabelled: async () => [], issueComments: async () => [], mergedPullsSince: async () => [], redPulls: async () => [] };
    const code = await main({ root, home: freshDirectory(), env: { GH_CONFIG_DIR: "/x/gh" }, github: reads, now: () => NOW, providers: { telegram: () => createFakeProvider() }, out: () => {}, err: (line) => { error.push(line); } });
    assert.equal(code, 0);
    assert.deepEqual(error.filter((line) => /cannot-ask|work-tick unit/.test(line)), []);
    const asked: string[] = ([]);
    await main({ root, home: freshDirectory(), env: { GH_CONFIG_DIR: "/x/gh" }, github: reads, readers: {}, now: () => NOW, providers: { telegram: () => createFakeProvider() }, out: () => {}, err: (line) => { asked.push(line); } });
    assert.ok(asked.some((line) => /cannot-ask incident:trunk-red/.test(line)), "POSITIVE CONTROL: with readers handed over the host sources ARE asked");
  });
});

test("the org's logins are its three accounts and its three Apps, each App in all three spellings -- `<slug>[bot]`, `<slug>` and `app/<slug>` -- and no lookalike", () => {
  assert.deepEqual([...ORG_ACCOUNT_LOGINS], ["a11ign-ai-workers", "a11ign-ai-leads", "a11ign-bot"], "the three accounts, pinned");
  assert.deepEqual([...ORG_APP_SLUGS], ["a11ign-scheduler", "a11ign-workers", "a11ign-managers"], "the three Apps, pinned");
  assert.deepEqual([...ORG_LOGINS], [...ORG_ACCOUNT_LOGINS, ...ORG_APP_SLUGS.flatMap((slug) => [`${slug}[bot]`, slug, `app/${slug}`])]);
});
