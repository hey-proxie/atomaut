// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- host files are written into a temporary home, and no program is run
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// requires: history
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../packaging/host-units-project.ts";
import { parseHostConfig } from "../host-config.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { SHIPPED_DIR, TOOL_ENTRIES, shippedUnits } from "./shipped-unit-texts-and-declarations.ts";
import { UNIT_MODES } from "./unit-asks.ts";

test("HEY-296: every unit template the tool ships says which modes use it, so a new unit has to choose", () => {
  const templates = TOOL_ENTRIES.filter((entry) => /\.(service|timer)\.in$/.test(entry));
  assert.deepEqual(Object.keys(UNIT_MODES).sort(), [...templates].sort());
});

const RECEIVER_UNIT = "a11ign-event-receiver.service";
const TUNNEL_UNIT = "a11ign-event-tunnel.service";
const FUNNEL = { source: "poll", tunnel: "tailscale-funnel", publicUrl: "https://agents.example.ts.net/webhook", receiver: { port: 8787, secretPath: "/home/h/secret", tunnel: "tailscale" } };
const exposureNamed = (provider: string) => ({ clones: { a: "/src/a" }, tickets: { providers: { exposure: { provider } } } });

/** Which of the receiver and the tunnel a funnel host is shipped, when the project's host file holds `project` and the instance's holds `instance` (none when null). */
function funnelUnits(project: unknown, instance: unknown): string[] {
  const home = tmpDir("unit-asks-");
  const projectFile = join(home, "project-host.json");
  writeFileSync(projectFile, typeof project === "string" ? project : JSON.stringify(project));
  mkdirSync(join(home, ".atomaut"));
  if (instance !== null) writeFileSync(join(home, ".atomaut", "host.json"), JSON.stringify(instance));
  const declared = JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8")) as Record<string, unknown>;
  const host = parseHostConfig(JSON.stringify({ ...declared, home, events: FUNNEL }), "unit-asks test host.json");
  const units = shippedUnits(SHIPPED_DIR, { projectUnitsDir: null, prefix: "a11ign-", declaredKeys: new Set(), host, env: { ATOMAUT_HOST: projectFile, HOME: home } });
  return units.filter((unit) => unit === RECEIVER_UNIT || unit === TUNNEL_UNIT);
}

test("HEY-296: a host whose exposure is `local` gets no tunnel, and keeps the receiver", () => {
  assert.deepEqual(funnelUnits(exposureNamed("local"), null), [RECEIVER_UNIT]);
  assert.deepEqual(funnelUnits({ clones: { a: "/src/a" } }, exposureNamed("local")), [RECEIVER_UNIT], "the instance's host file says it when the project's names none");
  assert.deepEqual(funnelUnits({ clones: { a: "/src/a" } }, null), [RECEIVER_UNIT], "neither names one, which resolves local");
});

test("HEY-296: a host whose exposure reaches the internet, or whose host file cannot be read, is shipped the tunnel", () => {
  assert.deepEqual(funnelUnits({ clones: { a: "/src/a" } }, exposureNamed("tailscale")), [RECEIVER_UNIT, TUNNEL_UNIT]);
  assert.deepEqual(funnelUnits("{ not json", null), [RECEIVER_UNIT, TUNNEL_UNIT], "it refuses by name when it runs");
});
