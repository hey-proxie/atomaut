// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads this checkout's own tags, and runs the previous release's readers on host files in a temporary folder
/**
 * END TO END: the release before this one can live beside the host file this one writes (HEY-399, ADR 0032), and one real migration goes from an old file through an update and back through a roll-back.
 * The previous release is read from its tag, so its readers are the ones live runs are on.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { pinGitCli } from "../../lib/git/pin-git.ts";
import { compareReleaseTags, isReleaseTag } from "../../lib/versions/release-tag.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { PreviousAnswer, PreviousReader } from "./previous-release.e2e.test.types.ts";
import { defaultSchema } from "../../plugins/schema.ts";
import { EVERY_KEY_HOST } from "../../ticket-mode/config-schema/every-key-host-fixture.ts";
import { KEYS as MONITORING_KEYS } from "../../ticket-mode/settings/monitoring-settings.ts";
import { knownTreeOf, knowsName } from "../../ticket-mode/settings/unknown-settings.ts";
import type { KnownTree } from "../../ticket-mode/settings/unknown-settings.types.ts";
import type { ServiceDependencies } from "../service.ts";
import { main } from "../update-units-program.ts";
import { FORMAT_VERSION, HOST_MIGRATIONS } from "./host-format.ts";
import { AGENTS_HOST } from "./host-shapes.test.support.ts";
import { releaseRuleFailures } from "./release-rule.ts";

const REPO = fileURLToPath(new URL("../../..", import.meta.url)).replace(/\/$/, "");

const git = (...arguments_: string[]): string[] => execFileSync("git", arguments_, { cwd: REPO, encoding: "utf8", env: sandboxGitEnvironment(), maxBuffer: 64 * 1024 * 1024 }).split("\n").filter(Boolean);

/** The highest release tag whose commit's first parent is in `HEAD`'s history: a release commit is one off `main`, so `git describe` does not find it. */
function previousRelease(): string {
  const merged = new Set(git("rev-list", "HEAD"));
  const released = git("for-each-ref", "--format=%(refname:short)%09%(parent)%09%(*parent)", "refs/tags/v*")
    .map((row) => row.split("\t"))
    .filter(([tag, ...parents]) => isReleaseTag(tag) && merged.has(parents.join("").split(" ", 1)[0] ?? ""))
    .map(([tag]) => tag);
  const newest = released.toSorted(compareReleaseTags).at(-1);
  assert.ok(newest, "no release tag has its parent in HEAD's history, so the previous release cannot be read: run `git fetch --tags`");
  return newest;
}

/** What the program run in the previous release prints: what the two readers its runs use (tolerant since v0.468.5) answer for a host file, and the keys it describes. */
const PROBE = `
import { readFileSync } from "node:fs";
import { readTicketSettings } from "./src/ticket-mode/settings/settings.ts";
import { parseHostConfig } from "./src/host/host-config.ts";
import { defaultSchema } from "./src/plugins/schema.ts";
const text = readFileSync(process.argv[2], "utf8");
const answer = (read) => { try { return { read: read() }; } catch (error) { return { refused: error.message }; } };
console.log(JSON.stringify({
  settings: answer(() => readTicketSettings({ ATOMAUT_HOST: process.argv[2] }, undefined, "/home/a")),
  host: answer(() => parseHostConfig(text)),
  keys: defaultSchema().filter((row) => row.file === "host.json").flatMap((row) => [row.key, ...(row.also ?? [])]),
}));
`;

const release = previousRelease();

/** The previous release's readers, extracted into a folder of the test's own: what they read from a host file's text. */
function previousReader(): PreviousReader {
  const folder = temporaryDirectory("previous-release-");
  pinGitCli.extract(folder, { repo: REPO, ref: release, paths: ["src", "plugins", "package.json"] });
  symlinkSync(join(REPO, "node_modules"), join(folder, "node_modules"));
  writeFileSync(join(folder, "probe.mjs"), PROBE);
  return (text) => {
    const file = join(temporaryDirectory("previous-host-"), "host.json");
    writeFileSync(file, text);
    return JSON.parse(execFileSync(process.execPath, [join(folder, "probe.mjs"), file], { cwd: folder, encoding: "utf8", timeout: 120_000 })) as PreviousAnswer;
  };
}

/** `value` without the names under `at` that `tree` does not describe. */
function described(value: unknown, tree: KnownTree, at: string): unknown {
  if (Array.isArray(value)) return value.map((entry, index) => described(entry, tree, `${at}[${index}]`));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([name]) => name.startsWith("_") || knowsName(tree, `${at}.${name}`))
    .map(([name, part]) => [name, described(part, tree, `${at}.${name}`)]));
}

const currentKeys = defaultSchema().filter(({ file }) => file === "host.json").flatMap(({ key, also = [] }) => [key, ...also]);

test(`the previous release, ${release}, reads the file this version writes`, () => {
  const previousReads = previousReader();
  const written = { ...EVERY_KEY_HOST, formatVersion: FORMAT_VERSION };
  const answer = previousReads(JSON.stringify(written));
  assert.equal(answer.settings.refused, undefined, `${release} refuses the settings of the file this version writes (docs/adr/0032)`);
  assert.equal(answer.host.refused, undefined, `${release} refuses the host file this version writes (docs/adr/0032)`);
  const tree = knownTreeOf([...answer.keys, "tickets.liaison", ...[...MONITORING_KEYS].map((key) => `tickets.monitoring.${key}`)]);
  const without = previousReads(JSON.stringify({ ...written, tickets: described(written.tickets, tree, "tickets") }));
  assert.deepEqual([answer.settings.read, answer.host.read], [without.settings.read, without.host.read], `${release} reads a setting it does not describe (docs/adr/0032)`);
  assert.deepEqual(releaseRuleFailures({ previous: release, previousKeys: answer.keys, currentKeys, migrations: HOST_MIGRATIONS }), []);
});

test(`a plugin setting this version adds does not stop the runs on ${release}`, () => {
  const { providers } = EVERY_KEY_HOST.tickets;
  const added = { ...EVERY_KEY_HOST, tickets: { ...EVERY_KEY_HOST.tickets, providers: { ...providers, reviewer: { ...providers.reviewer, addedSetting: "on" } } } };
  const answer = previousReader()(JSON.stringify(added));
  assert.deepEqual([answer.settings.refused, answer.host.refused], [undefined, undefined]);
});

/** Services for the throwaway `home` that answer every program as done, so an update in it starts and stops nothing of this machine's. */
function standInServices(home: string): ServiceDependencies {
  return {
    platform: "linux", env: { PATH: "/usr/bin" }, home, uid: 501, node: process.execPath, toolRoot: join(home, "tool", "current"), commands: {}, user: "alice",
    exists: () => false, read: () => null, write: () => undefined, run: () => ({ status: 0, stdout: "", stderr: "" }), pause: () => undefined,
  };
}

test(`an old host file goes to format ${FORMAT_VERSION} through an update, and ${release} reads it after a roll-back`, async () => {
  const home = temporaryDirectory("migration-home-");
  const hostPath = join(home, "host.json");
  const old = `${JSON.stringify({ ...withoutKeys(AGENTS_HOST, "github"), home, binDir: join(home, "bin"), stateDir: join(home, "state") }, null, 2)}\n`;
  writeFileSync(hostPath, old);
  const environment = { HOME: home, ATOMAUT_HOST: hostPath, ATOMAUT_TICKET_HOST: hostPath };
  const said: string[] = [];
  const update = () => main(["--from", join(home, "tool", "versions", release)], {
    out: { log: (line: string) => { said.push(line); }, error: (line: string) => { said.push(line); } },
    overrides: { tool: join(home, "tool"), home, env: environment, services: standInServices(home), hostPath, binDir: join(home, "bin") } });

  assert.equal(await update(), 0, said.join("\n"));
  const migrated = readFileSync(hostPath, "utf8");
  assert.equal(JSON.parse(migrated).formatVersion, FORMAT_VERSION, said.join("\n"));
  assert.equal(JSON.parse(migrated).tickets.linearKey, undefined);
  const copy = readdirSync(home).find((name) => name.startsWith("host.json.bak-format-1-"));
  assert.equal(readFileSync(join(home, copy ?? "no copy"), "utf8"), old);

  const previousReads = previousReader();
  const before = previousReads(old);
  const rolledBack = previousReads(migrated);
  assert.equal(rolledBack.settings.refused, undefined);
  assert.equal(rolledBack.host.refused, undefined);
  assert.deepEqual(rolledBack.host.read, before.host.read);
  assert.equal(readFileSync(hostPath, "utf8"), migrated, "a roll-back reads the file as it is");
});
