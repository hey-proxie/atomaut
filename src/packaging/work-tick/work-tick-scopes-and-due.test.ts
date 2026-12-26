// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the probes are the fake code host's, which RECORDS each ask (A11-160, step 9); nothing here reaches GitHub or any account's config.

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { probePaths, refreshTickSnapshot, slugOf } from "../../ticks/tick-snapshot.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { EVENT_QUEUE_ENTRY, parseHostConfig } from "../../host/host-config.ts";
import type { QueueLine } from "../../event-receiver-program.ts";
import { readTickScopes } from "../../ticks/tick-scopes.ts";
import { writeDueIndex } from "../../readings/due-index.ts";
import type { DueEntry } from "../../readings/due-index.types.ts";
import type { StateDirectoryFixture, TickFixture, TickOptions } from "./work-tick-scopes-and-due.types.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { HandedVariables } from "../../handed-environment.test.support.ts";

const SCRATCH = temporaryDirectoryForFile("work-tick-scopes-and-due-");
/** A copy of the fixture, since work-tick.ts resolves the checkout it serves when it is imported. */
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
const HOST_BASE = { schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } };
writeFileSync(HOST_FILE, JSON.stringify(HOST_BASE));
process.env.ATOMAUT_HOST = HOST_FILE;
const { refreshSnapshotOrSay, TICK_SCOPES_ENTRY, TICK_SCOPES_ENV, DUE_INDEX_ENTRY, DUE_TICK_ENTRY } = await import("../../work-tick-program.ts");

const SEC = 1000;
const T0 = Date.parse("2026-10-11T19:00:00Z");
const HOME_REPO = "a11ign/a11ign";
const OTHER = "a11ign/agent-org";
const REPOS = [HOME_REPO, OTHER];
const RECONCILE_MINUTES = 20;
const project = { tracker: [{ repo: HOME_REPO }], code: [{ repo: HOME_REPO }, { repo: OTHER }], repo: HOME_REPO } as never;

afterEach(() => forgetActivation());

/**
 * The fake code host (installed as the active one) answering 200 with one tag and a body that lists nothing, and RECORDING every probe it is asked (`calls`).
 * So a test reads no call as a count of zero, not as a claim.
 */
const recordingGh = () => {
  const host = createFakeCodeHost();
  const readouts = host.rowsWorld.tail.readouts;
  for (const path of REPOS.flatMap(probePaths)) readouts.probes.set(path, { status: 200, etag: '"t1"', facts: { newest: null, count: 0 } });
  substituteCodeHost(host);
  return { calls: readouts.probeAsks };
};

const counter = (directory: string, repository: string) => {
  const text = readFileSync(join(directory, "read-cache", "gen", slugOf(repository)), "utf8");
  return Number(text.trim().split(" ", 1)[0]);
};

const entry = (over: Partial<QueueLine> = {}): QueueLine => ({ deliveryId: "d-1", event: "pull_request", action: "opened", repo: OTHER, number: 7, sha: "abc", receivedAt: new Date(T0).toISOString(), ...over });
const append = (queue: string, ...lines: QueueLine[]) => appendFileSync(queue, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));

/** A webhook host whose previous tick ran at T0 + 10 s, the arrangement the due tests start from; it records that tick's time. */
function hostAfterTickAt10s() {
  const fixture = webhookHost();
  const config = polled();
  const environment = new HandedVariables();
  tickAt(fixture, T0 + 10 * SEC, { env: environment, configDir: config });
  return { fixture, cfg: config, env: environment };
}

/**
 * One real `refreshSnapshotOrSay` at `nowMs` against `fixture`, with the heartbeat written `heartbeatAgeSeconds` before it (fresh by default). Returns what the tick said
 * and the gh calls it made.
 *
 * @param fixture the webhook or poll host, with its state directory and queue
 * @param fixture.host the host configuration the tick reads
 * @param fixture.alive the path of the receiver's heartbeat file
 * @param nowMs the time the tick runs at, in milliseconds
 * @param options the variables the tick hands over, the cache directory, and how old the heartbeat is
 * @param options.env the variables the tick hands over, which it sets or unsets
 * @param options.configDir the cache directory the tick reads its generations from
 * @param options.heartbeatAgeSeconds how old the receiver's heartbeat is when the tick runs
 */
function tickAt(fixture: TickFixture, nowMs: number, { env, configDir, heartbeatAgeSeconds = 5 }: TickOptions) {
  writeFileSync(fixture.alive, `${new Date(nowMs - heartbeatAgeSeconds * SEC).toISOString()}\n`);
  const gh = recordingGh();
  const said = refreshSnapshotOrSay({ declaration: () => project, configDir, env, host: () => fixture.host, nowMs,
    refresh: (input) => refreshTickSnapshot({ ...input, nowMs }) });
  return { said, calls: gh.calls };
}
/**
 * A webhook host (or a poll one) whose state directory is scratch; the queue, cursor and heartbeat sit where the receiver unit puts them.
 *
 * @param source "webhook" or "poll", the event source the host declares
 */
function webhookHost(source: "webhook" | "poll" = "webhook") {
  const stateDirectory = temporaryDirectory("work-tick-scopes-and-due-state-");
  mkdirSync(join(stateDirectory, "events"), { recursive: true });
  const events = source === "webhook"
    ? { source, receiver: { port: 8787, secretPath: "/abs/path/to/webhook-secret", tunnel: "cloudflare" }, reconcileMinutes: RECONCILE_MINUTES }
    : { source };
  const host = parseHostConfig(JSON.stringify({ ...HOST_BASE, stateDir: stateDirectory, events }), "host.json");
  const queue = join(stateDirectory, EVENT_QUEUE_ENTRY);
  return { host, stateDir: stateDirectory, queue, alive: `${queue}.alive` };
}

/** A cache directory that has had one poll refresh at `T0`, so every repository holds generation 1. */
function polled() {
  const directory = temporaryDirectory("work-tick-scopes-and-due-cfg-");
  recordingGh();
  refreshTickSnapshot({ repos: REPOS, homeRepo: HOME_REPO, configDir: directory, nowMs: T0 });
  return directory;
}

const dueIndexPath = (fixture: StateDirectoryFixture) => join(fixture.stateDir, DUE_INDEX_ENTRY);
const writeDue = (fixture: StateDirectoryFixture, repository: string, entries: DueEntry[]) => writeDueIndex({ path: dueIndexPath(fixture), repo: repository, entries });
const due = (at: number): DueEntry => ({ number: 1, dueAtMs: at, kind: "not-before" });

test("POSITIVE CONTROL: a webhook tick whose events name pull request 12 hands the gate that scope in A11Y_TICK_SCOPES_FILE, and the file reads back as exactly that scope", () => {
  const fixture = webhookHost();
  append(fixture.queue, entry({ number: 12, repo: OTHER }));
  const environment = new HandedVariables();
  const { calls } = tickAt(fixture, T0 + 30 * SEC, { env: environment, configDir: polled() });
  assert.deepEqual(calls, [], "a named repository is served from the cache: no gh call");
  assert.equal(environment.get(TICK_SCOPES_ENV), join(fixture.stateDir, TICK_SCOPES_ENTRY), "the gate is told where the scopes are");
  assert.deepEqual(readTickScopes(environment.get(TICK_SCOPES_ENV)!), [{ repo: OTHER, kind: "pr", number: 12 }]);
});

test("NEGATIVE CONTROL: a poll host hands no scopes: a stale variable inherited from the parent is removed, and the tick writes no scopes file and no time file", () => {
  const fixture = webhookHost("poll");
  append(fixture.queue, entry({ number: 12, repo: OTHER }));
  writeDue(fixture, OTHER, [due(T0 + 30 * SEC)]);
  const environment = new HandedVariables({ [TICK_SCOPES_ENV]: "/stale/tick-scopes.json" });
  const config = polled();
  const { said } = tickAt(fixture, T0 + 60 * SEC, { env: environment, configDir: config });
  assert.equal(counter(config, OTHER), 1, "a dated wait that came due is not in a poll tick's `changed`: the probes decide, as they always did");
  assert.equal(environment.get(TICK_SCOPES_ENV), undefined, "poll passes no scopes: the gate reads whole");
  assert.equal(existsSync(join(fixture.stateDir, TICK_SCOPES_ENTRY)), false, "poll writes no scopes file the gate could read");
  assert.equal(existsSync(join(fixture.stateDir, DUE_TICK_ENTRY)), false, "poll keeps no time either");
  assert.doesNotMatch(said, /EVENTS|due /, "and says what it always said");
});

test("a healthy webhook tick that named nothing hands over an empty scope list, which the gate reads as nothing changed, not as unknown", () => {
  const fixture = webhookHost();
  const environment = new HandedVariables();
  tickAt(fixture, T0 + 30 * SEC, { env: environment, configDir: polled() });
  assert.deepEqual(readTickScopes(environment.get(TICK_SCOPES_ENV)!), []);
});

test("a dead receiver hands over no scopes: it delivers nothing, so an empty list would tell the gate that nothing changed", () => {
  const fixture = webhookHost();
  append(fixture.queue, entry({ number: 12, repo: OTHER }));
  const environment = new HandedVariables({ [TICK_SCOPES_ENV]: "/stale/tick-scopes.json" });
  const { said, calls } = tickAt(fixture, T0 + 30 * SEC, { env: environment, configDir: polled(), heartbeatAgeSeconds: 400 });
  assert.match(said, /EVENTS UNHEALTHY \(heartbeat 400s\), probes run/);
  assert.equal(environment.get(TICK_SCOPES_ENV), undefined);
  assert.equal(existsSync(join(fixture.stateDir, TICK_SCOPES_ENTRY)), false);
  assert.equal(calls.length, 4, "the probes ran, as they do for a dead receiver");
});

test("a scopes file that cannot be written leaves the variable unset and says the gate reads whole", () => {
  const fixture = webhookHost();
  append(fixture.queue, entry({ number: 12, repo: OTHER }));
  mkdirSync(join(fixture.stateDir, TICK_SCOPES_ENTRY));
  const environment = new HandedVariables();
  const { said } = tickAt(fixture, T0 + 30 * SEC, { env: environment, configDir: polled() });
  assert.equal(environment.get(TICK_SCOPES_ENV), undefined, "the file the gate would read is the previous tick's, so it is not named");
  assert.match(said, /; EVENTS 1 event, oldest event waited 30s; SCOPES NOT HANDED \(.+\): the gate reads whole$/);
});

test("POSITIVE CONTROL (due): an instant between the previous tick and now adds its repository to `changed`, which bumps its generation, and makes no gh call", () => {
  const { fixture, cfg, env } = hostAfterTickAt10s();
  writeDue(fixture, OTHER, [due(T0 + 30 * SEC)]);
  const { said, calls } = tickAt(fixture, T0 + 60 * SEC, { env: env, configDir: cfg });
  assert.equal(counter(cfg, OTHER), 2, "the due repository's generation moved");
  assert.equal(counter(cfg, HOME_REPO), 1, "the repository with nothing due did not");
  assert.deepEqual(calls, []);
  assert.match(said, /; due a11ign\/agent-org$/);
});

test("an instant at or before the previous tick, or after now, does not make its repository due; one that has come due by a later tick does", () => {
  const { fixture, cfg, env } = hostAfterTickAt10s();
  writeDue(fixture, OTHER, [due(T0 + 10 * SEC), due(T0 + 5 * SEC)]);
  writeDue(fixture, HOME_REPO, [due(T0 + 120 * SEC)]);
  const quiet = tickAt(fixture, T0 + 60 * SEC, { env: env, configDir: cfg });
  assert.deepEqual([counter(cfg, HOME_REPO), counter(cfg, OTHER)], [1, 1], "neither instant is in (previous, now]");
  assert.deepEqual(quiet.calls, []);
  assert.doesNotMatch(quiet.said, /due /);
  const later = tickAt(fixture, T0 + 120 * SEC, { env: env, configDir: cfg });
  assert.equal(counter(cfg, HOME_REPO), 2, "now the future instant is due, and it is in (T0 + 60 s, T0 + 120 s]");
  assert.equal(counter(cfg, OTHER), 1, "the instants before the previous tick stay seen");
  assert.deepEqual(later.calls, []);
});

test("a corrupt due-index makes every declared repository due, since a half-written file says nothing about what passed", () => {
  const { fixture, cfg, env } = hostAfterTickAt10s();
  writeFileSync(dueIndexPath(fixture), "{\"version\":1,\"repos\":{");
  const { said, calls } = tickAt(fixture, T0 + 30 * SEC, { env: env, configDir: cfg });
  assert.deepEqual([counter(cfg, HOME_REPO), counter(cfg, OTHER)], [2, 2], "every declared repository is due, so every generation moved");
  assert.deepEqual(calls, []);
  assert.match(said, /due a11ign\/a11ign, a11ign\/agent-org$/);
});

test("NEGATIVE CONTROL (quiet): a healthy webhook tick with no event and nothing due makes ZERO gh calls, even with a due-index on disk", () => {
  const { fixture, cfg, env } = hostAfterTickAt10s();
  writeDue(fixture, OTHER, [due(T0 + 500 * SEC)]);
  const { said, calls } = tickAt(fixture, T0 + 30 * SEC, { env: env, configDir: cfg });
  assert.deepEqual(calls, [], "nothing named and nothing due: the snapshot asks GitHub nothing");
  assert.deepEqual([counter(cfg, HOME_REPO), counter(cfg, OTHER)], [1, 1]);
  assert.match(said, /^SNAPSHOT 2 repositories, 0 changed; EVENTS no events$/);
});

test("the first tick, with no previous-tick time, counts an instant already passed once, and the next tick does not count it again", () => {
  const fixture = webhookHost();
  const config = polled();
  const environment = new HandedVariables();
  writeDue(fixture, OTHER, [due(T0 + 30 * SEC)]);
  assert.equal(existsSync(join(fixture.stateDir, DUE_TICK_ENTRY)), false, "no time file yet: this is the first tick");
  const first = tickAt(fixture, T0 + 60 * SEC, { env: environment, configDir: config });
  assert.equal(counter(config, OTHER), 2, "a passed instant is due on the first tick");
  assert.match(first.said, /; due a11ign\/agent-org$/);
  const second = tickAt(fixture, T0 + 90 * SEC, { env: environment, configDir: config });
  assert.equal(counter(config, OTHER), 2, "the window is now (T0 + 60 s, T0 + 90 s]: the instant at T0 + 30 s is not in it");
  assert.deepEqual([first.calls, second.calls], [[], []]);
  assert.doesNotMatch(second.said, /due /);
});
