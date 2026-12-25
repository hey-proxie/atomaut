// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the Keychain, the prompts, the services, the programs and the plugin's install record are stand-ins; the host file, the profile and the notes are written into a temporary HOME, which is the fake home each test checks
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONNECTORS as LINEAR_CONNECTORS } from "../../plugins/linear/connectors.ts";
import { onboard } from "./onboard.ts";
import { KEY, TERMINAL, options, onboardWorld as dependencies } from "./onboard/onboard-world-fixture.ts";
import type { WrittenHostFile } from "./onboard.types.ts";

test("onboard writes clones and the key source from flags, keeps the host file's other keys in their blocks, and starts the instance service", async () => {
  const { deps: onboardDependencies, home, repo, stored, printed, started } = dependencies();
  stored.set("keychain:agent-org-linear", KEY);
  const hostFile = join(home, ".atomaut", "host.json");
  mkdirSync(join(home, ".atomaut"));
  writeFileSync(hostFile, JSON.stringify({ stateDir: "/var/agent-org", tickets: { max: 5 } }));
  await onboard(options({ repos: [`netbox=${repo}`], keychain: "agent-org-linear" }), onboardDependencies);
  assert.deepEqual(JSON.parse(readFileSync(hostFile, "utf8")), {
    stateDir: "/var/agent-org", clones: { netbox: repo },
    tickets: {
      max: 5,
      capture: true,
      providers: {
        tracker: { provider: "linear", enabled: true, key: { keychain: "agent-org-linear" }, connectors: [...LINEAR_CONNECTORS] },
        codeHost: { provider: "github", enabled: true },
        exposure: { provider: "local", enabled: true, terminal: TERMINAL },
      },
    },
  });
  assert.deepEqual(started, ["herdr", "instance", "ui", "terminal", "auto-update", "watchdog"]);
  assert.ok(printed.includes("  ✓ Linear key works: signed in as Casey Chairman"), printed.join("\n"));
});

test("onboard refuses to write over a host file that is not JSON", async () => {
  const { deps: onboardDependencies, home, repo } = dependencies();
  mkdirSync(join(home, ".atomaut"));
  writeFileSync(join(home, ".atomaut", "host.json"), "{ not json");
  await assert.rejects(onboard(options({ repos: [repo] }), onboardDependencies), /is not valid JSON, so onboard will not write over it/);
});

test("onboard refuses a Keychain service name a shell would not read as it is", async () => {
  const { deps: onboardDependencies, repo } = dependencies();
  await assert.rejects(onboard(options({ repos: [repo], keychain: "x; touch pwned" }), onboardDependencies), /is not a Keychain service name/);
});

test("onboard records the host file's path for shells with no ATOMAUT_HOST, and the update channel it is given", async () => {
  const { deps: onboardDependencies, home, repo } = dependencies({ env: { ATOMAUT_HOST: "/elsewhere/host.json" } });
  const writes = new Map<string, string>();
  const write = onboardDependencies.writeFile;
  await onboard(options({ repos: [repo], updateChannel: "main" }), { ...onboardDependencies, writeFile: (path, text) => { writes.set(path, text); if (!path.startsWith("/elsewhere")) write(path, text); } });
  assert.equal(writes.get(join(home, ".atomaut", "host-file")), "/elsewhere/host.json\n");
  assert.equal(writes.get(join(home, ".atomaut", "update-channel")), "main\n");
  assert.ok(writes.has("/elsewhere/host.json"));
});

test("HEY-280: onboard --no-auto-update marks updates as off on purpose, and onboard without it does not", async () => {
  const opted = dependencies();
  await onboard(options({ repos: [opted.repo], autoUpdate: false }), opted.deps);
  assert.equal(existsSync(join(opted.home, ".atomaut", "auto-update-off")), true);
  const kept = dependencies();
  await onboard(options({ repos: [kept.repo] }), kept.deps);
  assert.equal(existsSync(join(kept.home, ".atomaut", "auto-update-off")), false);
});

const written = async (existing: object | null): Promise<WrittenHostFile> => {
  const { deps: onboardDependencies, home, repo, stored } = dependencies();
  stored.set("keychain:agent-org-linear", KEY);
  const hostFile = join(home, ".atomaut", "host.json");
  mkdirSync(join(home, ".atomaut"));
  if (existing !== null) writeFileSync(hostFile, JSON.stringify(existing));
  await onboard(options({ repos: [`netbox=${repo}`], keychain: "agent-org-linear" }), onboardDependencies);
  return JSON.parse(readFileSync(hostFile, "utf8")) as WrittenHostFile;
};

test("HEY-399: a host file onboard creates has this release's format number, and an existing one keeps what it has", async () => {
  const created = await written(null);
  assert.equal(created.formatVersion, 3);
  const kept = await written({ tickets: { max: 5 } });
  assert.equal(kept.formatVersion, undefined);
});
