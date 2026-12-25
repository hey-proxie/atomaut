// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the host file is in a temporary directory and the listener's switch is a stand-in; no program is started
/** HEY-374: setting messaging up with `atomaut plugin` starts the listener, and taking it away stops it. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPlugin } from "./cli.ts";
import { defaultCatalog } from "./registry.ts";
import type { HostWithMessaging, ListenerAnswer, ProviderNamed } from "./cli-listener.types.ts";

const scratch = mkdtempSync(join(tmpdir(), "cli-listener-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const counter = { made: 0 };
/**
 * A bare host with a clone, and `atomaut plugin` over it with a listener switch that records what it was asked and answers `done`.
 * @param answer what the listener switch answers, when a test says it; otherwise it answers success with no text
 */
function host(answer?: ListenerAnswer) {
  const done = answer ?? { ok: true, said: "" };
  const hostPath = join(scratch, `host-${counter.made++}.json`);
  writeFileSync(hostPath, JSON.stringify({ schema: 1, clones: { app: "/tmp/app" } }));
  const asked: string[] = [];
  const errors: string[] = [];
  const run = (...argv: string[]) => runPlugin(argv, {
    hostPath, catalog: defaultCatalog(), log: () => {}, error: (line) => { errors.push(line); },
    outgoing: async () => ({ machineName: null, release: () => ({ ok: true, detail: "" }) }),
    switchListener: async (want) => { asked.push(want); return done; },
  });
  const messaging = () => (JSON.parse(readFileSync(hostPath, "utf8")) as HostWithMessaging).tickets?.messaging;
  return { run, asked, errors, messaging };
}

test("installing a messaging plugin on a bare host writes tickets.messaging and starts the listener, and disable and enable stop and start it", async () => {
  const made = host();
  assert.equal(await made.run("install", "voice"), 0, made.errors.join("\n"));
  assert.deepEqual((made.messaging() as ProviderNamed).provider, "voice");
  assert.deepEqual(made.asked, ["start"]);
  assert.equal(await made.run("disable", "voice"), 0, made.errors.join("\n"));
  assert.equal(await made.run("enable", "voice"), 0, made.errors.join("\n"));
  assert.deepEqual(made.asked, ["start", "stop", "start"]);
});

test("uninstall stops the listener, and a config change that leaves it on switches nothing", async () => {
  const made = host();
  await made.run("install", "voice");
  assert.equal(await made.run("config", "voice", "speak=false"), 0, made.errors.join("\n"));
  assert.deepEqual(made.asked, ["start"]);
  assert.equal(await made.run("uninstall", "voice"), 0, made.errors.join("\n"));
  assert.deepEqual(made.asked, ["start", "stop"]);
});

test("a start that is refused is said with the service's words, exits 1 and leaves the settings saved", async () => {
  const made = host({ ok: false, said: "no microphone" });
  assert.equal(await made.run("install", "voice"), 1);
  assert.match(made.errors.join("\n"), /the settings are saved, but the listener did not start: no microphone\. Run `atomaut start listener`/);
  assert.equal((made.messaging() as ProviderNamed).provider, "voice");
});
