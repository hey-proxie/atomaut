// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here calls `gh`; every dependency is injected, and the CLI cases run a command that is refused before any request
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { freshState } from "../routes/triage-provider.ts";
import { scoreSheet, type Reading } from "./triage-jev.ts";
import { loadLabels, scoreTriage } from "./triage-sample.ts";

const FAKE_KEY = "tsk-FAKE-0123456789-do-not-print";
const KEY_PATH = "/fake/typesafe/key";
const THRESHOLD = 0.9;
const HOST = { triage: { provider: "jev", keyPath: KEY_PATH, minConfidence: THRESHOLD } };
/**
 * Six rows of the frozen sheet are unreadable, and a row that cannot be read is wake whatever Jev says.
 */
const FROZEN = loadLabels();
const SCRIPTS = dirname(fileURLToPath(import.meta.url));

const made: string[] = [];
after(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });
const scratch = () => { const dir = mkdtempSync(join(tmpdir(), "triage-jev-")); made.push(dir); return dir; };

type Say = { choice: string; confidence: number; usage?: boolean };
type Reply = Say | { status: number } | { throws: true };
/** The `state` a request carried, parsed from its body: the fake answers by the row's `causeKey`, so the answer does not depend on the order the pool sent them in. */
type Call = { url: string; init: any; body: any };

/**
 * Everything one run can leak through is collected here, so the key's text is searched for in ALL of it.
 * @param answer answers a request by its row's causeKey, with the reply Jev gives or a failure
 * @param options the run's settings: how long each reply takes, and how the key is read
 * @param options.delayMs how long each reply waits, in milliseconds
 * @param options.readKey reads the key from a path, standing in for the key file
 */
function rig(answer: (causeKey: string) => Reply, options: { delayMs?: number; readKey?: (path: string) => string } = {}) {
  const net = fakeFetch(answer, options);
  const lines: string[] = [];
  const reads: string[] = [];
  const deps = {
    host: HOST, fetch: net.fn, state: freshState(), diagnostic: (line: string) => lines.push(line),
    readKey: options.readKey ?? ((path: string) => { reads.push(path); return FAKE_KEY; }),
  };
  return { deps, net, lines, reads };
}

function fakeFetch(answer: (causeKey: string) => Reply, { delayMs = 0 }: { delayMs?: number } = {}) {
  const calls: Call[] = [];
  const flight = { now: 0, max: 0 };
  const replyInFlight = async (causeKey: string) => {
    try {
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      return responseOf(answer(causeKey));
    } finally {
      flight.now -= 1;
    }
  };
  const fn = (async (url: string, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ url, init, body });
    flight.now += 1;
    flight.max = Math.max(flight.max, flight.now);
    return replyInFlight(body.state.causeKey);
  }) as unknown as typeof fetch;
  return { fn, calls, flight };
}

function responseOf(reply: Reply) {
  if ("throws" in reply) throw new Error(`connection refused ${KEY_PATH}`);
  if ("status" in reply) return { ok: false, status: reply.status, json: async () => ({}) };
  const answers = { label: { type: "choice", choice: reply.choice, probabilities: {}, confidence: reply.confidence } };
  return { ok: true, status: 200, json: async () => ({ model: "jev-1.13.0", answers, ...(reply.usage === false ? {} : { usage: { input_tokens: 500, output_tokens: 40 } }) }) };
}
const by = (readings: Reading[], position: number) => readings.find((r) => r.position === position) as Reading;
const say = (choice: string, confidence: number): Say => ({ choice, confidence });

test("the predictions file is accepted by the unchanged --score, and one with a label outside wake | digest | drop is refused", async () => {
  const { deps } = rig(() => say("digest", 0.95));
  const { readings } = await scoreSheet({ sheet: FROZEN, deps, threshold: THRESHOLD });
  assert.equal(readings.length, FROZEN.rows.length);
  const dir = scratch();
  const good = join(dir, "predictions.json");
  writeFileSync(good, JSON.stringify(readings));
  const score = (file: string) => spawnSync(process.execPath, [join(SCRIPTS, "triage-sample.ts"), "--score", file], { encoding: "utf8" });
  const accepted = score(good);
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.match(accepted.stdout, /WITHOUT them .*agreement \d+\/94/);
  assert.equal(scoreTriage(FROZEN.rows, readings).withExcluded.n, 100);
  assert.ok(FROZEN.rows.filter((r) => r.excluded).every((r) => by(readings, r.position).label === "wake"));
  const bad = join(dir, "bad.json");
  writeFileSync(bad, JSON.stringify(readings.map((r, i) => (i === 0 ? { ...r, label: "maybe" } : r))));
  const refused = score(bad);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /label "maybe" is not one of wake \| digest \| drop/);
});

test("a host with no jev provider is refused before any request and writes no file", () => {
  const dir = scratch();
  const host = join(dir, "host.json");
  writeFileSync(host, JSON.stringify({ schema: 1, home: "/h", binDir: "/h/bin", primary: "a", projects: [{ id: "a", checkout: "/h/a" }], gh: { workers: "/h/w", leads: "/h/l", leadsHeader: [], leadsWorkspaces: [] } }));
  const out = join(dir, "predictions.json");
  const ran = spawnSync(process.execPath, [join(SCRIPTS, "triage-jev.ts"), "--out", out, "--host", host], { encoding: "utf8" });
  assert.equal(ran.status, 1);
  assert.match(ran.stderr, /declares no `jev` triage provider/);
  assert.equal(existsSync(out), false);
  const declared = join(dir, "declared.json");
  writeFileSync(declared, JSON.stringify({ ...JSON.parse(readFileSync(host, "utf8")), triage: { provider: "jev", keyPath: join(dir, "no-such-key") } }));
  const unread = spawnSync(process.execPath, [join(SCRIPTS, "triage-jev.ts"), "--out", out, "--host", declared], { encoding: "utf8" });
  assert.doesNotMatch(unread.stderr, /declares no `jev` triage provider/);
  assert.equal(unread.status, 1, "and with a key that cannot be read, nothing asked came back readable, so the run does not look like a result");
  assert.ok(![unread.stdout, unread.stderr].join("").includes(join(dir, "no-such-key")), "the key's path is in no output");
});
