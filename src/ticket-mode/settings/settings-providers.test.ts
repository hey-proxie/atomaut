/**
 * The host file's providers block: a provider is switched off with `enabled: false`, its settings are still checked, and the publisher, reviewer and exposure follow it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Catalog } from "../../plugins/manifest.types.ts";
import { buildCatalog } from "../../plugins/registry.ts";
import { clones, PUBLISH_RUN } from "../settings-view/settings-fixture.ts";
import { parseTicketSettings } from "./settings-parse.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";

/**
 * The settings a publisher block with the given fields gives the board.
 * @param publish the publisher block's fields
 */
const publisherSettingsOf = (publish: Record<string, unknown>) => parseTicketSettings({ clones, tickets: { providers: { publish } } });

/** The settings the given `tickets` block gives the board. */
const settingsOf = (tickets: Record<string, unknown>) => parseTicketSettings({ clones, tickets });

/** The reviewer the given `tickets` block gives the board, and whether it is required. */
const read = (tickets: Record<string, unknown>) => { const settings = settingsOf(tickets); return [settings.reviewer, settings.reviewerRequired]; };

/** The `when` the publisher of the given `tickets` block gives the board. */
const whenOf = (tickets: Record<string, unknown>) => parseTicketSettings({ clones, tickets }).publishWhen;

test("A11-158: disabling the publisher gives the board no publisher, and enabling gives back the one the file kept", () => {
  assert.deepEqual(publisherSettingsOf({ provider: "slack", run: PUBLISH_RUN, connectors: ["^mcp__slack__send"] }).publish, { run: PUBLISH_RUN, model: "haiku", effort: "low", connectors: ["^mcp__slack__send"] });
  assert.equal(publisherSettingsOf({ provider: "slack", run: PUBLISH_RUN, enabled: false }).publish, null);
  assert.deepEqual(publisherSettingsOf({ provider: "slack", run: PUBLISH_RUN, enabled: true }).publish?.run, PUBLISH_RUN);
});

test("publishWhen is the publisher block's `when` when it holds one, else ready-to-merge, under any provider, none and a disabled one included", () => {
  assert.equal(whenOf({}), "ready-to-merge", "no block: today's behaviour");
  assert.equal(whenOf({ providers: { publish: { provider: "slack", run: PUBLISH_RUN } } }), "ready-to-merge", "a publisher with no `when`");
  assert.equal(whenOf({ publish: { run: PUBLISH_RUN } }), "ready-to-merge", "the old tickets.publish");
  assert.equal(whenOf({ providers: { publish: { provider: "slack", run: PUBLISH_RUN, when: "awaiting-review" } } }), "awaiting-review");
  assert.equal(whenOf({ providers: { publish: { provider: "slack", run: PUBLISH_RUN, when: "ready-to-merge" } } }), "ready-to-merge");
  assert.equal(whenOf({ providers: { publish: { provider: "slack", run: PUBLISH_RUN, enabled: false, when: "awaiting-review" } } }), "awaiting-review", "a disabled publisher keeps it");
  assert.equal(whenOf({ providers: { publish: { provider: "none", when: "awaiting-review" } } }), "awaiting-review", "`when` is valid under none");
});

test("A11-158: disabling the reviewer starts none, and disabling the tailscale exposure serves the board on loopback only", () => {
  assert.equal(parseTicketSettings({ clones, tickets: { providers: { reviewer: { provider: "atomic" } } } }).reviewer, "atomic");
  assert.equal(parseTicketSettings({ clones, tickets: { providers: { reviewer: { provider: "atomic", enabled: false } } } }).reviewer, null);
  assert.deepEqual(parseTicketSettings({ clones, tickets: { providers: { exposure: { provider: "tailscale" } } } }).providers.blocks.exposure.enabled, true);
  assert.equal(parseTicketSettings({ clones, tickets: { providers: { exposure: { provider: "tailscale", enabled: false } } } }).providers.blocks.exposure.enabled, false);
  assert.throws(() => parseTicketSettings({ clones, tickets: { providers: { exposure: { provider: "tailscale", enabled: false, tailnetPorts: { ui: 9443, terminal: 9443 } } } } }),
    (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === "tickets.providers.exposure.tailnetPorts", "a disabled exposure's ports are still validated");
});

test("A11-158: disabling the only tracker or code host refuses the host file at start, by name", () => {
  assert.throws(() => parseTicketSettings({ clones, tickets: { providers: { tracker: { provider: "linear", enabled: false } } } }),
    (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === "tickets.providers.tracker.enabled" && /linear is the only tracker/.test(error.message));
  assert.throws(() => parseTicketSettings({ clones, tickets: { providers: { codeHost: { provider: "github", enabled: false } } } }),
    (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === "tickets.providers.codeHost.enabled" && /github is the only code host/.test(error.message));
});

test("A11-158: a plugin of an unsupported contract major is refused at start, by the catalog the reader is given", () => {
  const catalog = buildCatalog({ root: "/none", files: { directories: () => [], text: () => null, isFile: () => false } });
  const unread: Catalog = { ...catalog, plugins: catalog.plugins.map((plugin) => (plugin.name === "fake-tracker" ? { ...plugin, contract: "2.0" } : plugin)) };
  assert.throws(() => parseTicketSettings({ clones, tickets: { providers: { tracker: { provider: "fake-tracker" } } } }, { home: "/home/me", machine: "machine", catalog: unread }),
    (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === "tickets.providers.tracker.provider" && /plugin fake-tracker implements tracker contract 2\.0; this atomaut reads tracker 1\.x/.test(error.message));
});

test("A11-161: reviewerRequired is the block's `required` when it holds one, else true when the block or the old tickets.reviewer names a reviewer plugin (enabled or not), else false: no host file is migrated", () => {
  assert.deepEqual(read({}), [null, false], "no block: the work instance, where people review");
  assert.deepEqual(read({ reviewer: "atomic" }), ["atomic", true], "the old key names the reviewer: the personal instance, as the live host file has it");
  assert.deepEqual(read({ providers: { reviewer: { provider: "atomic" } } }), ["atomic", true]);
  assert.deepEqual(read({ providers: { reviewer: { provider: "atomic", enabled: false } } }), [null, true], "switched off, a machine that names a reviewer still requires one");
  assert.deepEqual(read({ providers: { reviewer: { provider: "none" } } }), [null, false]);
  assert.deepEqual(read({ providers: { reviewer: { provider: "none", required: true } } }), [null, true], "`required` is valid under none, and decides");
  assert.deepEqual(read({ providers: { reviewer: { provider: "atomic", required: false } } }), ["atomic", false], "and it overrides the default under a plugin");
  assert.deepEqual(read({ providers: { reviewer: { provider: "atomic", enabled: false, required: false } } }), [null, false]);
  assert.deepEqual(read({ reviewer: "atomic", providers: { reviewer: { provider: "atomic", required: false } } }), ["atomic", false], "the block's value wins over the alias's default");
});
