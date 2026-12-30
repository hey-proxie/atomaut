import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PluginDependencies } from "../../plugins/manifest/dependencies.types.ts";
import type { PluginModule } from "../../plugins/manifest/module.types.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { pluginsApi } from "./plugins-api.ts";
import type { PluginsSeam, Quoting } from "./plugins-api.types.ts";
import { FRESH_MS } from "./plugins-api/page-setup.ts";

const LINEAR = present(defaultCatalog().plugins.find(({ name }) => name === "linear"), "the linear plugin in the catalog");
const BLOCKS = { tracker: { provider: "linear", enabled: true }, codeHost: { provider: "github", enabled: true }, exposure: { provider: "tailscale", port: 5000 } };
const SECRET_TOKEN = "lin_api_0a1b2c3d4e5fWRITEONLY";
const OLD_TOKEN = "lin_api_0a1b2c3d4e5fREPLACED";

/** Lets the checks started reach the plugin, or the checks released be kept. */
const settle = () => new Promise((done) => { setTimeout(done, 20); });

const linearDetails = async (api: ReturnType<typeof pluginsApi>) => {
  const answer = await api.read();
  return { answer, details: present(answer.concerns.flatMap(({ plugins }) => plugins).find(({ name }) => name === "linear"), "linear in the answer").checks.map(({ detail }) => detail) };
};

/**
 * The page's API over a tracker key file, with a linear plugin whose check quotes the file as it was when the check started, on a clock the test moves. `script.next` says what the next run does:
 * answer, never finish, wait until released, or throw what it read.
 * @param over the parts of the page's seam the test sets
 */
function quotingApi(over: Partial<PluginsSeam> = {}) {
  const home = temporaryDirectory("plugins-api-home-");
  const keyFile = join(home, "linear.key");
  const script: Quoting = { next: "answer", runs: 0, release: () => undefined, reads: keyFile, quotes: null };
  const logged: string[] = [];
  const clock = { at: 0 };
  const doctorChecks = () => {
    script.runs += 1;
    const read = script.quotes ?? (existsSync(script.reads) ? readFileSync(script.reads, "utf8").trim() : "no key");
    const rows = [{ name: "tracker key", ok: false, detail: `Linear refused ${read}`, fix: `replace ${read}` }];
    if (script.next === "answer") return rows;
    if (script.next === "throw") throw new Error(`Linear refused ${read}`);
    return new Promise((done) => { if (script.next === "held") script.release = () => done(rows); });
  };
  const module = { doctorChecks } as unknown as PluginModule;
  const providers = { ...BLOCKS, tracker: { provider: "linear", enabled: true, key: { path: keyFile } } };
  const seam: PluginsSeam = { load: async () => ({ loaded: [], unbuilt: [{ plugin: LINEAR, module }], refusals: [] }), log: (line) => { logged.push(line); }, now: () => clock.at, ...over };
  const page = () => apiOver(providers, seam);
  const { api, write } = page();
  const store = (value: string) => writeFileSync(keyFile, `${value}\n`);
  return { api, page, write, providers, home, keyFile, script, logged, clock, store };
}

/**
 * The page's API over a scratch host file of `providers`, with no real program: `seam` is laid over stand-ins that load nothing and read no messaging key.
 * @param providers the provider blocks written to the host file
 * @param seam the injected parts of the API
 */
function apiOver(providers: object, seam: PluginsSeam) {
  const directory = temporaryDirectory("plugins-api-redaction-");
  const hostPath = join(directory, "host.json");
  const declared = (blocks: object) => ({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory, tickets: { providers: blocks } });
  const write = (blocks: object) => writeFileSync(hostPath, JSON.stringify(declared(blocks)));
  write(providers);
  const api = pluginsApi({ hostPath, settings: parseTicketSettings(declared(BLOCKS)), seam: {
    load: async () => ({ loaded: [], unbuilt: [], refusals: [] }), messaging: { state: async () => ({ provider: null, why: "off" }) as const, checks: async () => [] }, version: "v1.2.3",
    log: () => undefined, secrets: { home: directory, platform: "linux" },
    claude: { record: "/record.json", read: () => JSON.stringify({ version: 2, plugins: {} }), exists: () => false, onPath: () => true, agentOrgVersion: () => "0.300.0" },
    ...seam,
  } });
  return { api, write };
}

/**
 * Checks that the row, the whole answer and the log say what was quoted, with no stored value in any.
 * @param api the page read
 * @param logged what the board has logged
 * @param detail what the row says
 */
async function assertRedacted(api: ReturnType<typeof pluginsApi>, logged: readonly string[], detail = "Linear refused <redacted>") {
  const { answer, details } = await linearDetails(api);
  assert.deepEqual(details, [detail]);
  for (const [what, text] of [["the answer", JSON.stringify(answer)], ["the log", logged.join("\n")]]) {
    for (const value of [SECRET_TOKEN, OLD_TOKEN]) assert.equal(text.includes(value), false, `${what} does not carry ${value}`);
  }
  assert.ok(logged.some((line) => line.includes("<redacted>")), "the log said the failing row");
}

test("HEY-591: a stale read runs the checks again, and what they quote of the stored secret is redacted", async () => {
  const { api, script, logged, clock, store } = quotingApi();
  store(SECRET_TOKEN);
  await api.check();
  clock.at += FRESH_MS;
  await api.read();
  await settle();
  assert.equal(script.runs, 2);
  await assertRedacted(api, logged);
});

test("HEY-591: the re-run of a late check is redacted", async () => {
  const { api, script, logged, store } = quotingApi({ limitMs: 50, rerunMs: 100 });
  store(SECRET_TOKEN);
  script.next = "late";
  await api.check();
  script.next = "answer";
  await new Promise((done) => { setTimeout(done, 300); });
  assert.equal(script.runs, 2, "run again by itself");
  await assertRedacted(api, logged);
});

test("HEY-591: Retry is redacted", async () => {
  const { api, script, logged, store } = quotingApi();
  await api.check();
  store(SECRET_TOKEN);
  await api.read({ check: true });
  await settle();
  assert.equal(script.runs, 2);
  await assertRedacted(api, logged);
});

test("HEY-591: the first run after a restart is redacted", async () => {
  const { page, script, logged, store } = quotingApi();
  store(SECRET_TOKEN);
  const restarted = page().api;
  await restarted.check();
  assert.equal(script.runs, 1);
  await assertRedacted(restarted, logged);
});

test("HEY-591: a run that began on a secret replaced before it ended shows neither value, and nor does the next", async () => {
  const { api, script, logged, store } = quotingApi();
  store(OLD_TOKEN);
  script.next = "held";
  const run = api.check();
  await settle();
  store(SECRET_TOKEN);
  script.release();
  await run;
  await assertRedacted(api, logged);
  script.next = "answer";
  await api.check();
  await assertRedacted(api, logged);
});

test("HEY-591: a saved secret that is replaced again within one run is redacted though neither reading of the file sees it", async () => {
  const { api, script, logged, store } = quotingApi({ secrets: { home: "/nowhere", platform: "linux" } });
  store(OLD_TOKEN);
  script.quotes = SECRET_TOKEN;
  const done = await api.secretChecks({ name: "linear", setting: "key.path", value: SECRET_TOKEN, base: "" });
  assert.deepEqual(done.checks?.map((row) => row.detail), ["Linear refused <redacted>"]);
  await assertRedacted(api, logged);
});

test("HEY-591: an error a check throws is redacted as its words are", async () => {
  const { api, script, logged, store } = quotingApi();
  store(SECRET_TOKEN);
  script.next = "throw";
  await api.check();
  await assertRedacted(api, logged, "its checks could not run: Linear refused <redacted>");
});

test("HEY-591: an error the messaging plugin's check throws is redacted in the messaging failure", async () => {
  const home = temporaryDirectory("plugins-api-home-");
  const tokenFile = join(home, ".config", "agent-org", "telegram-token");
  mkdirSync(join(home, ".config", "agent-org"), { recursive: true });
  writeFileSync(tokenFile, `${SECRET_TOKEN}\n`);
  const messaging = { state: async () => ({ provider: "telegram", enabled: true, settings: { tokenFile: "~/.config/agent-org/telegram-token" } }) as const,
    checks: async () => { throw new Error(`Telegram refused ${readFileSync(tokenFile, "utf8").trim()}`); } };
  const { api } = apiOver(BLOCKS, { messaging, secrets: { home, platform: "linux" } });
  await api.check();
  const answer = await api.read();
  assert.equal(answer.messagingFailure?.why, "Telegram refused <redacted>");
  assert.equal(JSON.stringify(answer).includes(SECRET_TOKEN), false);
});

test("HEY-591: a run during which the host file points the key elsewhere is redacted of what is stored there", async () => {
  const { api, write, providers, home, script, logged } = quotingApi();
  const moved = join(home, "moved.key");
  script.next = "held";
  script.quotes = SECRET_TOKEN;
  const run = api.check();
  await settle();
  write({ ...providers, tracker: { ...providers.tracker, key: { path: moved } } });
  writeFileSync(moved, `${SECRET_TOKEN}\n`);
  script.release();
  await run;
  assert.ok(logged.some((line) => line.includes("Linear refused <redacted>")));
  assert.equal(logged.join("\n").includes(SECRET_TOKEN), false);
});

test("HEY-591: the Keychain is read for the platform the page is made for, and a row's repair is not sent to the page", async () => {
  const repair = { says: "store it again", item: "access" } as const;
  const module = { doctorChecks: () => [{ name: "tracker key", ok: false, detail: `Linear refused ${SECRET_TOKEN}`, fix: null, repair }] } as unknown as PluginModule;
  const dependencies = { env: {}, readFile: () => "", execAsync: async () => ({ status: 0, stdout: `${SECRET_TOKEN}\n`, stderr: "" }) } as unknown as PluginDependencies;
  const { api } = apiOver(BLOCKS, { deps: dependencies, load: async () => ({ loaded: [], unbuilt: [{ plugin: LINEAR, module }], refusals: [] }), secrets: { home: "/nowhere", platform: "darwin" } });
  await api.check();
  const answer = await api.read();
  const rows = present(answer.concerns.flatMap(({ plugins }) => plugins).find(({ name }) => name === "linear"), "linear in the answer").checks;
  assert.deepEqual(rows, [{ name: "tracker key", ok: false, detail: "Linear refused <redacted>", fix: null }]);
});
