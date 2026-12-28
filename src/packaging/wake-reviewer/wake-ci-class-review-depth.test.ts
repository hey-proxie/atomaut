/**
 * #4635: the effort a reviewer is started with, for the depth its order carries.
 */
import assert from "node:assert/strict";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { forgetActivation } from "../../plugins/active.ts";

const SCRATCH = temporaryDirectoryForFile("wake-ci-class-depth-");
/**
 * A reviewer's tree links the tick checkout's dependencies in before its pane opens, so the recorded project has some to link.
 */
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/row-claim-file-overlap-rule/project", import.meta.url)), PROJECT, { recursive: true });
mkdirSync(join(PROJECT, "node_modules", "left-pad"), { recursive: true });
/**
 * A recorded project and a host that declares no provider, set before the tool is imported: it resolves the project's declaration at import.
 */
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
const { depthEffort } = await import("../../ticket-mode/reviewer-gate/reviewer-invocation.ts");
/** Outside the cases that answer for it, the program whose `file` is `gh` is refused, as the run's own `gh` refuses it. */
const ghRefused: StandIn = ({ file }) => (file === "gh" ? { status: 1, stderr: "gh: refused\n" } : undefined);
after(standInForFile(ghRefused));

afterEach(() => forgetActivation());

test("depthEffort: light is low, full is high, normal is the profile's own", () => {
  assert.deepEqual(["light", "normal", "full", undefined].map((d) => depthEffort(d as never)), ["low", undefined, "high", undefined]);
});
