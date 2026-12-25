// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- host files are written into a temporary home, and no program is run
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// requires: history
import { test } from "node:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../packaging/host-units-project.ts";
import { parseHostConfig } from "../host/host-config.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { SHIPPED_DIR, TOOL_ENTRIES, shippedUnits } from "./shipped-unit-texts-and-declarations.ts";
import { UNIT_MODES } from "./unit-asks.ts";
import type { DeclaredHostConfig } from "./unit-asks.types.ts";
import assert from "node:assert/strict";

test("HEY-296: every unit template the tool ships says which modes use it, so a new unit has to choose", () => {
  const templates = TOOL_ENTRIES.filter((entry) => /\.(service|socket|timer)\.in$/.test(entry));
  assert.deepEqual(Object.keys(UNIT_MODES).toSorted((a, b) => a.localeCompare(b)), [...templates].toSorted((a, b) => a.localeCompare(b)));
});

const RECEIVER_UNIT = "a11ign-event-receiver.service";
const TUNNEL_UNIT = "a11ign-event-tunnel.service";
const FUNNEL = { source: "poll", tunnel: "tailscale-funnel", publicUrl: "https://agents.example.ts.net/webhook", receiver: { port: 8787, secretPath: "/home/h/secret", tunnel: "tailscale" } };
const exposureNamed = (provider: string) => ({ clones: { a: "/src/a" }, tickets: { providers: { exposure: { provider } } } });

/**
 * Which of the receiver and the tunnel a funnel host is shipped, when the project's host file (where the unit is told to look) holds `project` and the instance's holds `instance` (none when null).
 * `named` is whose file `ATOMAUT_HOST` names: an update names the instance's.
 */
function funnelUnits(project: unknown, instance: unknown, named: "project" | "instance" = "project"): string[] {
  const home = temporaryDirectory("unit-asks-");
  const checkout = join(home, "project");
  const projectFile = join(checkout, ".agent-org", "host.json");
  const instanceFile = join(home, ".atomaut", "host.json");
  mkdirSync(join(checkout, ".agent-org"), { recursive: true });
  writeFileSync(projectFile, typeof project === "string" ? project : JSON.stringify(project));
  mkdirSync(join(home, ".atomaut"));
  if (instance !== null) writeFileSync(instanceFile, JSON.stringify(instance));
  const declared = JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8")) as DeclaredHostConfig;
  const projects = declared.projects.map((each) => (each.id === declared.primary ? { id: each.id, checkout } : each));
  const host = parseHostConfig(JSON.stringify({ ...declared, projects, home, events: FUNNEL }), "unit-asks test host.json");
  const environment = { ATOMAUT_HOST: named === "instance" ? instanceFile : projectFile, HOME: home };
  const units = shippedUnits({ directory: SHIPPED_DIR, projectUnitsDir: null, prefix: "a11ign-", declaredKeys: new Set(), host, env: environment });
  return units.filter((unit) => unit === RECEIVER_UNIT || unit === TUNNEL_UNIT);
}

test("HEY-330: an update, which names the instance's host file, asks the file the tunnel's unit is told", () => {
  assert.deepEqual(funnelUnits(exposureNamed("local"), exposureNamed("tailscale"), "instance"), [RECEIVER_UNIT]);
});

test("HEY-330: an exposure that is switched off counts as local", () => {
  const off = { clones: { a: "/src/a" }, tickets: { providers: { exposure: { provider: "tailscale", enabled: false } } } };
  assert.deepEqual(funnelUnits(off, null), [RECEIVER_UNIT]);
});

test("HEY-296: a host whose exposure is `local` gets no tunnel, and keeps the receiver", () => {
  assert.deepEqual(funnelUnits(exposureNamed("local"), null), [RECEIVER_UNIT]);
  assert.deepEqual(funnelUnits({ clones: { a: "/src/a" } }, exposureNamed("local")), [RECEIVER_UNIT], "the instance's host file says it when the project's names none");
  assert.deepEqual(funnelUnits({ clones: { a: "/src/a" } }, null), [RECEIVER_UNIT], "neither names one, which resolves local");
});

test("HEY-296: a host whose exposure reaches the internet, or whose host file cannot be read, is shipped the tunnel", () => {
  assert.deepEqual(funnelUnits({ clones: { a: "/src/a" } }, exposureNamed("tailscale")), [RECEIVER_UNIT, TUNNEL_UNIT]);
  assert.deepEqual(funnelUnits("{ not json", null), [RECEIVER_UNIT, TUNNEL_UNIT], "it refuses by name when it runs");
});
