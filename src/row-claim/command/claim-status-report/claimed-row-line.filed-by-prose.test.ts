/** Tests of `claimed-row-line.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { forgetActivation } from "../../../plugins/active.ts";
import { filedByLine } from "../../../row-claim-program.ts";

afterEach(() => forgetActivation());

test("#771 ACCEPTANCE, MUTATION TARGET: older prose ('Filed by `orchestrator`', no hyphen) is NEVER "
  + "inferred as the new line -- #737 and #758's real shape, both must read as absent", () => {
  const oldProseBody = "Found in #685's control arm. Filed by `orchestrator`; **not claimed**.\n\n"
    + "## The measurement\n";
  assert.equal(filedByLine(oldProseBody), null);
});
