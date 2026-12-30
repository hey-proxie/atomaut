import assert from "node:assert/strict";
import { test } from "node:test";

import { providersOfText } from "../../ticket-mode/providers/providers.ts";
import type { Providers } from "../../ticket-mode/providers/providers.types.ts";
import type { MessagingState } from "../management/view.types.ts";
import type { PluginDependencies } from "../manifest/dependencies.types.ts";
import { defaultCatalog } from "../registry.ts";
import { cutOut, storedSecrets } from "./stored-secrets.ts";
import type { KeychainAnswers, SecretReader, SecretSources } from "./stored-secrets.types.ts";

const catalog = defaultCatalog();
const OFF: MessagingState = { provider: null, why: "off" };
const KEY_LINE = "MIIEpAIBAAKCAQEA0a1b2c3d4e5f";
const PEM = `-----BEGIN KEY-----\n${KEY_LINE}\nshort\n-----END KEY-----\n`;

const hostOf = (providers: object) => providersOfText(JSON.stringify({ tickets: { providers } }), catalog);
const tracker = (key: object) => hostOf({ tracker: { provider: "linear", enabled: true, ...key } });

/** What reads `files` and answers the Keychain as `security` does, from `keychain`: the status and output of each service, or no item. */
function reader(files: Record<string, string>, keychain: KeychainAnswers = {}): SecretReader {
  const asked: string[] = [];
  const dependencies = {
    readFile: (path: string) => { if (Object.hasOwn(files, path)) return files[path]; throw new Error(`ENOENT: ${path}`); },
    execAsync: async (_file: string, commandArguments: readonly string[]) => {
      const service = commandArguments[2];
      asked.push(service);
      const answer = keychain[service] ?? { status: 44 };
      if (answer === "throw") throw new Error("no security program");
      return { stdout: "", stderr: "", ...answer };
    },
  } as unknown as PluginDependencies;
  return { deps: dependencies, asked };
}

const read = (over: Partial<SecretSources> & Pick<SecretSources, "deps">) => storedSecrets({ catalog, providers: [tracker({})], blocks: ["tracker"], messaging: OFF, platform: "linux", home: "/home/x", ...over });

test("HEY-591: a secret is read at the path the setting holds, and at the default path, with ~ as the home folder, when it names none", async () => {
  const { deps } = reader({ "/keys/linear.key": "held-token\n", "/home/x/.config/agent-org/linear.key": "default-token\n" });
  const held = await read({ deps, providers: [tracker({ key: { path: "/keys/linear.key" } })] });
  assert.deepEqual(held.values, ["held-token"]);
  const fallback = await read({ deps });
  assert.deepEqual(fallback.values, ["default-token"]);
});

test("HEY-591: a setting with a placeholder is read for each role, and a file of several lines gives its long lines too", async () => {
  const { deps } = reader({ "/apps/reviewer.pem": PEM, "/apps/worker.pem": "one-line-key\n" });
  const identity = { reviewer: { keyPath: "/apps/reviewer.pem" }, worker: { keyPath: "/apps/worker.pem" }, other: {} };
  const { values } = await read({ deps, providers: [hostOf({ codeHost: { provider: "github", enabled: true, identity } })], blocks: ["codeHost"] });
  assert.deepEqual(values, [PEM.trim(), "-----BEGIN KEY-----", KEY_LINE, "-----END KEY-----", "one-line-key"], "a line shorter than 16 characters is not one");
});

test("HEY-591: the messaging plugin's secrets are read, an off one's are not, and a file that cannot be read or is empty holds nothing", async () => {
  const { deps } = reader({ "/home/x/.config/agent-org/telegram-token": "bot-token", "/home/x/.config/agent-org/telegram-chairman.json": "  \n" });
  const messaging = { provider: "telegram", enabled: true, settings: { tokenFile: "~/.config/agent-org/telegram-token" } } as const;
  const on = await read({ deps, blocks: [], messaging });
  assert.deepEqual(on.values, ["bot-token"]);
  const off = await read({ deps, blocks: [], messaging: { ...messaging, enabled: false } });
  assert.deepEqual(off.values, []);
});

test("HEY-591: the Keychain answers a value, no item, or that it cannot be read, which is named by plugin; off a Mac it is not asked", async () => {
  const providers = [tracker({ key: { keychain: "my-linear" } })];
  const answers = (keychain: Parameters<typeof reader>[1]) => read({ deps: reader({}, keychain).deps, providers, platform: "darwin" });
  assert.deepEqual(await answers({ "my-linear": { status: 0, stdout: "chain-token\n" } }), { values: ["chain-token"], unread: {} });
  assert.deepEqual(await answers({}), { values: [], unread: {} });
  const locked = { values: [], unread: { linear: "my-linear" } };
  assert.deepEqual(await answers({ "my-linear": { status: 36 } }), locked);
  assert.deepEqual(await answers({ "my-linear": { status: null } }), locked);
  assert.deepEqual(await answers({ "my-linear": "throw" }), locked);
  const linux = reader({}, { "my-linear": { status: 36 } });
  assert.deepEqual(await read({ deps: linux.deps, providers }), { values: [], unread: {} });
  assert.deepEqual(linux.asked, []);
});

test("HEY-591: a setting a sibling is read in place of has no default asked for", async () => {
  const held = reader({ "/keys/linear.key": "path-token" });
  await read({ deps: held.deps, providers: [tracker({ key: { path: "/keys/linear.key" } })], platform: "darwin" });
  assert.deepEqual(held.asked, [], "the Keychain's default service is not read when the key is a file");
  const unset = reader({});
  await read({ deps: unset.deps, platform: "darwin" });
  assert.deepEqual(unset.asked, ["agent-org-linear"]);
});

test("HEY-591: a place two readings of the host file both name is asked for once", async () => {
  const twice = reader({});
  await read({ deps: twice.deps, providers: [tracker({}), tracker({})], platform: "darwin" });
  assert.deepEqual(twice.asked, ["agent-org-linear"]);
});

/** Providers whose code host holds `identity` as it is, which no reader would pass on. */
const holding = (identity: unknown) => ({ blocks: { codeHost: { provider: "github", enabled: true, from: "block", settings: { identity: { value: identity, at: "identity" } } } }, aliases: [] }) as unknown as Providers;

test("HEY-591: a setting whose parent is null or a list names no place", async () => {
  const { deps } = reader({ "/listed.pem": "listed-key" });
  for (const identity of [null, [{ keyPath: "/listed.pem" }]]) assert.deepEqual(await read({ deps, providers: [holding(identity)], blocks: ["codeHost"] }), { values: [], unread: {} });
});

test("HEY-591: a line of 16 characters of a longer file is taken out by itself, and one of 15 is not", async () => {
  const { deps } = reader({ "/keys/linear.key": "a234567890123456\nb23456789012345" });
  const { values } = await read({ deps, providers: [tracker({ key: { path: "/keys/linear.key" } })] });
  assert.deepEqual(values.slice(1), ["a234567890123456"]);
});

test("HEY-591: cutOut takes the longest value first, so one that begins with another leaves no rest, and takes out nothing for an empty one", () => {
  assert.equal(cutOut(["abc", "abcdef", ""])("saw abcdef and abc"), "saw <redacted> and <redacted>");
});
