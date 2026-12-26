// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, git and the clock are all injected fakes; nothing is spawned and nothing leaves the machine
/**
 * HEY-188: HEY-184's run sent its branch up while its pull request sat in the merge queue; GitHub refused, the board read it as lost access and held the whole repository for hours. A queued or merged pull request holds nothing: the worker is told.
 */
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { logEvent, logOf } from "../queue/run-log.ts";
import { ticketDirectory, ticketFolder } from "../ticket-source/ticket-paths.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import type { HandedBackOutcome } from "./plan-attach.types.ts";
import type { MergeRecord } from "./pool-settle-lost-push.types.ts";
import assert from "node:assert/strict";

const KEY = "NBF-1";
const REPO = "nbl-ui-netbox";
const PULL = "https://github.com/hey-proxie/atomaut/pull/2462";
const QUEUED = [
  "remote: error: GH006: Protected branch update failed for refs/heads/admin/hey-184-fix.",
  "remote: - A pull request for this branch has been added to a merge queue. Branches that",
  "remote:   are queued for merging cannot be updated. To modify this branch, dequeue the",
  "remote:   associated pull request.",
  " ! [remote rejected]     HEAD -> admin/hey-184-fix (protected branch hook declined)",
].join("\n");
const CLAIM = { kind: "needs-human", escalation: "access", reason: `My push was refused:\n${QUEUED}` };
const settled = async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

const steps = (run: Awaited<ReturnType<typeof handedBack>>) => run.log().flatMap((event) => (event.kind === "push-check" ? [[event.step, event.detail]] : []));

/** NBF-1's run, which has a pull request open as `PULL` and a checkout of `REPO`, handing back on `CLAIM` over a git whose pushes are refused with `refusal`; with `merged`, the board has recorded the pull request's merge. */
async function handedBack(refusal: string | undefined, { merged = false }: MergeRecord = {}) {
  const made = poolFixture({ keys: [KEY], max: 1 });
  const sent: string[][] = [];
  let branch = "";
  const git: Git = async (_cwd, arguments_) => {
    if (arguments_[0] === "rev-parse") return `${branch}\n`;
    if (arguments_[0] === "push") {
      sent.push(arguments_);
      if (refusal !== undefined) throw Object.assign(new Error("Command failed"), { stderr: refusal });
    }
    return "";
  };
  const pool = made.restart({ git });
  branch = made.entry(KEY).ticket.branch;
  await pool.tick();
  made.status.set(herdrName(KEY), "working");
  await pool.tick();
  mkdirSync(join(ticketFolder(made.settings, KEY), REPO), { recursive: true });
  writeFileSync(join(ticketFolder(made.settings, KEY), REPO, ".git"), "gitdir: elsewhere\n");
  const queue = made.store.get();
  const opened = { ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === KEY ? { ...entry, opened: [{ repo: "hey-proxie/atomaut", url: PULL }] } : entry)) };
  made.store.set(merged ? logEvent(opened, KEY, { at: 1, body: { kind: "merged", url: PULL } }) : opened);
  writeFileSync(join(ticketDirectory(made.settings, KEY), "outcome.json"), JSON.stringify(CLAIM));
  made.status.set(herdrName(KEY), "idle");
  await pool.tick();
  await settled();
  return { ...made, pool, sent, log: () => logOf(made.store.get(), KEY), prompts: () => made.herdr.calls.filter((arguments_) => arguments_.includes("prompt")) };
}

test("a send refused because its pull request is in the merge queue holds no repository, logs pull-queued, and tells the worker to finish or refile from main", async () => {
  const run = await handedBack(QUEUED);
  assert.equal(run.store.get().repoHolds, undefined, "no repository is held");
  assert.deepEqual(steps(run), [["pull-queued", PULL]]);
  assert.deepEqual([run.entry(KEY).phase, run.entry(KEY).outcome], ["running", undefined], "the run is not ended");
  const told = run.prompts();
  assert.equal(told.length, 1);
  assert.match(told[0].at(-1) ?? "", new RegExp(`${PULL} is in the merge queue`));
  assert.match(told[0].at(-1) ?? "", /branch from origin\/main/);
});

test("a run whose pull request the board knows merged is not sent for: no hold, pull-merged is logged and the worker is told", async () => {
  const run = await handedBack(undefined, { merged: true });
  assert.deepEqual(run.sent, [], "the board's own send is never made");
  assert.equal(run.store.get().repoHolds, undefined);
  assert.deepEqual(steps(run), [["pull-merged", PULL]]);
  assert.match(run.prompts()[0].at(-1) ?? "", new RegExp(`${PULL} has merged`));
});

test("a worker handing back again after it was told its pull request is queued keeps its card, with no second wake", async () => {
  const run = await handedBack(QUEUED);
  writeFileSync(join(ticketDirectory(run.settings, KEY), "outcome.json"), JSON.stringify({ ...CLAIM, reason: `${CLAIM.reason}\nagain` }));
  run.status.set(herdrName(KEY), "idle");
  await run.pool.tick();
  await settled();
  const outcome = run.entry(KEY).outcome as HandedBackOutcome | undefined;
  assert.equal(outcome?.kind, "needs-human");
  assert.equal(run.prompts().length, 1, "woken once");
  assert.equal(run.store.get().repoHolds, undefined);
});
