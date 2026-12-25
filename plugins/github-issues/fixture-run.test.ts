// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- GitHub is a recorded `fetch` that answers from an in-memory repository (`fake-github.ts`), and the board is the fault-injection fixture instance over in-memory fakes; nothing reaches GitHub
import { test } from "node:test";
import { dependenciesFor, settingsOfBlock } from "../../src/plugins/loader.ts";
import { fakePluginDeps as fakePluginDependencies } from "../../src/plugins/fakes/deps.ts";
import { readyPr } from "../../src/ticket-mode/fault-injection/fault-pulls.ts";
import { fixtureInstance } from "../../src/ticket-mode/fault-injection/fixture-instance.ts";
import type { FixtureInstance } from "../../src/ticket-mode/fault-injection/fixture-instance.ts";
import { PASS_MS, SETTLE_MS } from "../../src/ticket-mode/fault-injection/scenarios.ts";
import { FAKE_REPO, fakeGitHub, fakeIssue } from "./fake-github.ts";
import { create } from "./index.ts";
import { numberOf } from "./mapping.ts";
import type { DoneCheck } from "./fixture-run.types.ts";
import type { FixtureTracker } from "../../src/ticket-mode/fault-injection/fixture-instance.types.ts";
import assert from "node:assert/strict";

const TOKEN_FILE = "/fixture/github-issues.token";
const PREFIX = "GH";

/**
 * GitHub Issues as the fixture's tracker: the block a host file names it by, built as the loader builds it, over `github`.
 * @param github the in-memory GitHub the tracker talks to
 */
function githubIssuesTracker(github: ReturnType<typeof fakeGitHub>): FixtureTracker {
  const dependencies = fakePluginDependencies({ fetch: github.fetch, readFile: readTokenFile });
  return {
    block: { provider: "github-issues", repo: FAKE_REPO, prefix: PREFIX, token: { path: TOKEN_FILE } },
    build: (settings) => create(settingsOfBlock(settings.providers.blocks.tracker), dependenciesFor("tracker", dependencies)),
    linkPull: (key, url, state) => github.linkPull(numberOf(PREFIX, key)!, url, state),
  };
}

/**
 * The token file's text, and no other file: the plugin reads nothing else from disk.
 * @param path the file the plugin asks to read
 */
function readTokenFile(path: string): string {
  if (path !== TOKEN_FILE) throw new Error(`ENOENT: ${path}`);
  return "ghp_fixture\n";
}

test("a GitHub Issues ticket queued, worked and merged on fakes ends closed, as a Linear ticket ends Done", async () => {
  const github = fakeGitHub([fakeIssue(1, { labels: ["state: Todo"] })]);
  const fixture = fixtureInstance({ keys: ["GH-1"], tracker: githubIssuesTracker(github) });
  // eslint-disable-next-line unicorn/prefer-dispose -- the fixture has only a dispose() method, not Symbol.dispose, so `using` cannot hold it
  try {
    await assertEndsClosed(github, fixture);
  } finally {
    fixture.dispose();
  }
});

/**
 * Queues GH-1 on `fixture`, works and merges it, and checks that the issue in `github` ends closed as the board reads Done.
 * @param github the in-memory GitHub the issue lives in
 * @param fixture the fixture instance that runs the ticket
 */
async function assertEndsClosed(github: ReturnType<typeof fakeGitHub>, fixture: FixtureInstance): Promise<void> {
  assert.equal(fixture.settings.providers.blocks.tracker.provider, "github-issues", "the host file read back names GitHub Issues as the tracker");
  const ticket = await fixture.source.read("GH-1");
  assert.equal(ticket?.status, "Todo");
  fixture.queueTickets([ticket!]);
  await workAndMerge(fixture, "GH-1", () => github.held.get(1)?.state === "closed");
  const issue = github.held.get(1)!;
  assert.equal(fixture.pulls.allMerged(), true, "the pull request merged");
  assert.equal(issue.state, "closed", "the issue is closed");
  assert.equal(issue.state_reason, "completed", "closed as completed, which the plugin reads as Done");
  const readBack = await fixture.source.read("GH-1");
  assert.equal(readBack?.statusType, "completed", "the board reads the ticket back as Done");
  assert.equal(fixture.entry("GH-1")?.closedByBoard, true, "the board's own sweep completed it: GitHub does not read a closing word followed by GH-1");
  assert.ok(issue.comments.some(({ body }) => body.includes("merged") && body.includes("GH-1")), "the board said on the issue why it closed it");
}

test("the same run on the contract's in-memory fake, Linear's shape, ends Done the same way", async () => {
  const fixture = fixtureInstance({ keys: ["FIX-1"] });
  // eslint-disable-next-line unicorn/prefer-dispose -- the fixture has only a dispose() method, not Symbol.dispose, so `using` cannot hold it
  try {
    await assertEndsDone(fixture);
  } finally {
    fixture.dispose();
  }
});

/**
 * Works and merges FIX-1 on `fixture`, and checks that the board completed it.
 * @param fixture the fixture instance that runs the ticket
 */
async function assertEndsDone(fixture: FixtureInstance): Promise<void> {
  await workAndMerge(fixture, "FIX-1", () => fixture.entry("FIX-1")?.closedByBoard === true);
  assert.equal(fixture.entry("FIX-1")?.closedByBoard, true);
  const readBack = await fixture.source.read("FIX-1");
  assert.equal(readBack?.statusType, "completed");
}

/**
 * The scripted worker of `key` starts, opens its pull request, and ends with `ready-pr`; then the board passes until `isDone` holds or the fixture's settle time is over.
 * @param fixture the fixture instance that runs the ticket
 * @param key the ticket key the worker runs
 * @param isDone the check that the ticket is finished
 */
async function workAndMerge(fixture: FixtureInstance, key: string, isDone: DoneCheck): Promise<void> {
  await fixture.pass();
  assert.equal(fixture.entry(key)?.phase, "running", `${key}'s run started`);
  fixture.working(key);
  await fixture.pass(PASS_MS);
  const pull = fixture.pulls.open(key, fixture.now());
  fixture.finish(key, readyPr(pull));
  const until = fixture.now() + SETTLE_MS;
  while (!isDone() && fixture.now() < until) await fixture.pass(PASS_MS);
}
