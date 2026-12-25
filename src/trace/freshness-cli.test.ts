// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the CLI cases run with a PATH whose `gh` is a recorder that exits 1; the incident's own `gh` is injected as a recording effect
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { after, afterEach, test } from "node:test";
import { DEFERRAL_LOG_FILE } from "../queue/deferral-log.ts";
import { readStore } from "./store.ts";
import { forgetActivation } from "../plugins/active.ts";
import type { UnreadableSource } from "./freshness-cli.types.ts";
import { MINUTE, turn, writeStore, message, setMtime } from "./freshness-fixture.ts";

afterEach(() => forgetActivation());

const TRACE = fileURLToPath(new URL("./trace.ts", import.meta.url));
const SCRATCH = mkdtempSync(join(tmpdir(), "freshness-cli-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../packaging/fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT },],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
/** A `gh` that records that it was called and fails: a mode that "calls no GitHub" leaves the record absent. */
const GH_BIN = join(SCRATCH, "fake-bin");
const GH_CALLS = join(SCRATCH, "gh-calls.log");
mkdirSync(GH_BIN);
writeFileSync(join(GH_BIN, "gh"), `#!/bin/sh\necho "$@" >> ${GH_CALLS}\nexit 1\n`, { mode: 0o755 });

const wakeRecord = (timestamp: string, session: string) => JSON.stringify({ type: "user", timestamp, message: { role: "user", content: `\n\n<pasted_content id="1">\nYou are \`${session}\` -- row 9001 has been claimed for you.\n</pasted_content>` } });
const blockRecord = (timestamp: string, id: string) => JSON.stringify({ type: "assistant", timestamp, requestId: `req_${id}`, message: { id, model: "claude-sonnet-5-5", role: "assistant", content: [{ type: "text", text: "x" }],
  usage: { input_tokens: 2, output_tokens: 50, cache_read_input_tokens: 6448, cache_creation_input_tokens: 100, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 100 } } } });

type CliHome = ReturnType<typeof cliHome>;

/** A scratch HOME for the CLI: a wake ledger, one transcript of one turn, and the places a run would write. */
function cliHome() {
  const directory = mkdtempSync(join(SCRATCH, "home-"));
  mkdirSync(join(directory, ".cache", "atomaut"), { recursive: true });
  writeFileSync(join(directory, ".cache", "atomaut", "wake-ledger"), "");
  mkdirSync(join(directory, ".claude", "projects", "-proj"), { recursive: true });
  const transcript = join(directory, ".claude", "projects", "-proj", "worker.jsonl");
  writeFileSync(transcript, `${[wakeRecord("2026-10-04T10:00:00.000Z", "worker-9001"), blockRecord("2026-10-04T10:00:04.000Z", "msg_w")].join("\n")}\n`);
  const storePath = join(directory, "events.ndjson");
  const run = (...flags: string[]) => spawnSync(process.execPath, [TRACE, "--", ...flags, "--store", storePath], {
    encoding: "utf8", cwd: PROJECT, env: { PATH: `${GH_BIN}:/usr/bin:/bin`, HOME: directory, ATOMAUT_HOST: HOST_FILE },
  });
  return { dir: directory, transcript, storePath, run };
}

test("`--ingest` adds the turn, a second run adds nothing, it prints one report line and the duplicate-id line, renders nothing and calls no GitHub", () => {
  const fakeHome = cliHome();
  const first = fakeHome.run("--ingest", "--since", "2026-10-01T00:00:00Z");
  assert.equal(first.status, 0, first.stderr);
  const lines = first.stdout.trim().split("\n");
  assert.deepEqual(lines.filter((line) => !/^ {2}COLD START: /.test(line)).length, 2, `one report line, the duplicate-id line (and, on a first run, the cold-start note) and no rendering: ${first.stdout}`);
  assert.match(lines[0], /^ingest: 1 transcripts read, 0 unchanged, \d+ events added, 0 failed/);
  assert.equal(lines.at(-1), "duplicate ids: 0 (0 extra lines)", "agent-org#476: the store's duplicate count is on the report, and zero is said");
  const turns = () => readStore(fakeHome.storePath).filter((event) => event.kind === "turn");
  assert.equal(turns().length, 1, "the transcript's turn is in the store");
  const stored = readFileSync(fakeHome.storePath, "utf8");
  const second = fakeHome.run("--ingest", "--since", "2026-10-01T00:00:00Z");
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /^ingest: 0 transcripts read, 1 unchanged, 0 events added, 0 failed/);
  assert.equal(readFileSync(fakeHome.storePath, "utf8"), stored, "the store is byte-identical after the second run");
  assert.equal(existsSync(GH_CALLS), false, "no `gh` was called");
});

test("HEY-249: `--ingest` keeps its own peak memory for the next lease, and `--freshness` keeps none", () => {
  const fakeHome = cliHome();
  const file = join(fakeHome.dir, ".cache", "atomaut", "trace-memory-ingest.json");
  fakeHome.run("--freshness");
  assert.equal(existsSync(file), false);
  assert.equal(fakeHome.run("--ingest", "--since", "2026-10-01T00:00:00Z").status, 0);
  const [bytes] = Object.values(JSON.parse(readFileSync(file, "utf8"))) as number[];
  assert.ok(bytes! > 10 * 1024 * 1024, `a node process holds more than 10 MB: ${bytes}`);
});

test("HEY-249: the unit's own entry runs to its end: it ingests and prints the store's line", () => {
  const fakeHome = cliHome();
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL("./freshness.ts", import.meta.url)), "--store", fakeHome.storePath], {
    encoding: "utf8", cwd: PROJECT, env: { PATH: `${GH_BIN}:/usr/bin:/bin`, HOME: fakeHome.dir, ATOMAUT_HOST: HOST_FILE, ATOMAUT_BUDGET_RUN: "1:test" },
  });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /^trace store: /m);
});

test("`--ingest` prints `duplicate ids: n` and exits 1 above zero, as it does for an unreadable source, and still adds what it read (agent-org#476)", () => {
  const fakeHome = cliHome();
  const since = ["--since", "2026-10-01T00:00:00Z"];
  writeFileSync(fakeHome.storePath, `${JSON.stringify({ id: "old", kind: "wake" })}\n${JSON.stringify({ id: "old", kind: "wake", n: 2 })}\n`);
  const run = fakeHome.run("--ingest", ...since);
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /^duplicate ids: 1 \(1 extra lines\)$/m);
  assert.match(run.stdout, /^ingest: 1 transcripts read/, "the transcript was still read: the failure is the count, not a refusal to ingest");
  assert.equal(readStore(fakeHome.storePath).filter((event) => event.kind === "turn").length, 1);
  const control = cliHome().run("--ingest", ...since);
  assert.equal(control.status, 0, `CONTROL: a store with each id once exits 0: ${control.stderr}`);
});

test("`--ingest` counts and exits on a failure of ANY source: an unreadable `gh` ledger or deferral log is `1 failed` and exit 1, and an absent one is not a failure", () => {
  const since = ["--since", "2026-10-01T00:00:00Z"];
  const clean = cliHome();
  const control = clean.run("--ingest", ...since);
  assert.equal(control.status, 0, `CONTROL: no ledger and no deferral log is a host that has had none, not a failure: ${control.stderr}`);
  assert.match(control.stdout, /^ingest: 1 transcripts read, 0 unchanged, \d+ events added, 0 failed.* level=info$/m);

  const unreadable = [
    { source: "gh call ledger", path: (directory: string) => join(directory, "workers", "gh", "gh-calls.tsv") },
    { source: "deferral log", path: (directory: string) => join(directory, ".cache", "atomaut", DEFERRAL_LOG_FILE) },
  ];
  for (const failing of unreadable) assertCountedAsFailed(failing, cliHome(), since);
});

/**
 * A path that exists and cannot be read as a file (a directory) fails the file: listed, state unmoved, never skipped.
 * @param failing the source that is made to fail
 * @param failing.source the source's name, as the report prints it
 * @param failing.path the path of the source, given the scratch home's directory
 * @param fakeHome the scratch home the run is made in
 * @param since the `--since` flag and its value, as the run takes them
 */
function assertCountedAsFailed({ source, path }: UnreadableSource, fakeHome: CliHome, since: string[]) {
  mkdirSync(path(fakeHome.dir), { recursive: true });
  const ran = fakeHome.run("--ingest", ...since);
  assert.match(ran.stdout, /^ingest: 1 transcripts read, 0 unchanged, \d+ events added, 1 failed.* level=error$/m, `${source}: the failure is counted\n${ran.stdout}${ran.stderr}`);
  const namedPath = RegExp.escape(path(fakeHome.dir));
  assert.match(ran.stdout, new RegExp(`^ {2}failed: ${namedPath}`, "m"), `${source}: and named`);
  assert.equal(ran.status, 1, `${source}: and the exit code says so, so a unit over it shows FAILED`);
}

test("`--freshness` exits 1 for a stale store and 0 for a fresh one, and 0 for an old store nobody is owed a turn for", () => {
  const fakeHome = cliHome();
  const now = Date.now();
  const touch = (ageMs: number) => { writeFileSync(fakeHome.transcript, `${message("assistant", now - ageMs)}\n`); setMtime(fakeHome.transcript, now - ageMs); };
  const freshnessRun = (storeAge: number, touchAge: number) => { writeStore(fakeHome.storePath, [turn("t1", now - storeAge)]); touch(touchAge); return fakeHome.run("--freshness"); };
  const fresh = freshnessRun(3 * MINUTE, 2 * MINUTE);
  assert.equal(fresh.status, 0, fresh.stdout + fresh.stderr);
  assert.match(fresh.stdout, /not stale/);

  const stale = freshnessRun(11 * MINUTE, 11 * MINUTE);
  assert.equal(stale.status, 1, stale.stdout + stale.stderr);
  assert.match(stale.stdout, /STALE/);

  touch(60 * MINUTE);
  const quiet = fakeHome.run("--freshness");
  assert.equal(quiet.status, 0, "NEGATIVE CONTROL: the same 11-minute-old store, every transcript untouched for an hour");
  assert.match(quiet.stdout, /no session is working/);
  assert.equal(existsSync(GH_CALLS), false, "no `gh` was called");
});
