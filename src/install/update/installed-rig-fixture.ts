import { updateFixture } from "./update-fixture.ts";
import { didUpdate } from "../update.ts";

/** An install at v0.1.0 in version folders, running from it, with v0.2.0 and v0.10.0 cut since.
 * @param states the states the fixture's services start in
 */
export function installed(states: Parameters<typeof updateFixture>[0] = runningInstance()) {
  const rig = updateFixture(states);
  rig.release("0.1.0");
  didUpdate({ version: "v0.1.0", channel: "release" }, rig.deps());
  rig.runFromVersion("v0.1.0");
  rig.release("0.2.0");
  rig.release("0.10.0");
  rig.said.length = 0;
  rig.restarted.length = 0;
  rig.statuses.length = 0;
  return rig;
}

/** The fixture's starting states when none are given: the instance running. Made fresh on each call, so no test shares it. */
const runningInstance = (): Parameters<typeof updateFixture>[0] => ({ states: { instance: "running" } });
