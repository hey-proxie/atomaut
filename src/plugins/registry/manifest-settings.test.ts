/** The settings a manifest declares. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { blockSettings, defaultCatalog, pluginNamed } from "../registry.ts";
import { catalogOf, entry, manifest, pluginOf, refusalFor, refusalOf } from "./manifest-catalog.test.support.ts";

test("a bundled plugin declares its settings as schema entries, keyed under its block", () => {
  const entry = { key: "tickets.providers.tracker.token", file: "host.json", group: "Tracker", type: "text", absent: "unset", default: null, explanation: "The token.", breaks: "Nothing reads.", edit: { editable: false, why: "secret" } };
  const catalog = catalogOf({ example: manifest({ settings: { token: entry } }) });
  assert.deepEqual(Object.keys(pluginNamed(catalog, "example")?.settings ?? {}), ["token"]);
  const wrongKey = catalogOf({ example: manifest({ settings: { token: { ...entry, key: "tickets.providers.codeHost.token" } } }) });
  assert.match(refusalOf(wrongKey, "example") ?? "", /agentOrg\.settings\.token\.key must be tickets\.providers\.tracker\.token/);
  assert.equal(pluginNamed(wrongKey, "example"), undefined, "a refused package is not in the catalog");
});

test("a setting named with a dot is a part of the setting before it, which the manifest must declare, and the block does not hold it", () => {
  const settings = { key: entry("tickets.providers.tracker.key"), "key.path": entry("tickets.providers.tracker.key.path") };
  const catalog = catalogOf({ example: manifest({ settings }) });
  const plugin = pluginNamed(catalog, "example");
  assert.deepEqual(Object.keys(plugin?.settings ?? {}), ["key", "key.path"], "both are drawn on the Settings page");
  assert.deepEqual(blockSettings(present(plugin, "the example plugin of the catalog")), ["key"], "and the block takes only the first");
  assert.match(refusalFor({ bad: manifest({ settings: { "key.path": settings["key.path"] } }) }, "bad"), /agentOrg\.settings\.key\.path is a part of key, which the manifest does not declare/);
});

test("A11-163: a manifest's secret setting must declare the command that sets it, since the Settings page shows it and never takes a secret", () => {
  const entry = { key: "tickets.providers.tracker.token", file: "host.json", group: "Tracker", type: "text", absent: "unset", default: null, secret: "path", explanation: "e", breaks: "b", edit: { editable: false, why: "w" } };
  assert.match(refusalFor({ bad: manifest({ settings: { token: entry } }) }, "bad"),
    /agentOrg\.settings\.token is a secret \(path\) and must declare setCommand, the exact command that sets it/);
  assert.match(refusalFor({ bad: manifest({ settings: { token: { ...entry, setCommand: "" } } }) }, "bad"), /must declare setCommand/, "an empty command is none");
  assert.match(refusalFor({ bad: manifest({ settings: { token: { ...entry, secret: undefined, setCommand: 7 } } }) }, "bad"), /agentOrg\.settings\.token\.setCommand must be the command as text/);
  const good = pluginOf({ ok: manifest({ settings: { token: { ...entry, setCommand: "pass insert example" } } }) }, "ok");
  assert.equal(good?.settings.token.setCommand, "pass insert example");
});

test("A11-445: a setting entered on the page must be a secret, entered as a token, whose command names where it goes by default", () => {
  const entry = { key: "tickets.providers.tracker.token", file: "host.json", group: "Tracker", type: "text", absent: "unset", default: null, secret: "path", setCommand: "write {value|~/.config/agent-org/x.key}", explanation: "e", breaks: "b", edit: { editable: false, why: "w" } };
  const refusal = (over: Record<string, unknown>) => refusalFor({ bad: manifest({ settings: { token: { ...entry, ...over } } }) }, "bad");
  assert.match(refusal({ enter: "file" }), /agentOrg\.settings\.token\.enter must be "token", not "file"/);
  assert.match(refusal({ enter: "token", secret: undefined }), /agentOrg\.settings\.token\.enter is for a secret/);
  assert.match(refusal({ enter: "token", setCommand: "write {value}" }), /agentOrg\.settings\.token\.enter needs setCommand to name where the secret goes by default/);
  assert.equal(pluginOf({ ok: manifest({ settings: { token: { ...entry, enter: "token" } } }) }, "ok")?.settings.token.enter, "token");
});

test("HEY-239: a setting the page asks for at install must give the value it suggests as non-empty text, and the bundled telegram asks for its two files", () => {
  const entry = { key: "tickets.providers.tracker.token", file: "host.json", group: "Tracker", type: "text", absent: "unset", default: null, explanation: "e", breaks: "b", edit: { editable: false, why: "w" } };
  const refusal = (atInstall: unknown) => refusalFor({ bad: manifest({ settings: { token: { ...entry, atInstall } } }) }, "bad");
  for (const atInstall of ["", 7, true, null, ["x"]]) assert.match(refusal(atInstall), /agentOrg\.settings\.token\.atInstall must be the value the page suggests, as non-empty text/, JSON.stringify(atInstall));
  assert.equal(pluginOf({ ok: manifest({ settings: { token: { ...entry, atInstall: "~/x" } } }) }, "ok")?.settings.token.atInstall, "~/x");
  const telegram = present(pluginNamed(defaultCatalog(), "telegram"), "the bundled telegram plugin");
  assert.deepEqual(Object.entries(telegram.settings).filter(([, setting]) => setting.atInstall !== undefined).map(([name, setting]) => [name, setting.atInstall]),
    [["tokenFile", "~/.config/agent-org/telegram-token"], ["chairmanFile", "~/.config/agent-org/telegram-chairman.json"]]);
});

test("HEY-268: a placeholder must be text in angle brackets, and not beside atInstall", () => {
  const entry = { key: "tickets.providers.tracker.token", file: "host.json", group: "Tracker", type: "text", absent: "unset", default: null, explanation: "e", breaks: "b", edit: { editable: false, why: "w" } };
  const refusal = (over: Record<string, unknown>) => refusalFor({ bad: manifest({ settings: { token: { ...entry, ...over } } }) }, "bad");
  for (const placeholder of ["", "your value", "<your value", "your value>", 7, true, null, ["<x>"]]) {
    assert.match(refusal({ placeholder }), /agentOrg\.settings\.token\.placeholder must be text in angle brackets/, JSON.stringify(placeholder));
  }
  assert.match(refusal({ placeholder: "<x>", atInstall: "~/x" }), /agentOrg\.settings\.token declares both atInstall and placeholder/);
  assert.equal(pluginOf({ ok: manifest({ settings: { token: { ...entry, placeholder: "<x>" } } }) }, "ok")?.settings.token.placeholder, "<x>");
});
