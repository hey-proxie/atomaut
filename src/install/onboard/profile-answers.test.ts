import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONNECTORS as LINEAR_CONNECTORS } from "../../../plugins/linear/connectors.ts";
import { onboard, OnboardRefusal } from "../onboard.ts";
import { diagnose } from "../doctor/diagnose.ts";
import { KEY, PEM, PLUGIN, TERMINAL, options, pluginWorld, hostOf, deps, snapshot, seedProfile, laptop } from "./onboard-world-fixture.ts";
import { greenDoctor } from "./onboard-doctor-fixture.ts";

test("A11-145: a complete profile sets everything but the secrets: asks for the App's key file and the Linear key only, writes the exact set of files, and the doctor is green", async () => {
  let home = "";
  const plugin = pluginWorld(() => home);
  const answers: string[] = [];
  const base = deps({ platform: "linux", interactive: true, diagnose: () => diagnose(greenDoctor(base.home)) }, answers, plugin.runOver);
  home = base.home;
  const { deps: onboardDeps, repo, printed, asked, hidden, written } = base;
  const pem = join(home, "keys", "example-reviewer.pem");
  mkdirSync(join(home, "keys"), { recursive: true });
  writeFileSync(pem, PEM);
  answers.push(pem);
  seedProfile(home, repo);
  await onboard(options({ profile: "example-laptop" }), onboardDeps);

  assert.deepEqual(asked, ["Path to the downloaded private key (.pem) of the reviewer App example-reviewer, or an empty line to add it later: "]);
  assert.equal(hidden.length, 1, "the Linear key is asked for once, hidden");
  assert.deepEqual(written.map((path) => path.slice(home.length + 1)).sort(), [
    ".atomaut/apps/example-reviewer.pem",
    ".atomaut/host-file",
    ".atomaut/host.json",
    ".atomaut/linear.key",
    ".atomaut/review-notes.md",
    ".atomaut/worker-notes.md",
  ]);
  for (const path of written) assert.equal(statSync(path).mode & 0o777, 0o600, `${path} is mode 600`);

  const host = hostOf(home);
  assert.deepEqual(host.clones, { "example-app": repo });
  assert.deepEqual(host.tickets.providers, {
    tracker: { provider: "linear", enabled: true, workingState: "In Progress", plannedState: "Planned", key: { path: join(home, ".atomaut", "linear.key") }, connectors: [...LINEAR_CONNECTORS] },
    codeHost: { provider: "github", enabled: true, identity: { reviewer: { mode: "github-apps", slug: "example-reviewer", appId: 111, installationId: 222, keyPath: join(home, ".atomaut", "apps", "example-reviewer.pem") } } },
    publish: { provider: "none" }, reviewer: { provider: "atomic", enabled: true }, exposure: { provider: "local", enabled: true, terminal: TERMINAL },
  });
  assert.deepEqual(host.tickets.pick, { team: "ZZ" });
  assert.deepEqual(host.tickets.plugins, [PLUGIN]);
  assert.equal(host.tickets.plan, "-plan-[^/]*\\.md$");
  assert.deepEqual(host.tickets.planner, { run: "Run the example:create-ticket skill with this request: unattended: plan {keys} into {dir}" });
  assert.deepEqual(host.tickets.writer, { run: "Run the example:create-ticket skill for this request: {request}. Write each draft under {dir}/drafts." });
  assert.equal(host.tickets.brief, join(home, ".atomaut", "worker-notes.md"));
  assert.equal(host.tickets.review, join(home, ".atomaut", "review-notes.md"));

  assert.ok(!printed.join("\n").includes(KEY) && !printed.join("\n").includes("SECRETPEMSECRET"), "no secret is printed");
  assert.ok(printed.includes("  ✓ Conventions plugin ready: example@example-marketplace"), "the plugin was installed for every folder");
  assert.ok(!printed.join("\n").includes("FAIL"), `doctor is green after onboard:\n${printed.join("\n")}`);
});

test("A11-145: a second run on the same home changes no file and runs no marketplace add or plugin install", async () => {
  let home = "";
  const plugin = pluginWorld(() => home);
  const answers: string[] = [];
  const onboardDeps = deps({ platform: "linux", interactive: true }, answers, plugin.runOver);
  home = onboardDeps.home;
  const { repo } = onboardDeps;
  const pem = join(home, "example-reviewer.pem");
  writeFileSync(pem, PEM);
  answers.push(pem);
  seedProfile(home, repo);
  await onboard(options({ profile: "example-laptop", start: false }), onboardDeps.deps);
  const before = snapshot(join(home, ".atomaut"));
  const callsBefore = plugin.calls.length;
  await onboard(options({ profile: "example-laptop", start: false }), onboardDeps.deps);
  assert.deepEqual(snapshot(join(home, ".atomaut")), before, "every file is byte-identical");
  const second = plugin.calls.slice(callsBefore);
  assert.ok(!second.some((line) => line.includes("marketplace add") || line.includes("plugin install")), `second run: ${second.join(", ")}`);
});

test("A11-145: a profile that is absent, with no terminal, is refused by name, with the file it would be written to and what it holds", async () => {
  const { deps: onboardDeps, home, repo } = deps();
  await assert.rejects(onboard(options({ profile: "absent-laptop", repos: [repo] }), onboardDeps), (err: Error) => {
    assert.ok(err.message.includes(join(home, ".atomaut", "profiles", "absent-laptop.json")), err.message);
    assert.match(err.message, /copy one from another machine/);
    assert.match(err.message, /no secret/);
    return true;
  });
});

test("A11-145: a profile that is absent, at a terminal, is asked for and written, mode 600, and the questions are the profile's", async () => {
  const answers = ["ZZ", "none", "none", "none", "local"];
  const { deps: onboardDeps, home, repo, asked, printed } = deps({ interactive: true, platform: "linux" }, answers);
  await onboard(options({ profile: "new-laptop", repos: [repo], start: false }), onboardDeps);
  assert.equal(asked.length, 5, `asked: ${asked.join(" | ")}`);
  const profilePath = join(home, ".atomaut", "profiles", "new-laptop.json");
  assert.equal(statSync(profilePath).mode & 0o777, 0o600);
  const saved = JSON.parse(readFileSync(profilePath, "utf8"));
  assert.deepEqual(saved.tracker, { provider: "linear", pick: { team: "ZZ" } });
  assert.deepEqual(saved.repos, [{ name: "nbl-ui-netbox", path: repo }]);
  assert.ok(printed.includes("  ✓ Answers saved to ~/.atomaut/profiles/new-laptop.json: copy it to set up another machine; it holds no secret"), printed.join("\n"));
  assert.ok(!readFileSync(profilePath, "utf8").includes(KEY), "the profile holds no secret");
});

test("A11-145: an old host file is moved to its provider blocks with a backup, as doctor --fix moves it, and its key is read from the moved place", async () => {
  const { deps: onboardDeps, home, repo, stored } = deps();
  stored.set("keychain:agent-org-linear", KEY);
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  writeFileSync(join(home, ".atomaut", "host.json"), JSON.stringify({ clones: { netbox: repo }, tickets: { linearKey: { keychain: "agent-org-linear" }, terminal: TERMINAL } }));
  await onboard(options({ repos: [repo], start: false }), onboardDeps);
  const host = hostOf(home);
  assert.deepEqual(host.tickets.providers.tracker.key, { keychain: "agent-org-linear" });
  assert.equal(host.tickets.providers.exposure.terminal, TERMINAL);
  assert.equal(host.tickets.linearKey, undefined);
  const backups = readdirSync(join(home, ".atomaut")).filter((name) => name.startsWith("host.json.before-providers-"));
  assert.equal(backups.length, 1, "the old file is kept once");
});

async function assertRefusedBeforeAsking(text: string, said: RegExp): Promise<void> {
  const answers = ["ZZ", "none", "none", "none", "local"];
  const { deps: onboardDeps, home, asked, written } = laptop({}, answers);
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  writeFileSync(join(home, ".atomaut", "host.json"), text);
  await assert.rejects(onboard(options({ profile: "new-laptop", start: false }), onboardDeps), (error: unknown) => error instanceof OnboardRefusal && said.test(error.message));
  assert.deepEqual(asked, [], "no profile question was asked");
  assert.deepEqual(written, []);
  assert.ok(!existsSync(join(home, ".atomaut", "profiles", "new-laptop.json")));
}

test("A11-186: a host file that is not JSON, or cannot be read, refuses an absent profile before anything is asked or written", async () => {
  for (const [text, said] of [["{ not json", /is not valid JSON, so onboard will not write over it/], ["[1]", /does not hold a JSON object/]] as const) {
    await assertRefusedBeforeAsking(text, said);
  }
  const { deps: onboardDeps, home, written } = laptop({ readFile: (path) => { if (path.endsWith("host.json")) throw new Error("EACCES: permission denied"); return readFileSync(path, "utf8"); } });
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  writeFileSync(join(home, ".atomaut", "host.json"), "{}");
  await assert.rejects(onboard(options({ profile: "new-laptop", start: false }), onboardDeps), (error: unknown) => error instanceof OnboardRefusal && /cannot be read \(EACCES: permission denied\), so onboard will not write over it/.test(error.message));
  assert.deepEqual(written, []);
});
