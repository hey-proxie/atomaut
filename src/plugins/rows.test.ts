// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host is loaded from this checkout and every operation is handed a stub `run`; the children print what they read and nothing reaches GitHub
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { loadedCodeHost, forgetActivation, substituteCodeHost } from "./active.ts";
import { loadCodeHostSync } from "./activate-host-sync.ts";
import { createFakeCodeHost } from "./fakes/code-host.ts";
import { fakePluginDependencies } from "./fakes/dependencies.ts";
import { defaultCatalog, pluginNamed } from "./registry.ts";
import { rows } from "./rows.ts";
import { SRC } from "./rows.test.support.ts";

import type { DeferredCall } from "./conformance/suite.types.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
const DEPS = () => fakePluginDependencies();

/** A code host that serves ticket mode only: the fake, with no `rows`. */
const noRows = () => ({ ...createFakeCodeHost(), rows: undefined });

const hostText = (providers: Record<string, unknown>): string => JSON.stringify({ tickets: { providers } });

test("the GitHub plugin's module graph can be required, because it has no top-level `await`, and its rows are the ones a delegate calls", () => {
  const module = createRequire(import.meta.url)(join(SRC, "..", "plugins", "github", "index.ts"));
  assert.deepEqual(Object.keys(module).toSorted(compareCodeUnits), ["create", "doctorChecks", "keep", "onboardSteps"], "a graph with a top-level await is refused by require, and the load below would throw");
  const host = loadCodeHostSync(null, { env: {}, depsFor: DEPS });
  assert.equal(host.rows?.tracker, "github", "no host file names the default, which is the bundled GitHub plugin, built with its rows");
  assert.equal(typeof host.rows?.readRowsByLabel, "function");
});

test("a checkout with no bundled plugin says its plugins folder is missing, and not that the host file names the wrong plugin", () => {
  assert.throws(() => loadCodeHostSync(null, { env: {}, depsFor: DEPS, catalog: { plugins: [], refusals: [] } }), /this tool's checkout holds no bundled plugin: its plugins\/ folder is missing/);
});

test("a code host that is a fake, or a plugin of a contract major this atomaut does not read, is refused by name", () => {
  assert.throws(() => loadCodeHostSync(hostText({ codeHost: { provider: "fake-codeHost" } }), { env: {}, depsFor: DEPS }), /the code host is fake-codeHost, which has no code to run on a host: name a bundled code host plugin in tickets\.providers\.codeHost/);
  const github = pluginNamed(defaultCatalog(), "github")!;
  const catalog = { plugins: [{ ...github, contract: "1.0" }], refusals: [] };
  assert.throws(() => loadCodeHostSync(null, { env: {}, depsFor: DEPS, catalog }), /the code host plugin github was refused: .*1\.0/);
  const broken = { plugins: [{ ...github, entry: "package.json" }], refusals: [] };
  assert.throws(() => loadCodeHostSync(null, { env: {}, depsFor: DEPS, catalog: broken }), /the code host plugin github was refused/, "an entry that is not a plugin's module is refused too, and by name");
});

test("row mode uses the substituted code host, then the activated one, then the host file's, each once, and forgetting starts over", () => {
  fromNoneActivated(() => {
    const loaded = loadedCodeHost({});
    assert.equal(loadedCodeHost({}), loaded, "the host file's code host is loaded once per process");
    const fake = createFakeCodeHost();
    substituteCodeHost(fake);
    assert.equal(loadedCodeHost({}), fake, "a test's substitute comes first");
    forgetActivation();
    assert.notEqual(loadedCodeHost({}), fake, "forgetting takes the substitute away");
    assert.notEqual(loadedCodeHost({}), loaded, "and the one loaded on row mode's own, which is loaded again");
  });
});

/**
 * Runs `check` with nothing activated or substituted, and forgets again what it left.
 * @param check the code to run in between
 */
function fromNoneActivated(check: DeferredCall): void {
  try {
    forgetActivation();
    check();
  } finally {
    forgetActivation();
  }
}

test("a code host with no rows refuses a row-mode program by name, and the real one serves it", () => {
  fromNoneActivated(() => {
    substituteCodeHost(noRows());
    assert.throws(() => rows(), /row mode needs a code host that implements rows: .+ does not/);
  });
  assert.equal(rows().tracker, "github", "CONTROL: with the substitute gone the host file's code host serves them");
  forgetActivation();
});
