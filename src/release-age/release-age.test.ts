// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads fixture lockfiles beside this file, a fake registry and a fixed clock; no network
/** HEY-203: a lockfile entry younger than the release-age window is held, and the verdict says which and until when. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkReleaseAge, excludeListOf, exemptingPattern, lockEntriesOf, newEntries, RELEASE_AGE_MINUTES, registryPublishedAt, verdictLines } from "./release-age.ts";
import { runCli } from "./release-age-cli-program.ts";
import type { CliRun, FakeRegistry, PublishedAt, WorkspaceAt } from "./release-age.types.ts";

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const BASE = fixture("base-lock.yaml");
const HEAD = fixture("head-lock.yaml");
const NOW = Date.parse("2026-12-18T06:00:00Z");
const HOUR = 3_600_000;
const iso = (agoMs: number): string => new Date(NOW - agoMs).toISOString();

test("an entry published an hour before now is held, and the verdict names it, its publish time and when it passes", async () => {
  const { published } = registry({ "minimatch@11.0.18": iso(HOUR), "@scope/aged@3.1.0": iso(RELEASE_AGE_MINUTES * 60_000) });
  const verdict = await checkReleaseAge({ base: BASE, head: HEAD, published, now: NOW });
  assert.equal(verdict.kind, "held");
  assert.ok(verdict.kind === "held");
  assert.deepEqual(verdict.held, [{ key: "minimatch@11.0.18", published: iso(HOUR), passesAt: new Date(NOW - HOUR + RELEASE_AGE_MINUTES * 60_000).toISOString() }]);
  const lines = verdictLines(verdict);
  assert.match(lines[0], /held: minimatch@11\.0\.18 was published 2026-12-18T05:00:00\.000Z.*passes at 2026-12-19T05:00:00\.000Z/);
  assert.ok(lines.includes("a rerun passes from 2026-12-19T05:00:00.000Z"), "the failure says from when a rerun passes");
});

test("an entry published exactly 1440 minutes before now, or longer, passes", async () => {
  const { published } = registry({ "minimatch@11.0.18": iso(RELEASE_AGE_MINUTES * 60_000), "@scope/aged@3.1.0": iso(RELEASE_AGE_MINUTES * 60_000 + 1) });
  const verdict = await checkReleaseAge({ base: BASE, head: HEAD, published, now: NOW });
  assert.equal(verdict.kind, "clear");
  assert.ok(verdict.kind === "clear");
  assert.deepEqual(verdict.old.map((entry) => entry.key), ["minimatch@11.0.18", "@scope/aged@3.1.0"]);
});

test("an entry present in both lockfiles is never asked about", async () => {
  const { published, asked } = registry({ "minimatch@11.0.18": iso(HOUR * 48), "@scope/aged@3.1.0": iso(HOUR * 48) });
  await checkReleaseAge({ base: BASE, head: HEAD, published, now: NOW });
  assert.deepEqual(asked, ["minimatch@11.0.18", "@scope/aged@3.1.0"]);
  assert.deepEqual(newEntries(lockEntriesOf(BASE), lockEntriesOf(HEAD)).map((entry) => entry.key), ["minimatch@11.0.18", "@scope/aged@3.1.0", "vendored@1.0.0", "@jsr/std__path@1.0.0"]);
});

test("a tarball entry and a @jsr entry are listed as not checked, never held and never asked", async () => {
  const { published, asked } = registry({ "minimatch@11.0.18": iso(HOUR * 48), "@scope/aged@3.1.0": iso(HOUR * 48) });
  const verdict = await checkReleaseAge({ base: BASE, head: HEAD, published, now: NOW });
  assert.ok(verdict.kind === "clear");
  assert.deepEqual(verdict.notChecked, ["vendored@1.0.0", "@jsr/std__path@1.0.0"]);
  assert.ok(!asked.includes("vendored@1.0.0") && !asked.includes("@jsr/std__path@1.0.0"));
});

/** A registry that cannot be reached: its read fails with a network code on the cause. */
const failingRegistry: PublishedAt = async () => { throw new Error("fetch failed", { cause: { code: "ETIMEDOUT" } }); };

test("a registry error answers unreadable with the network code, never a pass", async () => {
  const verdict = await checkReleaseAge({ base: BASE, head: HEAD, published: failingRegistry, now: NOW });
  assert.deepEqual(verdict, { kind: "unreadable", reason: "minimatch@11.0.18: fetch failed", code: "ETIMEDOUT" });
  assert.match(verdictLines(verdict)[0], /ETIMEDOUT/);
});

test("the registry reader asks one packument for each name and reads time[version], with a scoped name's slash escaped", async () => {
  const urls: string[] = [];
  const published = registryPublishedAt(async (url) => { urls.push(url); return { time: { "1.0.0": "2026-01-01T00:00:00.000Z" } }; });
  assert.equal(await published("@scope/aged", "1.0.0"), "2026-01-01T00:00:00.000Z");
  assert.equal(await published("@scope/aged", "1.0.0"), "2026-01-01T00:00:00.000Z");
  assert.deepEqual(urls, ["https://registry.npmjs.org/@scope%2Faged"]);
});

test("a version the packument names no time for is unreadable, never old enough", async () => {
  const published = registryPublishedAt(async () => ({ time: { "1.0.0": "2026-01-01T00:00:00.000Z" } }));
  await assert.rejects(published("pkg", "1.1.0"), /names no publish time for pkg@1\.1\.0/);
  const verdict = await checkReleaseAge({ base: BASE, head: HEAD, published: registryPublishedAt(async () => ({})), now: NOW });
  assert.equal(verdict.kind, "unreadable");
});

test("a failed read is not kept, and a packument older than five minutes is read again", async () => {
  let clock = NOW;
  let reads = 0;
  const published = registryPublishedAt(async () => { reads += 1; if (reads === 1) throw new Error("ECONNRESET"); return { time: { "1.0.0": "2026-01-01T00:00:00.000Z" } }; }, undefined, () => clock);
  await assert.rejects(published("pkg", "1.0.0"));
  await published("pkg", "1.0.0");
  await published("pkg", "1.0.0");
  assert.equal(reads, 2, "the failure was read again, the success was kept");
  clock += 5 * 60_000;
  await published("pkg", "1.0.0");
  assert.equal(reads, 3);
});

const cli = (times: Record<string, string>, argv: string[]): Promise<CliRun> => runWith(registry(times).published, argv);
const cliDown = (argv: string[]): Promise<CliRun> => runWith(async () => { throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }); }, argv);

/**
 * The text of the fixture lockfiles at a revision: `base` or `head`, and nothing for any other file.
 * @param rev the revision, `base` or `head`
 * @param path the file's path in the revision
 * @param _checkout the checkout, unused by the fixtures
 */
const showFixture = (rev: string, path: string, _checkout: string): string | null => (path === "pnpm-lock.yaml" ? (rev === "base" ? BASE : HEAD) : null);

/**
 * Run the CLI over the fixture lockfiles, `base` for the base revision and `head` for the head one, with `published` as the registry.
 * @param published the registry
 * @param argv the CLI's arguments
 * @returns its exit code and the lines it said
 */
async function runWith(published: PublishedAt, argv: string[]): Promise<CliRun> {
  const said: string[] = [];
  const code = await runCli({ argv, show: showFixture, published, now: () => NOW, say: (line) => { said.push(line); } });
  return { code, said };
}

test("the CLI exits 1 when something is held, 0 when nothing is, and 2 when the registry could not answer", async () => {
  const young = { "minimatch@11.0.18": iso(HOUR), "@scope/aged@3.1.0": iso(HOUR * 48) };
  const old = { "minimatch@11.0.18": iso(HOUR * 48), "@scope/aged@3.1.0": iso(HOUR * 48) };
  const flags = ["--base", "base", "--head", "head", "--lockfile", "pnpm-lock.yaml"];
  const heldRun = await cli(young, flags);
  assert.equal(heldRun.code, 1);
  const clearRun = await cli(old, flags);
  assert.equal(clearRun.code, 0);
  const down = await cliDown(flags);
  assert.equal(down.code, 2);
  assert.match(down.said.join("\n"), /ECONNRESET/);
});

test("the CLI checks each --lockfile, and a lockfile a revision lacks counts as empty", async () => {
  const old = { "minimatch@11.0.18": iso(HOUR * 48), "@scope/aged@3.1.0": iso(HOUR * 48) };
  const flags = ["--base", "base", "--head", "head", "--lockfile", "ui/pnpm-lock.yaml", "--lockfile", "pnpm-lock.yaml"];
  const { code, said } = await cli(old, flags);
  assert.equal(code, 0);
  assert.ok(said.some((line) => line.startsWith("ui/pnpm-lock.yaml: 0 held")) && said.some((line) => line.startsWith("pnpm-lock.yaml: 0 held, 2 old enough")));
});

test("the CLI refuses arguments it does not know", async () => {
  const refused = await cli({}, ["--base", "base"]);
  assert.equal(refused.code, 64);
});

const WORKSPACE_EXCLUDING_OWN = "packages:\n  - '.'\nminimumReleaseAgeExclude:\n  - '@hey-proxie/*'\n";
const lockOf = (...keys: string[]): string => `lockfileVersion: '9.0'\n\npackages:\n\n${keys.map((key) => `  '${key}':\n    resolution: {integrity: sha512-${key.length}}\n`).join("\n")}`;
const OWN_AND_THIRD_PARTY = lockOf("@hey-proxie/toolchain@0.18.1", "minimatch@11.0.18");

test("with @hey-proxie/* excluded, a fresh own entry is not asked about and a fresh third-party entry is still held", async () => {
  const { published, asked } = registry({ "@hey-proxie/toolchain@0.18.1": iso(HOUR), "minimatch@11.0.18": iso(HOUR) });
  const verdict = await checkReleaseAge({ base: lockOf(), head: OWN_AND_THIRD_PARTY, published, now: NOW, exclude: ["@hey-proxie/*"] });
  assert.ok(verdict.kind === "held");
  assert.deepEqual(verdict.held.map((entry) => entry.key), ["minimatch@11.0.18"]);
  assert.deepEqual(verdict.excluded, [{ key: "@hey-proxie/toolchain@0.18.1", pattern: "@hey-proxie/*" }]);
  assert.deepEqual(asked, ["minimatch@11.0.18"]);
  const lines = verdictLines(verdict);
  assert.ok(lines.includes('excluded: @hey-proxie/toolchain@0.18.1 matches minimumReleaseAgeExclude "@hey-proxie/*"'));
  assert.equal(lines.at(-1), "1 held, 0 old enough, 1 excluded, 0 not checked");
});

test("without an exclude list the same fresh own entry is held", async () => {
  const { published } = registry({ "@hey-proxie/toolchain@0.18.1": iso(HOUR), "minimatch@11.0.18": iso(HOUR) });
  const verdict = await checkReleaseAge({ base: lockOf(), head: OWN_AND_THIRD_PARTY, published, now: NOW });
  assert.ok(verdict.kind === "held");
  assert.deepEqual(verdict.held.map((entry) => entry.key), ["@hey-proxie/toolchain@0.18.1", "minimatch@11.0.18"]);
  assert.deepEqual(verdict.excluded, []);
});

/**
 * A registry lockfile entry of the given name and version, for the exclude-pattern tests.
 * @param name the package's name
 * @param version the entry's version
 */
const registryEntry = (name: string, version = "1.2.3") => ({ key: `${name}@${version}`, name, version, source: "registry" as const });

test("isExcluded understands a bare name, a scope glob, one version and a version list, and nothing else", () => {
  assert.equal(exemptingPattern(registryEntry("minimatch"), ["minimatch"]), "minimatch");
  assert.equal(exemptingPattern(registryEntry("@hey-proxie/x"), ["@hey-proxie/*"]), "@hey-proxie/*");
  assert.equal(exemptingPattern(registryEntry("@scope/pkg"), ["@scope/pkg@1.2.3"]), "@scope/pkg@1.2.3");
  assert.equal(exemptingPattern(registryEntry("pkg"), ["pkg@1.2.2 || 1.2.3"]), "pkg@1.2.2 || 1.2.3");
  assert.equal(exemptingPattern(registryEntry("pkg", "1.2.4"), ["pkg@1.2.2 || 1.2.3"]), undefined);
  assert.equal(exemptingPattern(registryEntry("@hey-proxie-evil/x"), ["@hey-proxie/*"]), undefined);
  assert.equal(exemptingPattern(registryEntry("@hey-proxie/x/y"), ["@hey-proxie/*"]), "@hey-proxie/*", "a glob's * is any run of characters, as in pnpm's own matcher");
  assert.equal(exemptingPattern(registryEntry("minimatch"), ["minimatch2", "mini", "(minimatch)", "", "^minimatch$"]), undefined);
  assert.equal(exemptingPattern(registryEntry("x"), ["*"]), "*");
});

test("excludeListOf reads the list, and an absent file, an absent key, another shape or a mixed list exempts nothing", () => {
  assert.deepEqual(excludeListOf(WORKSPACE_EXCLUDING_OWN), ["@hey-proxie/*"]);
  assert.deepEqual(excludeListOf(null), []);
  assert.deepEqual(excludeListOf("packages:\n  - '.'\n"), []);
  assert.deepEqual(excludeListOf("minimumReleaseAgeExclude: '@hey-proxie/*'\n"), []);
  assert.deepEqual(excludeListOf("minimumReleaseAgeExclude:\n  - '@hey-proxie/*'\n  - 3\n"), []);
  assert.deepEqual(excludeListOf("{ not: [yaml"), []);
  assert.deepEqual(excludeListOf(""), []);
});

/**
 * Run the CLI with the root lockfile at base empty and at head holding a fresh own entry, the registry saying it is an hour old, and `workspace` giving each revision's `pnpm-workspace.yaml`.
 * @param workspace the text of the workspace file at a revision, or none
 */
async function ownEntryExit(workspace: WorkspaceAt): Promise<number> {
  const show = (rev: string, path: string): string | null => (path === "pnpm-lock.yaml" ? (rev === "base" ? lockOf() : lockOf("@hey-proxie/toolchain@0.18.1")) : (path === "pnpm-workspace.yaml" ? workspace(rev) : null));
  return runCli({ argv: ["--base", "base", "--head", "head", "--lockfile", "pnpm-lock.yaml"], show, published: registry({ "@hey-proxie/toolchain@0.18.1": iso(HOUR) }).published, now: () => NOW, say: () => undefined });
}

test("the CLI reads the exclude list from the base revision's pnpm-workspace.yaml: a fresh own entry passes with it there", async () => {
  assert.equal(await ownEntryExit(() => WORKSPACE_EXCLUDING_OWN), 0);
});

test("the CLI holds a fresh own entry when the exclude list is only in the head revision, so a change cannot exempt itself", async () => {
  assert.equal(await ownEntryExit((rev) => (rev === "head" ? WORKSPACE_EXCLUDING_OWN : null)), 1);
});

/**
 * The text of `ui/` files at a revision: its lockfile with a fresh own entry at head, and its workspace file.
 * @param rev the revision, `base` or `head`
 * @param path the file's path in the revision
 */
const uiShow = (rev: string, path: string): string | null => {
  if (path === "ui/pnpm-lock.yaml") return rev === "base" ? lockOf() : lockOf("@hey-proxie/toolchain@0.18.1");
  return path === "ui/pnpm-workspace.yaml" ? WORKSPACE_EXCLUDING_OWN : null;
};

/**
 * The text of the root files at a revision, with the root workspace file excluding the fresh own entry.
 * @param rev the revision, `base` or `head`
 * @param path the file's path in the revision
 */
const rootShow = (rev: string, path: string): string | null => (path === "pnpm-lock.yaml" ? (rev === "base" ? lockOf() : lockOf("@hey-proxie/toolchain@0.18.1")) : (path === "ui/pnpm-workspace.yaml" ? WORKSPACE_EXCLUDING_OWN : null));

/**
 * Runs the CLI over one lockfile of the `ui/` folder, with the fresh own entry held by the registry.
 * @param lockfile the lockfile's path
 * @returns the exit code
 */
const runUiLockfile = (lockfile: string): Promise<number> => runCli({ argv: ["--base", "base", "--head", "head", "--lockfile", lockfile], show: uiShow, published: registry({ "@hey-proxie/toolchain@0.18.1": iso(HOUR) }).published, now: () => NOW, say: () => undefined });

test("the CLI reads ui/pnpm-lock.yaml's list from ui/pnpm-workspace.yaml, not the root's", async () => {
  assert.equal(await runUiLockfile("ui/pnpm-lock.yaml"), 0);
  const rootCode = await runCli({ argv: ["--base", "base", "--head", "head", "--lockfile", "pnpm-lock.yaml"], show: rootShow, published: registry({ "@hey-proxie/toolchain@0.18.1": iso(HOUR) }).published, now: () => NOW, say: () => undefined });
  assert.equal(rootCode, 1);
});

/**
 * A registry that answers from `times` (name@version to an ISO time) and records what it was asked.
 * @param times the ISO publish time of each name@version
 * @returns the lookup, and the names it was asked
 */
function registry(times: Record<string, string>): FakeRegistry {
  const asked: string[] = [];
  return { asked, published: async (name, version) => { asked.push(`${name}@${version}`); return times[`${name}@${version}`] ?? null; } };
}
