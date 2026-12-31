import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { attempt } from "../lib/attempt.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { resolveProviders } from "../ticket-mode/providers/providers.ts";
import { NO_MESSAGING_HELPERS, NO_PUBLISHING_HELPERS } from "./activation/code-host-slot.ts";
import { activatePlugins, activeCodeHost, forgetActivation, loadActive, PluginActivationRefusalError, realPluginDependencies } from "./active.ts";
import type { AccessorCall, AskActive, ProvidersAndCatalog, RefusedConcern } from "./active.types.ts";
import { receivingCodeHost } from "./contract-compatibility/code-host-answers.ts";
import { createFakeCodeHost } from "./fakes/code-host.ts";
import { fakePluginDependencies } from "./fakes/dependencies.ts";
import { createFakeTracker, fakeTicket } from "./fakes/tracker.ts";
import type { PluginModule } from "./manifest/module.types.ts";
import { buildCatalog, defaultCatalog } from "./registry.ts";
import type { PackageFiles } from "./registry.types.ts";

const ROOT = "/checkout";
const checkout = (concerns: Readonly<Record<string, string>>): PackageFiles => {
  const manifests = new Map(Object.entries(concerns).map(([name, concern]) => [`${ROOT}/plugins/${name}/package.json`, JSON.stringify({ agentOrg: { concern, contract: concern === "codeHost" ? "5.0" : (concern === "reviewer" ? "2.0" : "1.1"), description: `A ${concern}.`, entry: "index.ts" } })]));
  return { directories: (path) => (path === `${ROOT}/plugins` ? Object.keys(concerns).toSorted(compareCodeUnits) : []), text: (path) => manifests.get(path) ?? null, isFile: (path) => path.endsWith("/index.ts") };
};
const catalogOf = (concerns: Record<string, string>) => buildCatalog({ root: ROOT, files: checkout(concerns) });
const host = (providers: Record<string, unknown>) => ({ tickets: { providers } });
const urlOf = (name: string) => pathToFileURL(`${ROOT}/plugins/${name}/index.ts`).href;
const MY_TRACKER_URL = urlOf("my-tracker");
const MY_PUBLISHER_URL = urlOf("my-publisher");
const moduleOf = (create: PluginModule["create"]): PluginModule => ({ create, doctorChecks: () => [], onboardSteps: [] });
const importing = (modules: Readonly<Record<string, unknown>>) => async (url: string) => modules[url];
const security = (status: number, stderr: string) => fakePluginDependencies({ exec: () => ({ status, stdout: "", stderr }) });

test("the tracker core runs is the enabled tracker plugin's source, built with the deps core gives it", async () => {
  const catalog = catalogOf({ "my-tracker": "tracker" });
  const providers = resolveProviders(host({ tracker: { provider: "my-tracker" } }), catalog);
  const tracker = createFakeTracker([fakeTicket("MY-1")]);
  const seen: unknown[] = [];
  const dependencies = fakePluginDependencies({ pick: { team: "MY" } });
  const active = await loadActive(providers, catalog, { deps: dependencies, importModule: importing({ [MY_TRACKER_URL]: moduleOf((settings, given) => { seen.push([settings, given.pick]); return tracker; }) }) });
  assert.deepEqual([await active.tracker().read("MY-1"), await active.tracker().assigned()], [await tracker.read("MY-1"), await tracker.assigned()]);
  assert.equal(active.tracker(), active.tracker(), "one tracker stays one object to every caller");
  assert.deepEqual(seen, [[{}, { team: "MY" }]], "create is given the block's settings, and the board's pick scope through the deps");
  assert.deepEqual(active.loaded.map(({ plugin }) => plugin.name), ["my-tracker"]);
});

test("a plugin the loader refuses refuses the start, naming the concern, the plugin and why; a create that throws is one of them", async () => {
  const catalog = catalogOf({ "my-tracker": "tracker" });
  const providers = resolveProviders(host({ tracker: { provider: "my-tracker" } }), catalog);
  const throwing = moduleOf(() => { throw new Error("ticket mode: no Linear key in the Keychain under agent-org-linear"); });
  await assert.rejects(loadActive(providers, catalog, { deps: fakePluginDependencies(), importModule: importing({ [MY_TRACKER_URL]: throwing }) }),
    (error: unknown) => error instanceof PluginActivationRefusalError && error.message === "the tracker plugin my-tracker was refused: ticket mode: no Linear key in the Keychain under agent-org-linear");
  const noExports = { create: () => ({}) };
  await assert.rejects(loadActive(providers, catalog, { deps: fakePluginDependencies(), importModule: importing({ [MY_TRACKER_URL]: noExports }) }),
    /the tracker plugin my-tracker was refused: plugin my-tracker: index\.ts must export create, doctorChecks and onboardSteps/);
});

test("HEY-591: the refusal of a plugin whose create threw its stored secret says it without it, since it reaches the log", async () => {
  const built = catalogOf({ "my-tracker": "tracker" });
  const catalog = { ...built, plugins: built.plugins.map((plugin) => ({ ...plugin, settings: { token: { key: "tickets.providers.tracker.token", secret: "path", setCommand: "store {value|/keys/my.token}" } } })) } as unknown as typeof built;
  const providers = resolveProviders(host({ tracker: { provider: "my-tracker" } }), catalog);
  const throwing = moduleOf(() => { throw new Error("the tracker refused stored-token"); });
  await assert.rejects(loadActive(providers, catalog, { deps: fakePluginDependencies({ readFile: () => "stored-token\n" }), importModule: importing({ [MY_TRACKER_URL]: throwing }) }),
    (error: unknown) => error instanceof PluginActivationRefusalError && error.message === "the tracker plugin my-tracker was refused: the tracker refused <redacted>");
});

test("a block that names a plugin with no code to run on a host (a fake) is refused when its implementation is asked for, naming the block's concern and the plugin", async () => {
  const catalog = buildCatalog({ root: "/none", files: { directories: () => [], text: () => null, isFile: () => false } });
  const refusals = { tracker: ["tracker", "fake-tracker", "tracker"], codeHost: ["code host", "fake-codeHost", "codeHost"] } as const;
  for (const [concern, [label, fake, block]] of Object.entries(refusals)) {
    const active = await loadActive(resolveProviders(host({ [block]: { provider: fake } }), catalog), catalog, { deps: fakePluginDependencies(), importModule: importing({}) });
    assert.throws(() => (concern === "tracker" ? active.tracker() : active.codeHost()), (error: unknown) => error instanceof PluginActivationRefusalError
      && error.message === `the ${label} is ${fake}, which has no code to run on a host: name a bundled ${label} plugin in tickets.providers.${block} (\`atomaut plugin list\`)`);
  }
});

test("this checkout's Linear, GitHub and local plugins load from disk for the default host, and activation is once per process", async () => {
  forgetActivation();
  const providers = resolveProviders({ tickets: {} });
  const dependencies = fakePluginDependencies({ exec: () => ({ status: 0, stdout: "lin_api_x\n", stderr: "" }) });
  const first = activatePlugins(providers, defaultCatalog(), { deps: dependencies });
  const second = activatePlugins(resolveProviders(host({ tracker: { provider: "linear", workingState: "x" } })), defaultCatalog(), { deps: dependencies });
  assert.equal(first, second, "the second call returns the first's activation, whatever it is given");
  const active = await first;
  assert.deepEqual(active.loaded.map(({ plugin }) => [plugin.name, plugin.where]), [["linear", "bundled"], ["github", "bundled"], ["local", "bundled"]]);
  assert.equal(active.exposure().ports(), null, "the exposure is the bundled local's, which serves on loopback only");
  assert.equal(typeof active.tracker().assigned, "function");
  assert.equal(typeof active.codeHost().readPullFeedback, "function", "the code host is the bundled github's, built for the default host");
  forgetActivation();
  assert.notEqual(activatePlugins(providers, defaultCatalog(), { deps: dependencies }), first, "forgetting starts again");
  forgetActivation();
});

test("HEY-237: realPluginDeps hands working messaging and publishing helpers", () => {
  const directory = temporaryDirectory("active-");
  const { messaging, publishing } = realPluginDependencies({ reviewing: fakePluginDependencies().reviewing, env: {}, stateDir: directory, pick: "assigned" });
  assert.match(messaging.secretFileProblem(join(directory, "absent-token")) ?? "", /absent-token/, "the real check answers a problem with a file that is not there");
  assert.equal(messaging.readAnnouncementsChatId(null), undefined);
  assert.match(publishing.briefText({ dir: directory, prs: [], run: "publish" }), /./, "the real protocol writes a brief");
});

test("HEY-237: the helpers row mode's own code host is given refuse by name, and are plain functions that a plugin can destructure", () => {
  const { readChairman, redactingFetch } = NO_MESSAGING_HELPERS;
  assert.throws(() => readChairman("/c"), /the messaging helper readChairman is not loaded/);
  assert.throws(() => redactingFetch(() => Promise.resolve(new Response()), {} as never), /the messaging helper redactingFetch is not loaded/);
  assert.throws(() => NO_PUBLISHING_HELPERS.briefText({ dir: "/d", prs: [], run: "r" }), /the publishing helper briefText is not loaded/);
  assert.throws(() => NO_PUBLISHING_HELPERS.result("{}", "/d"), /the publishing helper result is not loaded/);
});

test("HEY-237: the fake's messaging and publishing helpers refuse by name and say what to inject", () => {
  const { messaging, publishing } = fakePluginDependencies();
  assert.throws(() => messaging.readSecretFile("/t"), /the messaging helper readSecretFile is not injected: a test that needs it gives `messaging: messagingHelpers\(\)`/);
  assert.throws(() => publishing.result("{}", "/d"), /the publishing helper result is not injected: a test that needs it gives `publishing: publishingHelpers\(\)`/);
});

test("A11-160: an activation narrowed to the code host builds it alone: the tracker's create, which reads a key, is never called, and a start that asks for everything is refused by it", async () => {
  const catalog = catalogOf({ "my-tracker": "tracker", "my-host": "codeHost" });
  const providers = resolveProviders(host({ tracker: { provider: "my-tracker" }, codeHost: { provider: "my-host" } }), catalog);
  const codeHost = createFakeCodeHost();
  const built: string[] = [];
  const modules = importing({
    [MY_TRACKER_URL]: moduleOf(() => { built.push("tracker"); throw new Error("no Linear key in the Keychain"); }),
    [urlOf("my-host")]: moduleOf(() => { built.push("code host"); return codeHost; }),
  });
  const narrowed = await loadActive(providers, catalog, { deps: fakePluginDependencies(), importModule: modules, blocks: ["codeHost"] });
  assert.equal(narrowed.codeHost(), receivingCodeHost(codeHost), "the plugin's object, as core receives its answers");
  assert.deepEqual(built, ["code host"], "the tracker was not built, so its key was not read");
  await assert.rejects(loadActive(providers, catalog, { deps: fakePluginDependencies(), importModule: modules }), /the tracker plugin my-tracker was refused: no Linear key in the Keychain/);
});

test("A11-162: an exposure always resolves: a block that is switched off runs the default, `local`, and a block that names a plugin with no code to run is refused by name", async () => {
  const off = resolveProviders(host({ exposure: { provider: "tailscale", enabled: false, tailnetPorts: { ui: 9500, terminal: 9501 } } }));
  const active = await loadActive(off, defaultCatalog(), { deps: fakePluginDependencies(), blocks: ["exposure"] });
  assert.deepEqual(active.loaded.map(({ plugin }) => plugin.name), ["local"], "the default is loaded, and tailscale's code is not");
  assert.equal(active.exposure().ports(), null);
  const fake = resolveProviders(host({ exposure: { provider: "fake-exposure" } }));
  const refused = await loadActive(fake, defaultCatalog(), { deps: fakePluginDependencies(), blocks: ["exposure"] });
  assert.throws(() => refused.exposure(), (error: unknown) => error instanceof PluginActivationRefusalError
    && error.message === "the exposure is fake-exposure, which has no code to run on a host: name a bundled exposure plugin in tickets.providers.exposure (`atomaut plugin list`)");
});

test("A11-162: an activation narrowed to the tracker and the code host builds no exposure, and says so when asked for one", async () => {
  const providers = resolveProviders(host({}));
  const active = await loadActive(providers, defaultCatalog(), { deps: fakePluginDependencies({ exec: () => ({ status: 0, stdout: "lin_api_x\n", stderr: "" }) }), blocks: ["tracker", "codeHost"] });
  assert.throws(() => active.exposure(), /the exposure was not built by this process: it asked for the other plugins only/);
});

test("A11-162: a plugin that cannot be built for the exposure refuses the start, naming it: a tailscale block with ports no exposure could serve on", async () => {
  const providers = resolveProviders(host({ exposure: { provider: "tailscale" } }));
  const broken = { ...providers, blocks: { ...providers.blocks, exposure: { ...providers.blocks.exposure, settings: { ...providers.blocks.exposure.settings, tailnetPorts: { value: { ui: 1, terminal: 1 }, at: "tickets.providers.exposure.tailnetPorts" } } } } };
  await assert.rejects(loadActive(broken, defaultCatalog(), { deps: fakePluginDependencies(), blocks: ["exposure"] }), /the exposure plugin tailscale was refused: tickets\.providers\.exposure\.tailnetPorts ui and terminal must be different ports/);
});

const PUBLISHING = { provider: "slack", run: "post {prs} into {dir}", connectors: ["^mcp__chat__send"] };

/** An import that records each module it is asked for and then imports it for real. */
const recording = () => {
  const urls: string[] = [];
  return { urls, importModule: async (url: string) => { urls.push(url); return import(url); } };
};

test("A11-161: with no publisher and no reviewer, or with each switched off, the accessors answer null and the plugins' code is not imported: none is the absence of an enabled plugin", async () => {
  for (const providers of [host({}), host({ publish: { ...PUBLISHING, enabled: false }, reviewer: { provider: "atomic", enabled: false } }), host({ publish: { provider: "none" }, reviewer: { provider: "none" } })]) {
    await assertNeitherImported(providers);
  }
});

/**
 * `providers` is a host with no publisher and no reviewer that is on: both accessors answer null, and neither plugin is imported.
 * @param providers the host file's providers, with no publisher or reviewer on
 */
async function assertNeitherImported(providers: ReturnType<typeof host>): Promise<void> {
  const { urls, importModule } = recording();
  const active = await loadActive(resolveProviders(providers), defaultCatalog(), { deps: fakePluginDependencies({ exec: () => ({ status: 0, stdout: "lin_api_x\n", stderr: "" }) }), importModule });
  assert.deepEqual([active.publisher(), active.reviewer()], [null, null], JSON.stringify(providers));
  assert.deepEqual(urls.filter((url) => /slack|atomic/.test(url)), [], "a plugin that is off is not imported");
}

test("A11-161: an enabled publisher and an enabled reviewer are the bundled plugins' implementations, built with the deps core gives them", async () => {
  const providers = resolveProviders(host({ publish: PUBLISHING, reviewer: { provider: "atomic" } }));
  const active = await loadActive(providers, defaultCatalog(), { deps: fakePluginDependencies({ exec: () => ({ status: 0, stdout: "lin_api_x\n", stderr: "" }) }) });
  assert.deepEqual(active.loaded.map(({ plugin }) => plugin.name), ["linear", "github", "slack", "atomic", "local"]);
  assert.deepEqual(active.publisher()?.connectors(), ["^mcp__chat__send"]);
  assert.deepEqual(active.publisher()?.agent(), { model: "haiku", effort: "low" });
  assert.equal(typeof active.reviewer()?.start, "function");
  assert.equal(typeof active.reviewer()?.load, "function");
});

test("A11-161: a block that is on and names a plugin with no code to run on a host (a fake) is refused when its implementation is asked for, and an activation that did not build it says so", async () => {
  const catalog = buildCatalog({ root: "/none", files: { directories: () => [], text: () => null, isFile: () => false } });
  for (const [block, label, fake, ask] of [["publish", "publisher", "fake-publisher", (active: Awaited<ReturnType<typeof loadActive>>) => active.publisher()], ["reviewer", "reviewer", "fake-reviewer", (active: Awaited<ReturnType<typeof loadActive>>) => active.reviewer()]] as const) {
    const providers = resolveProviders(host({ [block]: { provider: fake } }), catalog);
    await assertRefusedWhenAsked({ providers, catalog }, ask, { label, fake, block });
  }
});

async function assertRefusedWhenAsked(
  { providers, catalog }: ProvidersAndCatalog,
  ask: AskActive,
  { label, fake, block }: RefusedConcern,
): Promise<void> {
  const active = await loadActive(providers, catalog, { deps: fakePluginDependencies(), importModule: importing({}) });
  assert.throws(() => ask(active), (error: unknown) => error instanceof PluginActivationRefusalError
    && error.message === `the ${label} is ${fake}, which has no code to run on a host: name a bundled ${label} plugin in tickets.providers.${block} (\`atomaut plugin list\`)`);
  const narrowed = await loadActive(providers, catalog, { deps: fakePluginDependencies(), importModule: importing({}), blocks: ["codeHost"] });
  assert.throws(() => ask(narrowed), new RegExp(`the ${label} was not built by this process: it asked for the other plugins only`));
}

test("HEY-180: a load whose every refusal is final throws a final refusal, and one with any refusal a restart may mend throws a non-final one", async () => {
  const catalog = catalogOf({ "my-tracker": "tracker", "my-publisher": "publisher" });
  const providers = resolveProviders(host({ tracker: { provider: "my-tracker" }, publish: { provider: "my-publisher" } }), catalog);
  const final = moduleOf(() => { throw Object.assign(new Error("no key"), { final: true }); });
  const mendable = moduleOf(() => { throw new Error("keychain locked"); });
  const finalOf = async (modules: Record<string, unknown>) => {
    try {
      await loadActive(providers, catalog, { deps: fakePluginDependencies(), importModule: importing(modules) });
      return undefined;
    } catch (error) {
      return (error as PluginActivationRefusalError).final;
    }
  };
  assert.equal(await finalOf({ [MY_TRACKER_URL]: final, [MY_PUBLISHER_URL]: final }), true);
  assert.equal(await finalOf({ [MY_TRACKER_URL]: final, [MY_PUBLISHER_URL]: mendable }), false);
  assert.equal(await finalOf({ [MY_TRACKER_URL]: mendable, [MY_PUBLISHER_URL]: mendable }), false);
});

test("HEY-180: a fake or a built-in has no code to run on a host, and its accessor's refusal is final; an activation that did not build a concern refuses it non-final", async () => {
  const catalog = defaultCatalog();
  const refusalOf = (ask: AccessorCall): PluginActivationRefusalError => {
    const outcome = attempt(ask);
    assert.ok(!outcome.ok && outcome.error instanceof PluginActivationRefusalError, "it refuses");
    return outcome.error;
  };
  const fakeTracker = await loadActive(resolveProviders(host({ tracker: { provider: "fake-tracker" } }), catalog), catalog, { deps: fakePluginDependencies(), blocks: ["tracker"] });
  assert.equal(refusalOf(() => fakeTracker.tracker()).final, true);
  const fakeExposure = await loadActive(resolveProviders(host({ exposure: { provider: "fake-exposure" } })), catalog, { deps: fakePluginDependencies(), blocks: ["exposure"] });
  assert.equal(refusalOf(() => fakeExposure.exposure()).final, true);
  const narrowed = await loadActive(resolveProviders(host({})), catalog, { deps: fakePluginDependencies({ exec: () => ({ status: 0, stdout: "lin_api_x\n", stderr: "" }) }), blocks: ["tracker"] });
  assert.equal(refusalOf(() => narrowed.exposure()).final, false, "not built by this process is a caller's mistake, not the host file's");
  forgetActivation();
  assert.equal(refusalOf(() => activeCodeHost()).final, false);
});

test("HEY-180: through the real loader, the Linear plugin's missing Keychain item (status 44) refuses the start finally, and a locked Keychain (status 36) does not", async () => {
  const catalog = defaultCatalog();
  const providers = resolveProviders(host({ tracker: { provider: "linear" } }), catalog);
  const refusalOf = async (dependencies: ReturnType<typeof fakePluginDependencies>): Promise<PluginActivationRefusalError | null> => {
    try {
      await loadActive(providers, catalog, { deps: dependencies, blocks: ["tracker"] });
      return null;
    } catch (error) {
      return error as PluginActivationRefusalError;
    }
  };
  const missing = await refusalOf(security(44, "could not be found"));
  assert.ok(missing instanceof PluginActivationRefusalError && missing.final && /no Linear key in the Keychain under agent-org-linear/.test(missing.message));
  const locked = await refusalOf(security(36, "User interaction is not allowed."));
  assert.ok(locked instanceof PluginActivationRefusalError && !locked.final && /could not be read/.test(locked.message));
});
