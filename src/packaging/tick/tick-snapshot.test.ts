// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the probes are the fake code host's (A11-160, step 9); nothing here reaches GitHub or any account's config.

/**
 * The dynamic import of `work-tick.ts` must stay after `ATOMAUT_HOST` is set, because that module resolves the checkout it serves when imported.
 * The tag is sent without its `W/` prefix, because the prefixed one came back 200 and cost a point.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_UNCHANGED_SECONDS, probeOnce, probePaths, refreshTickSnapshot, slugOf } from "../../ticks/tick-snapshot.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { ProbeReading } from "../../plugins/contracts/code-host-rows-readouts.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { HandedVariables } from "../../handed-environment.test.support.ts";

const SCRATCH = temporaryDirectoryForFile("tick-snapshot-project-");
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
const { refreshSnapshotOrSay } = await import("../../work-tick-program.ts");

const T0 = Date.parse("2026-10-08T15:00:00Z");
const SEC = 1000;
const REPO = "a11ign/agent-org";
const [ISSUES, RUNS] = probePaths(REPO);
/**
 * What a probe answers: a 200 with this tag (`W/` already taken off, as the code host reads it), a 304, or something else.
 * @param tag the entity tag a 200 answer carries, without its `W/` prefix
 */
const ok = (tag: string): ProbeReading => ({ status: 200, etag: `"${tag}"`, facts: undefined });
const notModified: ProbeReading = { status: 304, etag: '"x"', facts: undefined };
const unreadable = (status: number | null): ProbeReading => ({ status, etag: null, facts: undefined });

afterEach(() => forgetActivation());

/**
 * The fake code host (installed as the active one) answering each probed path from a table; a path the table does not name is silence, as a `gh` that printed nothing. `asks` is what each probe sent as its held tag.
 * @param answers the reading each probed path gives, keyed by path
 */
const host = (answers: Record<string, ProbeReading>) => {
  const fake = createFakeCodeHost();
  const probes = fake.rowsWorld.tail.readouts;
  for (const path of [...probePaths(REPO), ...probePaths("a11ign/a11ign")]) probes.probes.set(path, unreadable(null));
  for (const [path, answer] of Object.entries(answers)) probes.probes.set(path, answer);
  substituteCodeHost(fake);
  return { asks: probes.probeAsks, probes: probes.probes };
};

test("#4148: a probe sends the held tag and reads 304 as unchanged, 200 with a new tag as changed, and anything else as changed", () => {
  const send = (held: string | undefined, answer: ProbeReading) => {
    const fake = host({ [ISSUES]: answer });
    return { got: probeOnce({ path: ISSUES, held }), asked: fake.asks[0] };
  };
  const unchanged = send('"t1"', notModified);
  assert.equal(unchanged.got.changed, false);
  assert.deepEqual(unchanged.asked, { path: ISSUES, etag: '"t1"' }, "the held tag is sent");
  assert.equal(send(undefined, ok("t1")).asked.etag, undefined, "no tag held: unconditional");
  assert.equal(send('"t1"', ok("t2")).got.changed, true, "POSITIVE CONTROL: a new tag moves it");
  assert.equal(send('"t1"', ok("t1")).got.changed, false, "a 200 carrying the SAME tag (a cache ignoring the condition) is not a change");
  assert.equal(send('"t1"', unreadable(502)).got.changed, true, "a server error is a change: fail towards reading");
  assert.equal(send('"t1"', unreadable(null)).got.changed, true, "silence is a change");
  const gone = send('"t1"', unreadable(404));
  assert.deepEqual([gone.got.changed, gone.got.etag], [false, "absent"], "no Actions is a steady state");
  assert.equal(send("absent", unreadable(404)).asked.etag, undefined, "and `absent` is never sent as a tag");
});

const configDirectory = () => temporaryDirectory("tick-snapshot-cfg-");
const gen = (directory: string, repository: string) => {
  const path = join(directory, "read-cache", "gen", slugOf(repository));
  return existsSync(path) ? readFileSync(path, "utf8").trim().split(" ").map(Number) : null;
};

test("#4148: a refresh moves a repository's generation only when a probe says it changed (or the re-read is due), and always writes the verification time", () => {
  const directory = configDirectory();
  const answers = { [ISSUES]: ok("i1"), [RUNS]: ok("r1") };
  host(answers);
  const first = refreshTickSnapshot({ repos: [REPO], homeRepo: "a11ign/a11ign", configDir: directory, nowMs: T0 });
  assert.match(first[0], /CHANGED/);
  assert.deepEqual(gen(directory, REPO), [1, T0 / SEC], "the first refresh starts a generation");
  const quiet = { [ISSUES]: notModified, [RUNS]: notModified };
  host(quiet);
  refreshTickSnapshot({ repos: [REPO], homeRepo: "a11ign/a11ign", configDir: directory, nowMs: T0 + 60 * SEC });
  assert.deepEqual(gen(directory, REPO), [1, T0 / SEC + 60], "nothing changed: the counter holds and the verification moves");
  host({ [ISSUES]: ok("i2"), [RUNS]: notModified });
  refreshTickSnapshot({ repos: [REPO], homeRepo: "a11ign/a11ign", configDir: directory, nowMs: T0 + 120 * SEC });
  assert.deepEqual(gen(directory, REPO), [2, T0 / SEC + 120], "POSITIVE CONTROL: a new tag on one probe moves it");
  host(quiet);
  refreshTickSnapshot({ repos: [REPO], homeRepo: "a11ign/a11ign", configDir: directory, nowMs: T0 + (120 + MAX_UNCHANGED_SECONDS) * SEC });
  assert.equal(gen(directory, REPO)?.[0], 3, "unchanged for MAX_UNCHANGED_SECONDS: re-read anyway, what a probe cannot see is bounded");
});

test("#4148: the home repository's generation is also written under `default`, the name of a call that names no repository", () => {
  const directory = configDirectory();
  const answers = { [probePaths("a11ign/a11ign")[0]]: ok("a"), [probePaths("a11ign/a11ign")[1]]: ok("b"), [ISSUES]: ok("c"), [RUNS]: ok("d") };
  host(answers);
  refreshTickSnapshot({ repos: ["a11ign/a11ign", REPO], homeRepo: "a11ign/a11ign", configDir: directory, nowMs: T0 });
  assert.ok(gen(directory, "a11ign/a11ign") && gen(directory, ""), "home: its own name and `default`");
  assert.ok(gen(directory, REPO) && !existsSync(join(directory, "read-cache", "gen", "default.other")), "another repository: its own name only");
  assert.equal(slugOf("a11ign/agent-org"), "a11ign_agent-org", "the wrapper's `tr` makes the same name from `-R a11ign/agent-org`");
});

test("#4148: the tick sets A11Y_TICK_SNAPSHOT only when the refresh RAN, and says so in one line", () => {
  const project = { tracker: [{ repo: "a11ign/a11ign" }], code: [{ repo: "a11ign/a11ign" }, { repo: REPO }], repo: "a11ign/a11ign" } as never;
  const environment = new HandedVariables({ A11Y_TICK_SNAPSHOT: "stale" });
  const seen: string[][] = [];
  const said = refreshSnapshotOrSay({ declaration: () => project, configDir: "/cfg", env: environment, refresh: ({ repos }) => { seen.push(repos); return [`${repos[0]}: unchanged (304) generation 1`, `${repos[1]}: CHANGED (200 new tag) generation 2`]; } });
  assert.deepEqual(seen, [["a11ign/a11ign", REPO]], "the declared repositories, each once");
  assert.equal(environment.get("A11Y_TICK_SNAPSHOT"), "1");
  assert.match(said, /^SNAPSHOT 2 repositories, 1 changed \(a11ign\/agent-org\)$/);
  const failed = refreshSnapshotOrSay({ declaration: () => project, configDir: "/cfg", env: environment, refresh: () => { throw new Error("EACCES"); } });
  assert.equal(environment.get("A11Y_TICK_SNAPSHOT"), undefined, "a refresh that threw leaves no snapshot to believe");
  assert.match(failed, /NOT REFRESHED \(EACCES\): every read goes to GitHub/);
  environment.set("A11Y_TICK_SNAPSHOT", "1");
  assert.match(refreshSnapshotOrSay({ declaration: () => project, configDir: "", env: environment }), /SNAPSHOT OFF: GH_CONFIG_DIR is unset/);
  assert.equal(environment.get("A11Y_TICK_SNAPSHOT"), undefined);
});
