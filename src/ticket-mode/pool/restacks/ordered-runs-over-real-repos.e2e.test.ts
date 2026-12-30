/** Two ordered runs over real repositories: what git says of a pushed and a merged branch is the subject, so programs are started. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { PullState } from "../../../plugins/contracts/tracker-records.types.ts";
import { defaultGit } from "../../worktree-ready/worktree.ts";
import { ghFor } from "../fixtures/pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { originAndClone } from "../fixtures/pull-and-reviewer-fixture/stacked-repositories.test.support.ts";
import { gitIn } from "../fixtures/real-git.test.support.ts";
import { identity, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { source } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { herdrName, ticketDirectory } from "../pool.ts";

test("HEY-184: two tickets of one project run in order over real repositories: the second starts on the first's branch once it is pushed, is told to open no pull request until the first merges, and is retargeted by nothing", async () => {
  const { root, clone } = originAndClone("ticket-pool-two-tickets-");
  const pullOne = "https://github.com/x/nbl-ui-netbox/pull/1";
  const blockerPulls: Record<string, PullState> = {};
  const tracker: TicketSource = { ...source,
    blockers: async (keys) => new Map(keys.map((key) => [key, key === "NBF-2" ? [{ key: "NBF-1", state: blockerPulls[pullOne] === "merged" ? "completed" : "started", status: "In Progress", branch: "nbf-1", pulls: { ...blockerPulls } }] : []])),
    projectSummaries: async (keys) => new Map(keys.map((key) => [key, "github.com/a11ign/nbl-ui-netbox"])) };
  const github = ghFor({});
  github.host.seedPull("x/nbl-ui-netbox", 1, { head: "nbf-1", base: "main" });
  const { pool, entry, settings, status } = setup({ max: 2, keys: ["NBF-1", "NBF-2"], tickets: { drafts: false, worktreeRoot: join(root, "tickets") }, source: tracker, gh: github, clones: { "nbl-ui-netbox": clone }, git: defaultGit });
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-2").phase], ["running", "queued"], "the first starts; the second waits for its branch to be pushed");
  gitIn(clone, ["checkout", "-q", "-b", "nbf-1"]);
  gitIn(clone, [...identity, "commit", "-q", "--allow-empty", "-m", "NBF-1: its work"]);
  gitIn(clone, ["push", "-q", "origin", "nbf-1"]);
  await pool.refreshTracker();
  await pool.tick();
  assert.equal(entry("NBF-2").phase, "running", "the second starts on the pushed branch, before any pull request exists");
  const brief = readFileSync(join(ticketDirectory(settings, "NBF-2"), "brief.md"), "utf8");
  assert.ok(brief.includes("- NBF-1: its branch `nbf-1` is pushed in `nbl-ui-netbox`"), "its brief names the branch");
  assert.ok(brief.includes("Open no pull request while the pull request of the branch you build on is open"));
  status.set(herdrName("NBF-2"), "working");
  status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url: pullOne }] }));
  blockerPulls[pullOne] = "open";
  await pool.tick();
  await pool.refreshTracker();
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-2").phase], ["finished", "running"]);
  await pool.retargetStacked();
  assert.deepEqual(github.host.retargets, [], "the second has no pull request, so none is retargeted");
});
