/** The fixtures the tests of `row-claim-tracker-hint.test.ts` share with the tests moved out of it. */

import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

/**
 * The code host refuses the read of a row with what `gh` threw.
 * @param error the error `gh` threw
 */
export function refuseRead(error: Error): void {
  const host = createFakeCodeHost();
  host.rowsWorld.failures.set("readRestRow", error);
  substituteCodeHost(host);
}

/** The project's trackers as atomaut declares them: the primary (the empty key) and agent-org. */
export const PROJECT = { tracker: [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }] };
