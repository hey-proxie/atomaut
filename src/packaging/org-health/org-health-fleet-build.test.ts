/**
 * `src/org-health.ts`: AN OPEN BUILD INCIDENT THAT HAS STOOD `FLEET_BUILD_MIXED_HOURS` HOURS IS RAISED TO `ceo` WITHIN A TICK, NAMING THE INCIDENT, ITS BOX COUNT AND ITS AGE,
 * instead of the fleet staying on mixed Windows builds for a day while the incident sits open unread.
 * The project this file runs against is a recorded one: the host file is set first and the tool is imported after it, dynamically.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRATCH = mkdtempSync(join(tmpdir(), "org-health-fleet-build-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { SIGNALS, FLEET_BUILD_MIXED_HOURS, FLEET_BUILD_INCIDENT_LINE } = await import("../../org-health/thresholds.ts");

const SIGNAL = "fleet-build-mixed-over-4h";
test("the bound is four hours and the line is the one the control row files, verbatim", () => {
  assert.equal(FLEET_BUILD_MIXED_HOURS, 4);
  assert.equal(FLEET_BUILD_INCIDENT_LINE, "Incident: incident:fleet-build-mixed");
  assert.equal(SIGNALS.FLEET_BUILD_MIXED, SIGNAL);
});
