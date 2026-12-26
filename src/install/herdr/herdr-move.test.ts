// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `launchctl`, `herdr` and `ps` are a recording stand-in, and every plist is written into a temporary HOME
import { test } from "node:test";
import assert from "node:assert/strict";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { startHerdr } from "./herdr-move.ts";
import type { MoveDependencies } from "./herdr-move.types.ts";
import { IN_UNIT, macStandIn } from "./herdr-move-mac.ts";
import type { MacStandIn } from "./herdr-move-mac.types.ts";
import { main } from "../service.ts";

/**
 * The stand-in of `herdr-move-mac.ts`, with a temporary HOME of this test's own.
 * @param options the stand-in's settings: the herdr state, the launchctl answers and the start, without the HOME
 */
const mac = (options: Omit<MacStandIn, "home">) => macStandIn({ ...options, home: temporaryDirectory("herdr-move-") });

function io() {
  const out: string[] = [];
  const error: string[] = [];
  return { out, err: error, console: { log: (line: string) => { out.push(line); }, error: (line: string) => { error.push(line); } } };
}

test("the macOS move, with launchctl and herdr stubbed, completes and reports each step in order, then a result line", async () => {
  const { deps, services, calls, unit } = mac({ from: { kind: "elsewhere", where: "process group of pid 4242" } });
  const said = io();
  assert.equal(await main(["start", "herdr", "--move"], services, { out: said.console, moveDeps: deps }), 0);
  assert.deepEqual(said.err, []);
  const [one, two, three, four, ...rest] = said.out;
  assert.equal(one, `step 1 of 4: registered the herdr unit (launchd io.github.atomaut.herdr, ${unit.path})`);
  assert.equal(two, "step 2 of 4: stopped the herdr server that ran outside the unit (process group of pid 4242); herdr restores its workspaces when the unit's server is up");
  assert.equal(three, `step 3 of 4: started the herdr unit (launchd io.github.atomaut.herdr), logging to ${unit.log}`);
  assert.equal(four, `step 4 of 4: the herdr server for session work answers in the unit (${IN_UNIT.where})`);
  assert.equal(rest.at(-1), "moved herdr into its service: the server for session work runs in io.github.atomaut.herdr, and herdr restores its workspaces in it");
  const stop = calls.indexOf("herdr --session work server stop");
  const bootstrap = calls.findIndex((call) => call.startsWith("launchctl bootstrap gui/501 "));
  assert.ok(stop !== -1 && bootstrap > stop, `the outside server is stopped, then launchd bootstraps the unit: ${calls.join(" | ")}`);
});

test("a move on a server already in the unit says it stopped nothing, and a unit already registered is said so", async () => {
  const { deps, unit, files } = mac({ from: IN_UNIT });
  files.set(unit.path, "registered earlier");
  const said: string[] = [];
  await startHerdr({ move: true }, deps, (line) => { said.push(line); });
  assert.equal(said[0], `step 1 of 4: registered the herdr unit (launchd io.github.atomaut.herdr, already registered at ${unit.path})`);
  assert.equal(said[1], "step 2 of 4: no herdr server ran outside the unit, so none was stopped");
  assert.match(said[3], /^step 4 of 4: the herdr server for session work answers in the unit/);
});

test("a server that never comes up in the unit refuses at step 4, naming the log and the fix, after steps 1 to 3 were said", async () => {
  const { deps, services, unit } = mac({ from: { kind: "none" }, afterStart: { kind: "none" } });
  const said = io();
  assert.equal(await main(["start", "herdr", "--move"], services, { out: said.console, moveDeps: deps }), 2);
  assert.deepEqual(said.out.map((line) => line.slice(0, 11)), ["step 1 of 4", "step 2 of 4", "step 3 of 4"], "what was done stays on screen");
  assert.equal(said.err.length, 1);
  assert.ok(said.err[0].startsWith("atomaut: step 4 of 4 (waiting for the server in the unit) failed: the herdr server for session work is not running in the unit 10s after it started."), said.err[0]);
  assert.ok(said.err[0].includes(`Read ${unit.log}, then run \`atomaut start herdr\``), said.err[0]);
});

test("a launchctl that refuses the unit fails step 3 with the fix, and a herdr that will not stop fails step 2 with its hand-run command", async () => {
  const started = mac({ from: { kind: "none" }, answers: { "launchctl bootstrap": { status: 5, stdout: "", stderr: "Bootstrap failed: 5: Input/output error" } } });
  await assert.rejects(() => startHerdr({ move: true }, started.deps), (error: Error) => error.message.startsWith("step 3 of 4 (starting the unit) failed: ")
    && error.message.includes("Bootstrap failed: 5") && error.message.includes("Run `atomaut status herdr` and read "));
  const stuck = mac({ from: { kind: "instance", where: "/i" }, answers: { "herdr --session": { status: 1, stdout: "", stderr: "boom" } } });
  await assert.rejects(() => startHerdr({ move: true }, stuck.deps), (error: Error) => error.message.startsWith("step 2 of 4 (stopping the outside server) failed: herdr would not stop its server for session work: boom. Nothing was started.")
    && error.message.includes("Run `herdr --session work server stop` by hand, then `atomaut start herdr --move` again"));
});

test("a unit that cannot be written fails step 1 and says which folder to make writable", async () => {
  const { deps, unit } = mac({ from: { kind: "none" } });
  const unwritable: MoveDependencies = { ...deps, services: { ...deps.services, write: () => { throw new Error("EACCES: permission denied"); } } };
  await assert.rejects(() => startHerdr({ move: true }, unwritable), (error: Error) => error.message.startsWith("step 1 of 4 (registering the unit) failed: EACCES: permission denied. Make ")
    && error.message.includes(unit.path.slice(0, unit.path.lastIndexOf("/"))));
});

test("a plain start of herdr prints no steps and does not wait for the server to answer", async () => {
  const { deps } = mac({ from: { kind: "none" }, afterStart: { kind: "none" } });
  const said: string[] = [];
  const started = await startHerdr({ move: false }, deps, (line) => { said.push(line); });
  assert.equal(started.id, "io.github.atomaut.herdr");
  assert.deepEqual(said, []);
});

test("HEY-20: a move whose deps carry no `start` bootstraps the unit through launchctl, as it did before the seam", async () => {
  const { deps, calls } = mac({ from: { kind: "none" } });
  assert.equal("start" in deps, false);
  await startHerdr({ move: true }, deps);
  assert.ok(calls.some((call) => call.startsWith("launchctl bootstrap gui/501 ")), calls.join(" | "));
});

test("HEY-20: a `start` that never settles ends step 3 with the time-out, and launchctl is never asked to bootstrap", async () => {
  const { deps, calls } = mac({ from: { kind: "none" }, start: () => new Promise(() => undefined) });
  const said: string[] = [];
  await assert.rejects(() => startHerdr({ move: true }, { ...deps, limitMs: 20 }, (line) => { said.push(line); }), (error: Error) => error.message.startsWith("step 3 of 4 (starting the unit) failed: `starting the herdr unit` did not finish within 0.02s. Run `atomaut status herdr` and read "));
  assert.deepEqual(said.map((line) => line.slice(0, 11)), ["step 1 of 4", "step 2 of 4"]);
  assert.equal(calls.some((call) => call.startsWith("launchctl bootstrap")), false);
});
