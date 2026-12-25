// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the tracker is the fake code host; nothing here reaches `gh`
/**
 * The one `ready` row the drain's claim tests claim, in the fake code host.
 */
import { REPO, createFakeCodeHost, fakeRow, substituteCodeHost } from "./drain-roster-fixture.ts";
import type { ReadyRowOptions } from "./drain-claim-row.test.support.types.ts";

/**
 * A claim has no `run` for GitHub: the code host is the fake's, holding one `ready` row (and, when it is already the session's, its labels).
 * @param command the command the claim tried to run
 */
export const noGh = (command: string): string => {
  throw new Error(`a claim reached \`${command}\` through its run: GitHub is the code host's`);
};

/** A row that satisfies the issue template and names no file, so the claim's other checks have nothing to refuse and the drain is the one under test. */
const ROW_BODY = "## Region\n\nNo file declared here.\n\n## Acceptance\n\n```bash\ntrue\n```\n\n## Open-check\n\nTRUE ALREADY\n";

/**
 * A fake code host holding row 2324, substituted for the real one.
 * @param session the session that may already hold the row
 * @param options the row's state
 * @param options.alreadyMine whether the session already holds it
 */
export function readyRow(session: string, { alreadyMine }: ReadyRowOptions) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  const row = fakeRow(host.rowsWorld, 2324, { title: "A row", body: ROW_BODY, labels: ["ready", ...(alreadyMine ? [`session:${session}`, "in-progress"] : [])], onBoard: true });
  host.rowsWorld.rows.set(2324, row);
  substituteCodeHost(host);
  return row;
}
