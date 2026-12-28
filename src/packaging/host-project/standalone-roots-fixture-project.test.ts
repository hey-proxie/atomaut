/**
 * `$ATOMAUT_HOST` names a scratch project, and every module's root-derived value is read from it. Those modules fix their project at import, so this
 * file sets the variable before it imports any of them, and one process serves one project. The copied `tool/src` layout is `standalone-roots.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { fixtureProject, MODULES, removeScratch, rootListing, writeHost } from "./standalone-roots.test.support.ts";
import type { HostProjects } from "./standalone-roots.types.ts";

after(removeScratch);

/** The TOOL's own `src`, which the modules are in. */
const SRC = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
/** The directory above `tool/`, where a module that counted directories up from itself would land. */
const ABOVE_TOOL = dirname(dirname(SRC));

/** The checkout of the project this process was launched with, read from its host file so that nothing fixes it at import. */
function launchedCheckout(): string {
  const host: HostProjects = JSON.parse(readFileSync(process.env.ATOMAUT_HOST as string, "utf8"));
  return (host.projects.find((project) => project.id === host.primary) as HostProjects["projects"][number]).checkout;
}

const repository = launchedCheckout();
const checkout = fixtureProject(repository);
process.env.ATOMAUT_HOST = writeHost(repository, checkout);
const { standInRootListing } = await import("../../region-paths/root-file-reading.ts");
standInRootListing(rootListing);

for (const module of MODULES) {
  test(`${module.name}: with $ATOMAUT_HOST set, the fixture checkout and not the directory above tool/`, async () => {
    const got = module.read(await module.load());
    assert.deepEqual(got, module.expectedInFixture(checkout));
    assert.notDeepEqual(got, ABOVE_TOOL, "that is the up-three answer");
  });
}
