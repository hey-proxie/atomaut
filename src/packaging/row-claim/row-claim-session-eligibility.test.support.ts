/** The fixtures the tests of `row-claim-session-eligibility.test.ts` share with the tests moved out of it. */

import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import { REPO } from "../../project/project-identity.ts";
import type { ClaimWorldOptions } from "./row-claim-session-eligibility.types.ts";

/**
 * `run` for a claim whose `gh` is the code host's: it is for `git` and the board snapshot, which `moveStatus` stands in for.
 * @param command the shell command line the claim asks to run
 */
export const noGh = (command: string): string => { throw new Error(`a claim reached \`${command}\` through its run: GitHub is the code host's`); };

export const SPLIT_REGION_FILE = "packages/agent-org/src/row-claim.ts";

export const SPLIT_BRANCH = "agent/reachable-region-2760";

/** All three template fields, because `claimRow` refuses a body missing any before it ever reaches B4. */
export const splitBody = `## Region\n\n\`\`\`\n${SPLIT_REGION_FILE}\n\`\`\`\n\n## Acceptance\n\n\`\`\`\nnpx tsx --test x.test.ts\n\`\`\`\n\n`
  + "## Open-check\n\n```\ngit worktree list\n```\n";

/** The fake code host holding the row being claimed (its body declares the Region file) and #2766, the open PR on that file from the adopted branch. */
export const splitClaimWorld = () => claimWorld({ rows: [{ number: 2760, body: splitBody }], pulls: [{ number: 2766, files: [SPLIT_REGION_FILE], body: "Closes: none -- Done-when 3 on #2760 is still open", headRefName: SPLIT_BRANCH }] });

/**
 * The fake code host holding `rows` (a claimed row is `{ number, labels }`; `body` absent is a row whose answer carries no `body` key, so the template check is skipped as it was before #989) and the open pull
 * requests `pulls`, each closing the rows it names. The host is watched: `calls` are the operations asked, in order.
 * @param given the rows, pulls and setup of the fake world
 * @param given.rows the rows the host holds
 * @param given.pulls the open pull requests, each closing the rows it names
 * @param given.setup a function that edits the world after its rows and pulls are set
 */
export function claimWorld({ rows = [], pulls = [], setup }: ClaimWorldOptions) {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.repo = REPO;
  seedWorld(world, { rows, pulls, setup });
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  const ops = () => watched.calls.map((call) => call.op);
  const writes = () => ops().filter((op) => ["setRowLabels", "editRowLabels", "postRowComment"].includes(op));
  return { world, ops, writes, host: watched.host };
}

/**
 * @param world the fake's world
 * @param given the rows and pulls it is given, and the edits after them
 * @param given.rows the rows the host holds
 * @param given.pulls the open pull requests
 * @param given.setup edits the world after both
 */
function seedWorld(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"], { rows = [], pulls = [], setup }: ClaimWorldOptions) {
  seedRows(world, rows);
  seedPulls(world, pulls);
  setup?.(world);
}

/**
 * @param world the fake's world
 * @param pulls the open pull requests it is given
 */
function seedPulls(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"], pulls: NonNullable<ClaimWorldOptions["pulls"]>) {
  for (const pull of pulls) {
    world.pulls.set(pull.number, { number: pull.number, body: pull.body ?? "", headRefName: pull.headRefName ?? `agent/x-${pull.number}`, labels: [], isDraft: false, armed: false, merged: false, mergedAt: null,
      createdAt: "2026-10-04T00:00:00Z", comments: [], files: pull.files ?? [], closes: (pull.closes ?? []).map((number) => ({ number, labels: [] })), headRefOid: "abc" });
  }
}

/**
 * @param world the fake's world
 * @param rows the rows it is given
 */
function seedRows(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"], rows: NonNullable<ClaimWorldOptions["rows"]>) {
  for (const row of rows) {
    world.rows.set(row.number, fakeRow(world, row.number, { title: "A row", labels: row.labels ?? [], body: row.body ?? "", blockedBy: row.blockedBy ?? [] }));
    if (row.body === undefined) world.rules.bodyless.add(row.number);
  }
}
