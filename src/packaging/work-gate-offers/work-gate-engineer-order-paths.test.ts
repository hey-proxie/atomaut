/**
 * The gate cannot know who takes a pool order, so it leaves the launch placeholder and `wake.ts` fills it in at delivery.
 * The source check reads `work-gate/pr-orders.ts` as well, because the pull-request orders' prompts moved there, so an absence asserted over the gate alone would pass having read less.
 * A directory path under a regular file is refused with ENOTDIR on any host and as any user, as `mkdirSync` reports it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LAUNCH_PLACEHOLDER } from "../../work-gate/vocabulary.ts";
import { CAUSES, JUDGMENT_CAUSES, START_CAUSES } from "../../failures/cause-declaration.ts";
import { profileFor } from "../../worker-profile.ts";
import { addressed, launchAdvice, HOST_REPOS, PRIMARY_CHECKOUT } from "../../wake/fyi-queue.ts";
import { engineerRoles } from "../../wake/pull-request-spawn-orders.ts";
import { engineerBrief } from "../../wake/session-endings.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { SPARE_FAMILIES } from "../../pulls/arm-pr-program.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

const PATH_RE = /\/[^\s`),;]+/g;

/** An order for one Ready row as it is handed to `wake.ts`: whoever writes it cannot know who takes it, so it carries the placeholder. */
const readyRowOrder = { prompt: `Ready row #9001 is unclaimed: t. Claim it and build it there. ${LAUNCH_PLACEHOLDER}` };

/** The brief's own absolute path is not a worktree: the engineer is sent to read it in the home project, so it names no directory to work in. */
const BRIEF_PATH = join(HOME_CHECKOUT, engineerBrief());
/**
 * The host paths a text names, minus the brief's own. The host's repos directory and the primary checkout are kept by name, not by a fixed prefix: a CI runner's primary is not under /home/agent/repos.
 * @param text the text whose absolute paths are read
 */
const paths = (text: string) => (text.match(PATH_RE) ?? [])
  .filter((path) => (path.startsWith(`${HOST_REPOS}/`) || path.startsWith(PRIMARY_CHECKOUT)) && path !== BRIEF_PATH);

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
  const text = addressed({ session: "engineers", prompt: readyRowOrder.prompt }, role, { exists: (p) => p === directory });
  assert.equal(paths(text)[0], directory, `${role}: the directory to use comes first`);
  assert.deepEqual([...new Set(paths(text))].toSorted(compareCodeUnits), [directory, PRIMARY_CHECKOUT].toSorted(compareCodeUnits), `${role}: no other path`);
  assert.match(text, /NOT the primary checkout at `[^`]+`, which the tooling refuses/);
  assert.doesNotMatch(text, /worktree add/, `${role}: it exists, so there is nothing to create`);
}

function assertNamesCreateCommand(role: string) {
  const directory = `${HOST_REPOS}/role-${role}`;
  const text = addressed({ session: "engineers", prompt: readyRowOrder.prompt }, role, { exists: () => false });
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
    const text = addressed({ session: "engineers", prompt: readyRowOrder.prompt }, role, { exists: (p) => present.has(p) });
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
      const text = addressed({ session: "engineers", prompt: readyRowOrder.prompt }, role, { exists: () => exists });
      assert.doesNotMatch(text, borrow, `${role} (role tree exists: ${exists})`);
    }
  }
  assert.doesNotMatch(launchAdvice("worker-9", { exists: () => true }), borrow);
  assert.doesNotMatch(readFileSync(new URL("../../wake.ts", import.meta.url), "utf8"), /any other linked worktree/i, "wake.ts still says it");
});

test("#2405 an order that carries no placeholder is delivered unchanged (only the row order names a launch directory)", () => {
  const order = { session: "reviewer", prompt: "Review PR #12 at abc." };
  assert.match(addressed(order, "reviewer", { exists: () => false }), /\n\nReview PR #12 at abc\.\n\n/);
  assert.doesNotMatch(addressed(order, "reviewer", { exists: () => false }), /worktree/);
});

test("#2845 the cause is declared everywhere a cause is: CAUSES, JUDGMENT (never START), and a PROFILE", () => {
  assert.ok(CAUSES.includes("ready-row-unclaimable"));
  assert.ok(JUDGMENT_CAUSES.includes("ready-row-unclaimable"), "durable, so wake's expiry does not re-ask it");
  assert.ok(!START_CAUSES.includes("ready-row-unclaimable"), "it starts no work, so a drain does not withhold it");
  const profile = profileFor("ready-row-unclaimable");
  assert.ok("model" in profile, "a refused lookup would carry `refusal`, not a profile");
  assert.equal(profile.model, "sonnet");
});
