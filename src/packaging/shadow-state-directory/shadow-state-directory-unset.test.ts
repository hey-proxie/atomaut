import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { SHADOW_COPY_MARKER, SHADOW_STATE_DIR_ENV } from "../../host/host-config.ts";

const FIXTURE_HOME = "/home/fixture";

/** A directory the way the runner leaves one, which nothing names. */
const root = realpathSync(temporaryDirectory("a11y-shadow-state-dir-"));
const copy = join(root, "copy");
mkdirSync(copy);
writeFileSync(join(copy, SHADOW_COPY_MARKER), "made by the runner\n");

/** The four paths are computed as their modules load, so the host (which declares no `stateDir`) and `HOME` are set before the load. */
const hostFile = join(root, "host.json");
const checkout = fileURLToPath(new URL("../fixtures/org-health/project", import.meta.url));
writeFileSync(hostFile, JSON.stringify({
  schema: 1, home: "/srv/acme", binDir: "/srv/acme/bin", primary: "widgets",
  projects: [{ id: "widgets", checkout }],
  gh: { workers: "/srv/acme/workers", leads: "/srv/acme/leads", leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "w1", role: "lead" }] },
}));
Object.assign(process.env, { HOME: FIXTURE_HOME, ATOMAUT_HOST: hostFile });
delete process.env[SHADOW_STATE_DIR_ENV];
const gate = await import("../../work-gate/reads/read-memo-and-exit.ts");
const vocabulary = await import("../../work-gate/vocabulary.ts");
const shadow = await import("../../readings/shadow-gate.ts");
const wake = await import("../../wake/seat-reset.ts");

test("unset, and no host stateDir: the default directory, and the copy is not among the readings", () => {
  const four = [gate.DRAIN_MARKER, vocabulary.REVIEWER_STATE_DIR, shadow.LIVE_STATE_DIR, wake.ledgerPathFrom([])];
  assert.equal(vocabulary.REVIEWER_STATE_DIR, `${FIXTURE_HOME}/.cache/atomaut`);
  assert.ok(four.every((path) => !path.startsWith(copy)), "a copy exists on disk and nothing read it, because nothing named it");
});
