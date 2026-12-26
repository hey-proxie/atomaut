// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, Linear and the clock are injected; git runs in repositories this file builds in its own temporary directories
/** Two ordered runs over real repositories: what git says of a pushed and a merged branch is the subject, so programs are started. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runStatus } from "../../board-view/pull-status-and-notes.ts";
import { herdrName, ticketDirectory } from "../pool.ts";
import type { PullState, TicketSource } from "../../ticket-source/source.ts";
import { originAndClone, ghFor } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { source, setup, identity } from "../fixtures/run-setup-fixture.test.support.ts";
import { gitIn } from "../fixtures/real-git.test.support.ts";
import { defaultGit } from "../../worktree-ready/worktree.ts";

test("HEY-184: two tickets of one project run in order over real repositories: the second waits while the first's branch is pushed and while its pull request is open, and starts on the default branch once the first merges", async () => {
  const { root, clone } = originAndClone("ticket-pool-two-tickets-");
  const pullOne = "https://github.com/x/nbl-ui-netbox/pull/1";
  const blockerPulls: Record<string, PullState> = {};
  const tracker: TicketSource = { ...source,
    blockers: async (keys) => new Map(keys.map((key) => [key, key === "NBF-2" ? [{ key: "NBF-1", state: blockerPulls[pullOne] === "merged" ? "completed" : "started", status: "In Progress", branch: "nbf-1", pulls: { ...blockerPulls } }] : []])),
    projectSummaries: async (keys) => new Map(keys.map((key) => [key, "github.com/a11ign/nbl-ui-netbox"])) };
  const github = ghFor({});
  github.host.seedPull("x/nbl-ui-netbox", 1, { head: "nbf-1", base: "main" });
  const { pool, entry, settings, status, store } = setup({ max: 2, keys: ["NBF-1", "NBF-2"], tickets: { drafts: false, worktreeRoot: join(root, "tickets") }, source: tracker, gh: github, clones: { "nbl-ui-netbox": clone }, git: defaultGit });
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-2").phase], ["running", "queued"], "the first starts; the second waits for its branch to be pushed");
  gitIn(clone, ["checkout", "-q", "-b", "nbf-1"]);
  gitIn(clone, [...identity, "commit", "-q", "--allow-empty", "-m", "NBF-1: its work"]);
  gitIn(clone, ["push", "-q", "origin", "nbf-1"]);
  await pool.refreshTracker();
  await pool.tick();
  assert.equal(entry("NBF-2").phase, "queued", "the second does not start on the pushed branch before any pull request exists");
  assert.equal(entry("NBF-2").stackBase, undefined);
  status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url: pullOne }] }));
  blockerPulls[pullOne] = "open";
  await pool.tick();
  await pool.refreshTracker();
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-2").phase], ["finished", "queued"], "the second waits for the first's pull request to merge");
  assert.equal(runStatus(entry("NBF-2"), store.get().entries), "blocked");
  assert.equal(entry("NBF-2").stackBase, undefined);
  await pool.retargetStacked();
  assert.deepEqual(github.host.retargets, [], "nothing is stacked, so no pull request is retargeted");
  gitIn(clone, ["checkout", "-q", "main"]);
  gitIn(clone, [...identity, "merge", "-q", "--no-ff", "-m", "merge NBF-1", "nbf-1"]);
  gitIn(clone, ["push", "-q", "origin", "main"]);
  github.host.pullAt(pullOne)!.state = "merged";
  blockerPulls[pullOne] = "merged";
  await pool.refreshTracker();
  await pool.tick();
  assert.equal(entry("NBF-2").phase, "running", "once the first has merged, the second starts");
  assert.equal(entry("NBF-2").stackBase, undefined, "stacked on nothing");
  const nbf2BriefPath = join(ticketDirectory(settings, "NBF-2"), "brief.md");
  assert.equal(readFileSync(nbf2BriefPath, "utf8").includes("--from <branch>"), false, "and its brief tells it to branch from nothing");
});
