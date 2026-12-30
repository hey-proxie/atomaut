/** What the leaving plugin's module is loaded with, and what it can release. */

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { buildCatalog } from "../../registry.ts";
import type { BuiltWith } from "../cli-tailscale-release.types.ts";
import { loadOutgoing } from "./outgoing.ts";

const TAILNET = "agents.tail1234.ts.net";

test("A11-162: the plugin a command leaves is loaded from its entry module, asked its name, and a release that throws is a refusal with its words, not a crash", async () => {
  const catalog = buildCatalog();
  const tailscale = present(catalog.plugins.find(({ name }) => name === "tailscale"), "the tailscale plugin of the catalog");
  const urls: string[] = [];
  const throwing = async (url: string) => { urls.push(url); return { create: () => ({ machineName: async () => TAILNET }), doctorChecks: () => [], onboardSteps: [], release: () => { throw new Error("tickets.providers.exposure.tailnetPorts ui and terminal must be different ports"); } }; };
  const outgoing = await loadOutgoing(tailscale, { tailnetPorts: { ui: 1, terminal: 1 } }, { stateDir: "/srv/state", importModule: throwing });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /\/plugins\/tailscale\/index\.ts$/);
  assert.equal(outgoing.machineName, TAILNET);
  assert.deepEqual(outgoing.release(), { ok: false, detail: "tickets.providers.exposure.tailnetPorts ui and terminal must be different ports" });
  const quiet = await loadOutgoing(tailscale, {}, { stateDir: "/srv/state", importModule: async () => ({ create: () => ({}), doctorChecks: () => [], onboardSteps: [] }) });
  assert.deepEqual([quiet.machineName, quiet.release()], [null, { ok: true, detail: "" }], "a plugin with no release has nothing to release, and one that cannot be built has no name");
  const fake = await loadOutgoing(present(catalog.plugins.find(({ name }) => name === "fake-publisher"), "the fake-publisher plugin of the catalog"), {}, { stateDir: "/srv/state", importModule: async () => { throw new Error("a fake's code is not imported"); } });
  assert.deepEqual([fake.machineName, fake.release()], [null, { ok: true, detail: "" }]);
});

test("A11-162: a plugin with nothing to release is not built to be left: a messaging plugin does not read its secret files to be disabled", async () => {
  const telegram = present(buildCatalog().plugins.find(({ name }) => name === "telegram"), "the telegram plugin of the built catalog");
  const outgoing = await loadOutgoing(telegram, { tokenFile: "~/not-resolved" }, { stateDir: "/srv/state", importModule: async () => ({ create: () => { throw new Error("create reads the token file"); }, doctorChecks: () => [], onboardSteps: [] }) });
  assert.deepEqual([outgoing.machineName, outgoing.release()], [null, { ok: true, detail: "" }]);
});

test("HEY-600: loadOutgoing builds the plugin with the state directory it is given", async () => {
  const tailscale = present(buildCatalog().plugins.find(({ name }) => name === "tailscale"), "the tailscale plugin of the catalog");
  const built: string[] = [];
  const module = { create: (_settings: unknown, dependencies: BuiltWith) => { built.push(dependencies.stateDir); return {}; }, doctorChecks: () => [], onboardSteps: [], release: () => ({ ok: true, detail: "" }) };
  await loadOutgoing(tailscale, {}, { stateDir: join("/srv", "state"), importModule: async () => module });
  assert.deepEqual(built, ["/srv/state"]);
});
