// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads fixture lockfiles beside this file, a fake registry and a fixed clock; no network
/** HEY-203: a lockfile entry younger than the release-age window is held, and the verdict says which and until when. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkReleaseAge, lockEntriesOf, newEntries, RELEASE_AGE_MINUTES, registryPublishedAt, verdictLines, type PublishedAt } from "./release-age.ts";
import { runCli } from "./release-age-cli.ts";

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

test("a registry error answers unreadable with the network code, never a pass", async () => {
  const published: PublishedAt = async () => { throw Object.assign(new Error("fetch failed"), { cause: { code: "ETIMEDOUT" } }); };
  const verdict = await checkReleaseAge({ base: BASE, head: HEAD, published, now: NOW });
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

const cli = (times: Record<string, string>, argv: string[]): Promise<{ code: number; said: string[] }> => runWith(registry(times).published, argv);
const cliDown = (argv: string[]): Promise<{ code: number; said: string[] }> => runWith(async () => { throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }); }, argv);

/**
 * Run the CLI over the fixture lockfiles, `base` for the base revision and `head` for the head one, with `published` as the registry.
 * @param published the registry
 * @param argv the CLI's arguments
 * @returns its exit code and the lines it said
 */
async function runWith(published: PublishedAt, argv: string[]): Promise<{ code: number; said: string[] }> {
  const said: string[] = [];
  const show = (rev: string, path: string, _checkout: string): string | null => (path === "pnpm-lock.yaml" ? (rev === "base" ? BASE : HEAD) : null);
  const code = await runCli({ argv, show, published, now: () => NOW, say: (line) => said.push(line) });
  return { code, said };
}

test("the CLI exits 1 when something is held, 0 when nothing is, and 2 when the registry could not answer", async () => {
  const young = { "minimatch@11.0.18": iso(HOUR), "@scope/aged@3.1.0": iso(HOUR * 48) };
  const old = { "minimatch@11.0.18": iso(HOUR * 48), "@scope/aged@3.1.0": iso(HOUR * 48) };
  const flags = ["--base", "base", "--head", "head", "--lockfile", "pnpm-lock.yaml"];
  assert.equal((await cli(young, flags)).code, 1);
  assert.equal((await cli(old, flags)).code, 0);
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
  assert.equal((await cli({}, ["--base", "base"])).code, 64);
});

/**
 * A registry that answers from `times` (name@version to an ISO time) and records what it was asked.
 * @param times the ISO publish time of each name@version
 * @returns the lookup, and the names it was asked
 */
function registry(times: Record<string, string>): { published: PublishedAt; asked: string[] } {
  const asked: string[] = [];
  return { asked, published: async (name, version) => { asked.push(`${name}@${version}`); return times[`${name}@${version}`] ?? null; } };
}
