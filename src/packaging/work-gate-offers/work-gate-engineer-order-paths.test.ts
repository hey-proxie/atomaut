/**
 * Whoever writes a pool order cannot know who takes it, so it carries the launch placeholder, which `addressed` fills in at delivery.
 * A directory path under a regular file is refused with ENOTDIR on any host and as any user, as `mkdirSync` reports it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { SPARE_FAMILIES } from "../../pulls/arm-pr-program.ts";
import { addressed, engineerRoles, launchAdvice } from "../../ticket-mode/seat-prompt/delivered-text.ts";
import { LAUNCH_PLACEHOLDER } from "../../work-gate/vocabulary.ts";

/** An order for one Ready row as it is handed to `addressed`: whoever writes it cannot know who takes it, so it carries the placeholder. */
const readyRowOrder = { prompt: `Ready row #9001 is unclaimed: t. Claim it and build it there. ${LAUNCH_PLACEHOLDER}` };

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

test("#2405 NO ORDER SAYS TO BORROW: the delivered text does not carry the offer of another worktree", () => {
  const borrow = /any other linked worktree|another session'?s worktree|whichever linked worktree/i;
  for (const exists of [true, false]) {
    for (const role of ADDRESSES) {
      const text = addressed({ session: "engineers", prompt: readyRowOrder.prompt }, role, { exists: () => exists });
      assert.doesNotMatch(text, borrow, `${role} (role tree exists: ${exists})`);
    }
  }
  assert.doesNotMatch(launchAdvice("worker-9", { exists: () => true }), borrow);
});

test("#2405 an order that carries no placeholder is delivered unchanged (only the row order names a launch directory)", () => {
  const order = { session: "reviewer", prompt: "Review PR #12 at abc." };
  assert.match(addressed(order, "reviewer", { exists: () => false }), /\n\nReview PR #12 at abc\.\n\n/);
  assert.doesNotMatch(addressed(order, "reviewer", { exists: () => false }), /worktree/);
});
