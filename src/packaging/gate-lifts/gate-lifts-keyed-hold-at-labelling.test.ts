/**
 * `declaredRepositoryKeys()` reads the keyed repositories from `ATOMAUT_HOST`, as the row's Acceptance sets it; a host that declares no `agent-org` key makes every keyed case below red for a reason that has nothing to do with the gate.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";

/** A tick reads the host's processes: where the program `file` is `ps`, it lists none. */
const standIn: StandIn = ({ file }) => (file === "ps" ? { stdout: "" } : undefined);
after(standInForFile(standIn));

const KEY = "agent-org";
test("the host declares the key the cases use (positive control for every keyed case below)", () => {
  assert.ok(homeProjectDeclaration().code.some((entry) => entry.key === KEY), `the host's declaration has no \`${KEY}\` code key; the Acceptance sets ATOMAUT_HOST`);
});
