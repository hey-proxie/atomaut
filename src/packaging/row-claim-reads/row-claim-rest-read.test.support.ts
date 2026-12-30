/** The fixtures the tests of `row-claim-rest-read.test.ts` share with the tests moved out of it. */

import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";

export const REPO = "a11ign/agent-org";

export const ROW = 1302;

/**
 * The fake code host holding row #1302 of `REPO`, active for the case.
 * @param over the fields of the row that differ from the defaults
 */
export function held(over: Parameters<typeof fakeRow>[2] = {}) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  host.rowsWorld.rows.set(ROW, fakeRow(host.rowsWorld, ROW, { title: "A row", ...over }));
  substituteCodeHost(host);
  return host.rowsWorld;
}

/**
 * The refusal `gh` gave, in the shape `execFileSync` threw it.
 * @param stderr the text `gh` wrote to stderr
 */
export const refusal = (stderr: string) => Object.assign(new Error("Command failed: gh api"), { status: 1, stderr });
