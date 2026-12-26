// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `decide` and `addressed` are pure here: every read is an injected fixture and the filesystem question is an injected `exists`; nothing imported reaches the real `gh`
/**
 * The gate cannot know who takes a pool order, so it leaves the launch placeholder and `wake.ts` fills it in at delivery.
 * The source check reads `work-gate/pr-orders.ts` as well, because the pull-request orders' prompts moved there, so an absence asserted over the gate alone would pass having read less.
 * A directory path under a regular file is refused with ENOTDIR on any host and as any user, as `mkdirSync` reports it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decide } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { LAUNCH_PLACEHOLDER } from "../../work-gate/vocabulary.ts";
import { CAUSES, JUDGMENT_CAUSES, START_CAUSES } from "../../failures/cause-declaration.ts";
import { UNCLAIMABLE_AFTER_TICKS, claimRefusalOf, claimRefusalStreaksNow, nextRefusalStreaks, unclaimableRowOrders } from "../../work-gate/causes/rows-claims.ts";
import { profileFor } from "../../worker-profile.ts";
import { worktreeTargetReason } from "../../row-claim-program.ts";
import { addressed, launchAdvice, HOST_REPOS, PRIMARY_CHECKOUT } from "../../wake/fyi-queue.ts";
import { engineerRoles } from "../../wake/pull-request-spawn-orders.ts";
import { engineerBrief } from "../../wake/session-endings.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { SPARE_FAMILIES } from "../../pulls/arm-pr-program.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { CausedOrder, GateOrder, ScratchBody, Seams, TickNTimesOptions, UnclaimableOrder } from "./work-gate-engineer-order-paths.types.ts";

const PATH_RE = /\/[^\s`),;]+/g;

/** The gate's own order for one Ready row -- the real `decide`, so a reworded gate is judged, not a copy of it. */
const gateOrder = () => {
  const orders = decide({ prs: [], readyRows: [{ number: 9001, title: "t", labels: [] }] }) as
    GateOrder[];
  const order = orders.find((o) => o.cause === "ready-row-unclaimed");
  assert.ok(order !== undefined, "the gate offers the row -- otherwise every assertion below judges nothing");
  return order;
};

/** The brief's own absolute path is not a worktree: the engineer is sent to read it in the home project, so it names no directory to work in. */
const BRIEF_PATH = join(HOME_CHECKOUT, engineerBrief());
/**
 * The host paths a text names, minus the brief's own. The host's repos directory and the primary checkout are kept by name, not by a fixed prefix: a CI runner's primary is not under /home/agent/repos.
 * @param text the text whose absolute paths are read
 */
const paths = (text: string) => (text.match(PATH_RE) ?? [])
  .filter((path) => (path.startsWith(`${HOST_REPOS}/`) || path.startsWith(PRIMARY_CHECKOUT)) && path !== BRIEF_PATH);

test("#2405 the gate names NO directory: it leaves the placeholder, because only wake knows who took the order", () => {
  const { prompt } = gateOrder();
  assert.ok(prompt.includes(LAUNCH_PLACEHOLDER), "the placeholder is there -- so the fill-in below is not vacuous");
  assert.deepEqual(paths(prompt), [], "and nothing else in the gate's text names a host path");
});

/**
 * The addresses a standing engineer can have: the roster's own, and the first four members of each spare family, `worker-4` to `worker-7` today.
 * Derived from the two sources `addressed` itself reads, so a roster change moves this list with it rather than leaving the sweeps below running over a population that no longer exists.
 */
const ADDRESSES = [...engineerRoles(),
  ...SPARE_FAMILIES.flatMap(({ prefix, from }) => [0, 1, 2, 3].map((i) => `${prefix}${from + i}`))];

test("#2405 the addresses the sweeps below run over are not empty, and hold the roles the row measured", () => {
  assert.deepEqual(engineerRoles(), [], "#2505: no standing engineer address is listed, so the family sample IS the population");
  assert.ok(ADDRESSES.length >= 4, `${ADDRESSES.length} addresses: the family sample`);
  assert.ok(ADDRESSES.includes("worker-4") && ADDRESSES.includes("worker-5"));
});

function assertNamesExistingWorktree(role: string) {
  const directory = `${HOST_REPOS}/role-${role}`;
  const text = addressed({ session: "engineers", prompt: gateOrder().prompt }, role, { exists: (p) => p === directory });
  assert.equal(paths(text)[0], directory, `${role}: the directory to use comes first`);
  assert.deepEqual([...new Set(paths(text))].toSorted(compareCodeUnits), [directory, PRIMARY_CHECKOUT].toSorted(compareCodeUnits), `${role}: no other path`);
  assert.match(text, /NOT the primary checkout at `[^`]+`, which the tooling refuses/);
  assert.doesNotMatch(text, /worktree add/, `${role}: it exists, so there is nothing to create`);
}

function assertNamesCreateCommand(role: string) {
  const directory = `${HOST_REPOS}/role-${role}`;
  const text = addressed({ session: "engineers", prompt: gateOrder().prompt }, role, { exists: () => false });
  assert.equal(paths(text)[0], directory, `${role}: the directory comes before the primary`);
  assert.ok(text.includes(`git -C ${PRIMARY_CHECKOUT} worktree add --detach ${directory} origin/main`),
    `${role}: names the command that creates ${directory}`);
  assert.deepEqual([...new Set(paths(text))].toSorted(compareCodeUnits), [directory, PRIMARY_CHECKOUT].toSorted(compareCodeUnits), `${role}: names no other path`);
  assert.match(text, /does not exist/, `${role}: and says the directory is absent`);
}

test("#2405 STANDING ENGINEER, role worktree EXISTS: the order names it, and the only other path is the primary, as a refusal", () => {
  for (const role of ADDRESSES) assertNamesExistingWorktree(role);
});

test("#2405 STANDING ENGINEER, role worktree ABSENT: the order gives the ONE command that creates it, detached at origin/main", () => {
  for (const role of ADDRESSES) assertNamesCreateCommand(role);
});

test("#2405 THE HOST AS MEASURED: a few addresses have a worktree, the rest do not -- and no order names an absent path it does not create", () => {
  const present = new Set([`${HOST_REPOS}/role-worker-4`, `${HOST_REPOS}/role-worker-5`]);
  const roles = ADDRESSES;
  let creating = 0;
  for (const role of roles) {
    const text = addressed({ session: "engineers", prompt: gateOrder().prompt }, role, { exists: (p) => present.has(p) });
    new Set(paths(text)).forEach((path) => {
      if (path === PRIMARY_CHECKOUT || present.has(path)) return;
      assert.ok(text.includes(`worktree add --detach ${path} origin/main`), `${role}: names ${path}, which is absent and not created`);
      creating += 1;
    });
  }
  assert.equal(creating, roles.filter((r) => !present.has(`${HOST_REPOS}/role-${r}`)).length,
    "POSITIVE CONTROL: every role without a worktree was told to create it, so the loop above judged something");
});

test("#2405 NO ORDER SAYS TO BORROW: neither the delivered text nor the source carries the offer of another worktree", () => {
  const borrow = /any other linked worktree|another session'?s worktree|whichever linked worktree/i;
  for (const exists of [true, false]) {
    for (const role of ADDRESSES) {
      const text = addressed({ session: "engineers", prompt: gateOrder().prompt }, role, { exists: () => exists });
      assert.doesNotMatch(text, borrow, `${role} (role tree exists: ${exists})`);
    }
  }
  assert.doesNotMatch(launchAdvice("worker-9", { exists: () => true }), borrow);
  for (const file of ["wake.ts", "work-gate-program.ts", "work-gate/pr-orders.ts"]) {
    const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /any other linked worktree/i, `${file} still says it`);
  }
});

test("#2405 an order that carries no placeholder is delivered unchanged (only the row order names a launch directory)", () => {
  const order = { session: "reviewer", prompt: "Review PR #12 at abc." };
  assert.match(addressed(order, "reviewer", { exists: () => false }), /\n\nReview PR #12 at abc\.\n\n/);
  assert.doesNotMatch(addressed(order, "reviewer", { exists: () => false }), /worktree/);
});

const unclaimableTicks = UNCLAIMABLE_AFTER_TICKS;
const ROW = { number: 2824, title: "t", labels: [{ name: "ready" }] };
const TREE = /wt-2824$/;
/** A host where `../wt-2824` exists and `worker-2824` stamped it. */
const treeStamped: Seams = { exists: (p) => TREE.test(p), owner: () => "worker-2824" };

/**
 * `options.ticks` consecutive gate ticks over `options.rows`, in a scratch state directory, returning the orders of the LAST one.
 * @param options the ticks to run, and what they run over
 * @param options.ticks how many gate ticks to run
 * @param options.rows the Ready rows each tick sees
 * @param options.host the seams the claim check reads: whether the tree exists and who stamped it
 * @param options.directory the scratch state directory the streaks are kept in
 */
const tickNTimes = ({ ticks, rows, host, directory }: TickNTimesOptions) => {
  let streaks: Record<string, unknown> = {};
  for (let i = 0; i < ticks; i++) streaks = claimRefusalStreaksNow(rows, { stateDir: directory, worktreesDir: "/w", log: () => {}, ...host });
  const orders = decide({ prs: [], readyRows: rows as never[], claimRefusals: streaks as never }) as CausedOrder[];
  return orders.filter((o) => o.cause === "ready-row-unclaimable") as unknown as
    UnclaimableOrder[];
};

const scratch = (body: ScratchBody) => {
  const directory = mkdtempSync(join(tmpdir(), "a11y-2845-"));
  try { body(directory); } finally { rmSync(directory, { recursive: true, force: true }); }
};

test("#2845 a Ready row refused `unclaimableTicks` ticks running makes ONE order to product-manager, quoting the refusal and naming the row", () => {
  scratch((directory) => {
    const [order, ...rest] = tickNTimes({ ticks: unclaimableTicks, rows: [ROW], host: treeStamped, directory });
    assert.ok(order !== undefined, "POSITIVE CONTROL: the order exists -- every absence below is judged against it");
    assert.equal(rest.length, 0);
    assert.equal(order.session, "product-manager");
    assert.match(order.prompt, /2824/);
    assert.ok(order.prompt.includes("--worktree=../wt-2824 ALREADY EXISTS, stamped by `worker-2824`"), "the refusal is quoted");
    assert.match(order.causeKey, /^product-manager\/ready-row-unclaimable\/2824-[0-9a-f]{12}$/);
  });
});

test("#2845 the same row refused one tick fewer than `unclaimableTicks` makes none -- and the offer itself is still made", () => {
  scratch((directory) => {
    assert.deepEqual(tickNTimes({ ticks: unclaimableTicks - 1, rows: [ROW], host: treeStamped, directory }), []);
  });
  const offered = decide({ prs: [], readyRows: [ROW] }) as CausedOrder[];
  assert.ok(offered.some((o) => o.cause === "ready-row-unclaimed"), "the row is still on offer to the engineers");
});

test("#2845 a row refused and then CLAIMED makes none: the streak is not carried past the tick the refusal stopped", () => {
  scratch((directory) => {
    tickNTimes({ ticks: unclaimableTicks - 1, rows: [ROW], host: treeStamped, directory });
    const freed = tickNTimes({ ticks: 1, rows: [ROW], host: { exists: () => false, owner: () => null }, directory });
    assert.deepEqual(freed, [], "the tree is gone: no refusal");
    assert.deepEqual(tickNTimes({ ticks: 1, rows: [ROW], host: treeStamped, directory }), []);
    tickNTimes({ ticks: unclaimableTicks - 1, rows: [ROW], host: treeStamped, directory });
    assert.deepEqual(tickNTimes({ ticks: 1, rows: [], host: treeStamped, directory }), []);
    assert.deepEqual(tickNTimes({ ticks: 1, rows: [ROW], host: treeStamped, directory }), []);
  });
});

test("#2845 it does not nag: the key is the same for as long as the refusal is, and CHANGES when the refusal does", () => {
  scratch((directory) => {
    const first = tickNTimes({ ticks: unclaimableTicks, rows: [ROW], host: treeStamped, directory })[0];
    const later = tickNTimes({ ticks: 1, rows: [ROW], host: treeStamped, directory })[0];
    assert.equal(later.causeKey, first.causeKey, "a longer streak of the same refusal is the same question");
    const otherOwner = tickNTimes({ ticks: unclaimableTicks, rows: [ROW], host: { ...treeStamped, owner: () => "worker-9" }, directory })[0];
    assert.notEqual(otherOwner.causeKey, first.causeKey, "a different owner stamped the tree: a new question");
    assert.match(otherOwner.prompt, /stamped by `worker-9`/);
  });
});

function assertRefusalWordsMatch(owner: string | null) {
  const ours = claimRefusalOf(ROW, { worktreesDir: "/w", exists: () => true, owner: () => owner });
  const theirs = worktreeTargetReason({ branch: "agent/t-2824", worktree: "../wt-2824", issueNumber: 2824 },
    { exists: () => true, owner: () => owner, run: () => "" });
  assert.equal(ours, theirs, `owner ${owner}`);
}

test("#2845 the refusal's WORDS are row-claim's own, for a stamped tree and for an unstamped one", () => {
  for (const owner of ["worker-2824", null]) assertRefusalWordsMatch(owner);
});

test("#2845 a tree a release KEPT for the row is adoptable, so it is not a refusal; an absent tree is not either", () => {
  const kept = { "2824": { worktree: "/w/wt-2824" } };
  assert.equal(claimRefusalOf(ROW, { worktreesDir: "/w", kept, exists: () => true, owner: () => "worker-2824" }), null);
  assert.ok(claimRefusalOf(ROW, { worktreesDir: "/w", kept: {}, exists: () => true, owner: () => "worker-2824" }) !== null,
    "POSITIVE CONTROL: without the kept record the same tree IS a refusal");
  assert.equal(claimRefusalOf(ROW, { worktreesDir: "/w", exists: () => false }), null);
});

test("#2845 nextRefusalStreaks counts a repeated refusal, restarts a changed one and drops a cleared one", () => {
  const first = nextRefusalStreaks({}, { "1": "x", "2": "y" });
  assert.deepEqual(first, { "1": { reason: "x", ticks: 1 }, "2": { reason: "y", ticks: 1 } });
  const second = nextRefusalStreaks(first, { "1": "x", "2": "z", "3": null });
  assert.deepEqual(second, { "1": { reason: "x", ticks: 2 }, "2": { reason: "z", ticks: 1 } });
  assert.deepEqual(nextRefusalStreaks(second, {}), {}, "a row not offered this tick is not carried");
  assert.deepEqual(unclaimableRowOrders([ROW], undefined), [], "NOT ASKED is not an order");
});

test("#2845 a state directory that cannot be written reports no streaks, says so, and does not throw", () => {
  scratch((directory) => {
    const blocker = join(directory, "a-file");
    writeFileSync(blocker, "");
    const lines: string[] = [];
    const got = claimRefusalStreaksNow([ROW], { stateDir: join(blocker, "state"), worktreesDir: "/w", log: (line) => { lines.push(line); }, ...treeStamped });
    assert.deepEqual(got, {});
    assert.match(lines.join(""), /claim-refusals: could not run/);
  });
});

test("#2845 the cause is declared everywhere a cause is: CAUSES, JUDGMENT (never START), and a PROFILE", () => {
  assert.ok(CAUSES.includes("ready-row-unclaimable"));
  assert.ok(JUDGMENT_CAUSES.includes("ready-row-unclaimable"), "durable, so wake's expiry does not re-ask it");
  assert.ok(!START_CAUSES.includes("ready-row-unclaimable"), "it starts no work, so a drain does not withhold it");
  const profile = profileFor("ready-row-unclaimable");
  assert.ok("model" in profile, "a refused lookup would carry `refusal`, not a profile");
  assert.equal(profile.model, "sonnet");
});
