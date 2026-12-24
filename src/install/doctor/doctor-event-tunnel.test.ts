// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the host and its exposure are handed in, and no `gh` runs
/** HEY-340: `doctor` says in one row why a tunnel the host asks for is off, and what setting turns it on */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseHostConfig } from "../../host/host-config.ts";
import { PROJECT_ROOT } from "../../packaging/host-units-project.ts";
import { eventTunnelRows, readEventTunnel } from "./doctor-event-tunnel.ts";

const base = parseHostConfig(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8"), "doctor-event-tunnel test host.json");

type Asked = Readonly<{ tunnel?: "tailscale-funnel" | "none"; exposure?: string; noProject?: boolean }>;

const rowsFor = ({ tunnel = "tailscale-funnel", exposure = "local", noProject = false }: Asked = {}) =>
  eventTunnelRows({ read: () => readEventTunnel({ host: { ...base, events: { source: "poll", tunnel } as never }, exposureProvider: () => exposure }), noProject });

test("a funnel on a local exposure is one ok row with the cause and the setting", async () => {
  const [row, ...more] = await rowsFor();

  assert.equal(more.length, 0);
  assert.deepEqual([row.name, row.ok], ["event tunnel", true]);
  assert.match(row.detail, /^off: this host's exposure is `local`, which serves on loopback only.*set tickets\.providers\.exposure\.provider to "tailscale" in .*host\.json \(with no `enabled: false` on that block\) and run `atomaut update`$/);
});

test("no row with an internet exposure, with no tunnel asked for, or on a ticket-only host", async () => {
  assert.deepEqual(await rowsFor({ exposure: "tailscale" }), []);
  assert.deepEqual(await rowsFor({ tunnel: "none" }), []);
  assert.deepEqual(await rowsFor({ noProject: true }), []);
});

test("a reading that throws, or no reader, gives no row", async () => {
  assert.deepEqual(await eventTunnelRows({ read: async () => { throw new Error("no host file"); }, noProject: false }), []);
  assert.deepEqual(await eventTunnelRows({ read: undefined, noProject: false }), []);
});
