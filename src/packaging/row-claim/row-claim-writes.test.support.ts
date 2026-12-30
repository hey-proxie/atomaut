/** The fixtures the tests of `row-claim-writes.test.ts` share with the tests moved out of it. */

import { present } from "../../lib/present.ts";
import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import { REPO } from "../../project/project-identity.ts";
import { claimRow } from "../../row-claim/claim-writes/label-claim.ts";
import type { ProjectStatusMove } from "./row-claim-writes.types.ts";

export const REST = "\n## Acceptance\n\n```bash\ntrue\n```\n\n## Open-check\n\nTRUE ALREADY\n";

export const BODY = `## Region\n\nNo file declared here.\n${REST}`;

/**
 * `run` for a claim whose `gh` is the code host's: it is for `git` and the board snapshot only, so a `gh` through it is a loud mistake, and a claim handed it makes no batch of its own.
 * @param command the command the claim tried to run
 */
export const noGh = (command: string): string => { throw new Error(`a claim reached \`${command}\` through its run: GitHub is the code host's`); };

export const PRIMARY_REPO = REPO;

export const KEYED_REPO = "a11ign/agent-org";

export const KEYED = { key: "agent-org", repo: KEYED_REPO, board: { owner: "a11ign", number: 9 } };

export const KEYED_SESSION = "worker-agent-org-481";

export const KEYED_FOUR = ["in-progress", `session:${KEYED_SESSION}`, "started", "was-ready"];

/** The operations that write a row, and the card move: whose repository a keyed claim must get right. */
export const WRITE_OPS = new Set(["ensureLabelIn", "setRowLabels", "editRowLabels", "postRowComment"]);

/** Two repositories, each holding a `ready` row 481; the code host is watched, and a Status move is kept whole (the fake would put it on the home row of the same number). */
export function twoRepos() {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.repo = PRIMARY_REPO;
  seedBothRows(world);
  const { moves, calls } = watchWrites(host);
  const writes = () => calls.filter((call) => WRITE_OPS.has(call.op));
  return { world, calls, moves, writes, keyed: () => present(world.foreignRows.get(`${KEYED_REPO}#481`), "the keyed repository's row 481"), primary: () => present(world.rows.get(481), "the primary repository's row 481") };
}

/** @param world the fake's world, which gets a `ready` row 481 in each of the two repositories */
function seedBothRows(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"]) {
  world.rows.set(481, fakeRow(world, 481, { title: "A row", labels: ["ready"], body: BODY, onBoard: true }));
  world.foreignRows.set(`${KEYED_REPO}#481`, fakeRow(world, 481, { title: "A row", labels: ["ready"], body: BODY, onBoard: true }));
}

/** @param host the fake code host, substituted watched, with a Status move kept whole */
function watchWrites(host: ReturnType<typeof createFakeCodeHost>) {
  const moves: ProjectStatusMove[] = [];
  const base = host.rows;
  const rows = { ...base, setProjectStatus: (request: ProjectStatusMove) => { moves.push(request); } } as unknown as typeof base;
  const watched = watchedRows({ ...host, rows });
  substituteCodeHost(watched.host);
  return { moves, calls: watched.calls };
}

export const keyedClaim = (dependencies: Record<string, unknown>) =>
  claimRow(481, KEYED_SESSION, { tracker: KEYED, run: noGh as never, drained: [], instance: { spare: false, rows: [] }, persistent: false, ...dependencies } as never);
