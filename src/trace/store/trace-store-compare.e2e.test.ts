// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every file is one this test writes, and an ingest reaches no GitHub
/** HEY-403: `scripts/trace-store-compare.ts` on a fixture store says the events, the report and the planted duplicates of its two sides are the same */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const CHECKOUT = fileURLToPath(new URL("../../..", import.meta.url));
const SCRIPT = fileURLToPath(new URL("../../../scripts/trace-store-compare.ts", import.meta.url));

/** The ISO time `secondsAgo` seconds before an hour ago, so the fixture's records fall inside the window. */
const at = (secondsAgo: number) => new Date(Date.now() - 3_600_000 - secondsAgo * 1000).toISOString();

function liveHome() {
  const home = temporaryDirectory("trace-compare-");
  const cache = join(home, "cache");
  mkdirSync(join(cache, "trace"), { recursive: true });
  mkdirSync(join(home, ".claude", "projects", "p"), { recursive: true });
  mkdirSync(join(home, "workers", "gh"), { recursive: true });
  const transcript = [
    { type: "user", timestamp: at(60), message: { role: "user", content: "\n\nYou are `worker-9001` -- row 9001 has been claimed for you.\n" } },
    { type: "assistant", timestamp: at(30), requestId: "r", message: { id: "msg_1", model: "claude-sonnet-5-5", role: "assistant", content: [{ type: "text", text: "x" }], usage: { input_tokens: 2, output_tokens: 5 } } },
  ];
  writeFileSync(join(home, ".claude", "projects", "p", "run-1.jsonl"), transcript.map((record) => `${JSON.stringify(record)}\n`).join(""));
  writeFileSync(join(home, "workers", "gh", "gh-calls.tsv"), `${at(45)}\ta11ign-ai-workers\tgraphql\t1\t0\tissue view\tw1\tzsh -c gh\trun-1\n`);
  writeFileSync(join(cache, "wake-ledger"), "");
  const store = join(cache, "trace", "events.ndjson");
  writeFileSync(store, `${JSON.stringify({ id: "turn:held", kind: "turn", source: "transcript", at: 1, session: "ceo", row: null, pr: null, repo: null })}\n`);
  return { home, store };
}

test("HEY-403: the comparison of two checkouts over copies of a store says same for events, report and duplicates, and leaves the live store and no folder behind", () => {
  const { home, store } = liveHome();
  const work = join(home, "work");
  const before = readFileSync(store, "utf8");
  const run = runNode({ dir: home, env: { ...process.env } }, CHECKOUT, [SCRIPT, "--before", CHECKOUT, "--after", CHECKOUT, "--store", store, "--home", home, "--work", work, "--repo", "a11ign/a11ign"]);
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /^events: same$/m);
  assert.match(run.output, /^report: same$/m);
  assert.match(run.output, /^duplicates: same .*turn:held/m);
  assert.match(run.output, /^after hourly +wall [\d.]+ s, CPU [\d.]+ s, peak \d+ MB, written [\d.]+ MB$/m);
  assert.equal(readFileSync(store, "utf8"), before);
  assert.deepEqual(readdirSync(work), []);
});
