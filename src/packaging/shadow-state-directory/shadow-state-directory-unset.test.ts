import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { SHADOW_COPY_MARKER, SHADOW_STATE_DIR_ENV } from "../../host/host-config.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const FIXTURE_HOME = "/home/fixture";

/** A directory the way the runner leaves one, which nothing names. */
const root = realpathSync(temporaryDirectory("a11y-shadow-state-dir-"));
const copy = join(root, "copy");
mkdirSync(copy);
writeFileSync(join(copy, SHADOW_COPY_MARKER), "made by the runner\n");

/** The two paths are computed as their modules load, so the host (which declares no `stateDir`) and `HOME` are set before the load. */
const hostFile = join(root, "host.json");
const checkout = fileURLToPath(new URL("../fixtures/org-health/project", import.meta.url));
writeFileSync(hostFile, JSON.stringify({
  schema: 1, home: "/srv/acme", binDir: "/srv/acme/bin", primary: "widgets",
  projects: [{ id: "widgets", checkout }],
  gh: { workers: "/srv/acme/workers", leads: "/srv/acme/leads", leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "w1", role: "lead" }] },
}));
Object.assign(process.env, { HOME: FIXTURE_HOME, ATOMAUT_HOST: hostFile });
Reflect.deleteProperty(process.env, SHADOW_STATE_DIR_ENV);
const vocabulary = await import("../../work-gate/vocabulary.ts");
const queue = await import("../../ticket-mode/seat-prompt/handoff-queue.ts");

test("unset, and no host stateDir: the default directory, and the copy is not among the readings", () => {
  const both = [vocabulary.REVIEWER_STATE_DIR, queue.ledgerPathFrom([])];
  assert.equal(vocabulary.REVIEWER_STATE_DIR, `${FIXTURE_HOME}/.local/state/atomaut`);
  assert.ok(both.every((path) => !path.startsWith(copy)), "a copy exists on disk and nothing read it, because nothing named it");
});
