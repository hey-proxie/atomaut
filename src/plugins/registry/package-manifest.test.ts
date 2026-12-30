/** The name, setup words and dependencies of a bundled package's manifest. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { pluginNamed } from "../registry.ts";
import { catalogOf, manifest, pluginOf, refusalFor, refusalOf, ROOT } from "./manifest-catalog.test.support.ts";

test("agentOrg.setUp is the plugin's setup words when present, and is optional", () => {
  const catalog = catalogOf({ words: manifest({ setUp: "Example connected as the tracker" }), plain: manifest() });
  assert.equal(pluginNamed(catalog, "words")?.setUp, "Example connected as the tracker");
  assert.equal(pluginNamed(catalog, "plain")?.setUp, undefined, "a plugin with none is said by its description");
  assert.equal("setUp" in (pluginNamed(catalog, "plain") ?? {}), false);
});

test("a bundled package that declares dependencies is refused by name, since a host's install would not install them", () => {
  const catalog = catalogOf({ example: { ...manifest(), dependencies: { "left-pad": "1.3.0", zod: "3.0.0" } } });
  assert.equal(pluginNamed(catalog, "example"), undefined);
  assert.equal(refusalOf(catalog, "example"), "plugin example: package.json declares dependencies (left-pad, zod), which a host's install does not install: a bundled plugin imports core's types only and declares none (ADR 0001)");
  assert.notEqual(pluginOf({ example: { ...manifest(), dependencies: {} } }, "example"), undefined, "an empty dependencies object declares none");
});

test("A11-161: agentOrg.name gives a package's plugin its name, the directory's is the default, a name that cannot be one is refused, and a clash is refused by name", () => {
  const catalog = catalogOf({ "atomic-reviewer": manifest({ concern: "reviewer", name: "atomic" }), slack: manifest({ concern: "publisher" }) });
  const atomic = pluginNamed(catalog, "atomic");
  assert.deepEqual([atomic?.where, atomic?.dir, pluginNamed(catalog, "atomic-reviewer")], ["bundled", `${ROOT}/plugins/atomic-reviewer`, undefined], "the plugin is `atomic`, from a folder that is not named so");
  assert.equal(pluginNamed(catalog, "slack")?.dir, `${ROOT}/plugins/slack`, "with no name, the directory's is the plugin's");
  assert.match(refusalFor({ other: manifest({ name: "Atomic" }) }, "Atomic"), /its agentOrg\.name must be lower-case letters, digits and hyphens/);
  assert.match(refusalFor({ other: manifest({ name: 7 }) }, "other"), /agentOrg\.name must be the plugin's name as text/);
  const clash = catalogOf({ "atomic-reviewer": manifest({ concern: "reviewer", name: "atomic" }), "atomic-two": manifest({ concern: "reviewer", name: "atomic" }) });
  assert.match(refusalOf(clash, "atomic") ?? "", /plugin atomic is named twice, and plugin names are unique: the bundled plugin is refused, and the one found first stays/);
  assert.equal(pluginNamed(clash, "atomic")?.dir, `${ROOT}/plugins/atomic-reviewer`, "the one found first stays");
});

test("a plugin's name is its directory name, and a name that cannot be one is refused", () => {
  assert.match(refusalFor({ Example: manifest() }, "Example"), /its directory name must be lower-case letters, digits and hyphens/);
});
