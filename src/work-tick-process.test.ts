// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Ticks run as real processes from a temporary `src/`: one over the limit, one killed mid-run, one whose gate crashes.
 * Nothing here reaches the network: the tick's PATH holds no `gh`.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { forgetActivation } from "./plugins/active.ts";
import { inDir } from "./ticks/work-tick-health-fixture.ts";
import { TICK_KILLED, TICK_RECORD_FILE, readMarker, readTickRecordState, tickMarkerPath } from "./ticks/work-tick-health.ts";

afterEach(() => forgetActivation());

const SRC = fileURLToPath(new URL(".", import.meta.url));
const PRELOAD = join(SRC, "lib", "crash-exit.ts");

/**
 * A tick run from a temporary `src/`, whose `wake` appends whatever it is handed to `delivered.jsonl` beside the ledger.
 * Its `package.json` says the directory is an ES module, since tsx reads a loose .ts as CommonJS without it, and a .mjs it reaches then fails on its top-level await.
 * The environment empties `GH_CONFIG_DIR`, since a tick given an account directory probes GitHub and writes a read-cache under it.
 * `runUntilKilled` must kill after the loader has compiled the tick and written its marker, which under a loaded suite took over 1.2 s.
 * @param dir the temporary directory the tick runs in
 * @param gate the source of the stub `work-gate.ts`
 */
function tickIn(dir: string, gate = "process.exit(0);") {
  const src = join(dir, "src");
  mkdirSync(src);
  writeFileSync(join(src, "package.json"), '{"type":"module"}');
  const own = new Set(["work-tick.ts", "work-gate.ts", "wake.ts"]);
  for (const name of readdirSync(SRC).filter((entry) => !own.has(entry))) symlinkSync(join(SRC, name), join(src, name));
  writeFileSync(join(src, "work-tick.ts"), readFileSync(join(SRC, "work-tick.ts"), "utf8"));
  writeFileSync(join(src, "work-gate.ts"), gate);
  writeFileSync(join(src, "wake.ts"),
    `export * from ${JSON.stringify(join(SRC, "wake.ts"))};\n`
    + `import { appendFileSync, readFileSync } from "node:fs";\nimport { fileURLToPath } from "node:url";\n`
    + `if (process.argv[1] === fileURLToPath(import.meta.url)) appendFileSync(${JSON.stringify(join(dir, "delivered.jsonl"))}, readFileSync(0, "utf8"));\n`);
  mkdirSync(join(dir, "empty"));
  const ledger = join(dir, "ledger.jsonl");
  const env = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => {
    const base: NodeJS.ProcessEnv = { ...process.env, PATH: join(dir, "empty"), GH_CONFIG_DIR: "", ...extra };
    delete base.INVOCATION_ID;
    return base;
  };
  const args = [`--import=${PRELOAD}`, join(src, "work-tick.ts"), `--ledger=${ledger}`];
  return {
    marker: tickMarkerPath(ledger),
    recordState: join(dirname(ledger), TICK_RECORD_FILE),
    run: (extra?: NodeJS.ProcessEnv) => spawnSync(process.execPath, args, { encoding: "utf8", cwd: dir, env: env(extra) }),
    runUntilKilled: (killAfterMs: number) => spawnSync(process.execPath, args, { encoding: "utf8", cwd: dir, env: env(), timeout: killAfterMs, killSignal: "SIGKILL" }),
    delivered: () => (existsSync(join(dir, "delivered.jsonl")) ? readFileSync(join(dir, "delivered.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []),
  };
}

test("#3567 CONTROL, through the tick: an ordinary tick tells nobody, and leaves no marker behind", () => inDir((dir) => {
  const tick = tickIn(dir);
  const ran = tick.run();
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(tick.delivered(), []);
  assert.equal(existsSync(tick.marker), false, "a tick that ends by itself clears its marker");
}));

test("agent-org#1208, through the tick: a tick over the limit wakes NOBODY, says its record is unwritten (this tick has no `gh` on its PATH, so the row can be neither written nor created), and clears its marker", () => inDir((dir) => {
  const tick = tickIn(dir, `setTimeout(() => process.exit(0), 1300);`);
  const ran = tick.run({ A11Y_TICK_SLOW_SECONDS: "1" });
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(tick.delivered(), [], "a slow tick is recorded, not delivered");
  assert.match(ran.stderr, /TICK RECORD NOT WRITTEN/);
  assert.notEqual(readTickRecordState(tick.recordState).unwritten, null, "the refusal is state, which org-health reads");
  assert.equal(existsSync(tick.marker), false);
}));

test("#3567, through the tick: a tick SIGKILLed mid-run leaves its marker, and the NEXT tick reports it ONCE and the one after reports nothing", () => inDir((dir) => {
  const tick = tickIn(dir, `setTimeout(() => process.exit(0), 8000);`);
  const killed = tick.runUntilKilled(4000);
  assert.equal(killed.signal, "SIGKILL");
  assert.equal(existsSync(tick.marker), true, "a killed tick cannot clear its marker, and that is the whole signal");
  assert.notEqual(readMarker(tick.marker)?.phase, null, "the marker names the phase the killed tick had begun (agent-org#1542)");
  assert.deepEqual(tick.delivered(), [], "and it told nobody, which is why the next one must");

  const next = tick.run();
  assert.equal(next.status, 0, next.stderr);
  const delivered = tick.delivered();
  assert.equal(delivered.length, 1, JSON.stringify(delivered));
  assert.equal(delivered[0].subject, TICK_KILLED);
  assert.equal(delivered[0].session, "ceo");
  assert.match(delivered[0].prompt, /It was in phase "/, "the order names the phase");
  assert.equal(existsSync(tick.marker), false, "read, and cleared");

  assert.equal(tick.run().status, 0);
  assert.equal(tick.delivered().length, 1, "a third tick finds nothing: one report per killed tick");
}));

test("#3567, through the tick: a tick whose gate CRASHES clears its marker too, so it is not later reported as killed (`incident:gate-crash` reads a crash)", () => inDir((dir) => {
  const tick = tickIn(dir, `throw new Error("the gate crashed");`);
  const ran = tick.run();
  assert.notEqual(ran.status, 0, "CONTROL: the tick did not complete quietly");
  assert.equal(existsSync(tick.marker), false);
  assert.equal(tick.run().status, ran.status);
  assert.deepEqual(tick.delivered(), [], "and the next tick has no marker to read");
}));
