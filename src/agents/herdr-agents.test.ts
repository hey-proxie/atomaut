import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { present } from "../lib/present.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { thrownFields } from "../lib/thrown.ts";
import { recordingHerdr } from "../packaging/wake/stand-ins-fixture.ts";
import { closedNote, closedNoteAsync, herdrRun, herdrRunAsync, openPane, openPaneAsync, readAgents, readAgentsAsync } from "./herdr-agents.ts";
import type { Call, HerdrRun, ListingWorkspace, OnTick, PaneReadFaults, StringAnswer, StubHerdr, Undo } from "./herdr-agents.types.ts";

const cleanups: Undo[] = [];
afterEach(() => { while (cleanups.length > 0) cleanups.pop()?.(); });

/**
 * A directory holding a `herdr` that runs `body` (a shell script), first on PATH until the test ends; its `log` file collects each call's arguments.
 *
 * @param body the shell script the stub runs after logging its arguments
 */
function stubHerdr(body: string): StubHerdr {
  const directory = temporaryDirectory("herdr-async-");
  const log = join(directory, "calls.log");
  writeFileSync(join(directory, "herdr"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n${body}\n`);
  chmodSync(join(directory, "herdr"), 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${directory}:${before ?? ""}`;
  cleanups.push(() => { process.env.PATH = before; });
  return { log, calls: () => { try { return readFileSync(log, "utf8").split("\n").filter(Boolean); } catch { return []; } } };
}

/**
 * What `fn` writes to this process's stderr while it runs.
 *
 * @param function_ the call whose stderr is collected
 */
async function stderrOf(function_: Call): Promise<string> {
  const written: string[] = [];
  await runCapturingStderr(function_, written);
  return written.join("");
}

async function runCapturingStderr(function_: Call, written: string[]): Promise<void> {
  const restore = captureStderr(written);
  try { await function_(); } catch { return; } finally { restore(); }
}

function captureStderr(written: string[]): Undo {
  const original = process.stderr.write;
  process.stderr.write = ((chunk: unknown) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = original; };
}

test("herdrRunAsync resolves what herdr printed, called with the arguments it was given", async () => {
  const herdr = stubHerdr(`printf '{"result":{}}'`);
  assert.equal(await herdrRunAsync(["--session", "org", "workspace", "list"]), '{"result":{}}');
  assert.deepEqual(herdr.calls(), ["--session org workspace list"]);
});

test("herdrRunAsync rejects as herdrRun throws: status, stdout and stderr on the error, and a refusal is written to stderr", async () => {
  stubHerdr(String.raw`printf 'out' ; printf '{"error":{"code":"bad_flag"}}\n' >&2; exit 3`);
  const sync = (() => { try { herdrRun(["x"]); } catch (error) { return thrownFields(error); } })();
  let thrown: unknown;
  const written = await stderrOf(async () => { try { return await herdrRunAsync(["x"]); } catch (error) { thrown = error; throw error; } });
  const fields = thrownFields(thrown);
  assert.equal(fields.status, 3);
  assert.equal(fields.stdout, "out");
  assert.equal(fields.stderr, sync?.stderr);
  assert.match(String(fields.message), /^Command failed: herdr x\n/);
  assert.equal(written, sync?.stderr);
});

test("herdrRunAsync keeps the answers of an ended seat out of stderr, as herdrRun does", async () => {
  stubHerdr(String.raw`printf '{"error":{"code":"agent_not_found"}}\n' >&2; exit 1`);
  let thrown: unknown;
  const written = await stderrOf(async () => { try { return await herdrRunAsync(["agent", "get", "worker-1"]); } catch (error) { thrown = error; throw error; } });
  assert.equal(written, "");
  assert.match(String(thrownFields(thrown).stderr), /agent_not_found/);
});

/** Whether a thrown failure has no status and no stderr and its message starts with `start`. */
const spawnFailureStarting = (start: string) => (error: unknown): boolean => {
  const { status, stderr, message } = thrownFields(error);
  return status === null && stderr === undefined && String(message).startsWith(start);
};

test("herdrRunAsync rejects with no status when herdr cannot start", async () => {
  const directory = temporaryDirectory("herdr-none-");
  const before = process.env.PATH;
  process.env.PATH = directory;
  cleanups.push(() => { process.env.PATH = before; });
  await assert.rejects(herdrRunAsync(["x"]), spawnFailureStarting("spawn herdr ENOENT"));
});

test("herdrRunAsync rejects with no status when herdr outlives its bound", async () => {
  stubHerdr("sleep 5");
  await assert.rejects(herdrRunAsync(["x"], 100), spawnFailureStarting("spawn herdr ETIMEDOUT"));
});

test("A11-379: the event loop goes on while herdr answers", async () => {
  stubHerdr("sleep 0.4");
  const ticks = await countTicksWhile(() => herdrRunAsync(["x"]));
  assert.ok(ticks >= 5, `the loop ran ${ticks} times in the 400 ms herdr took`);
});

async function countTicksWhile(run: Call): Promise<number> {
  let ticks = 0;
  await runWithTicker(run, () => { ticks += 1; });
  return ticks;
}

async function runWithTicker(run: Call, onTick: OnTick): Promise<void> {
  const timer = setInterval(onTick, 20);
  try { await run(); } finally { clearInterval(timer); }
}

/**
 * One scripted herdr. Both runners record the calls they make.
 *
 * @param answer what a call gets: a string, or an error to throw
 */
function scripted(answer: HerdrRun) {
  const calls: string[][] = [];
  const sync = (arguments_: string[]): string => { calls.push(arguments_); return answer(arguments_); };
  const later = async (arguments_: string[]): Promise<string> => { calls.push(arguments_); return answer(arguments_); };
  return { calls, sync, later };
}

const PANE_GONE = Object.assign(new Error("Command failed: herdr pane read"), { stderr: '{"error":{"code":"pane_not_found"}}\n' });

const listing = (...workspaces: ListingWorkspace[]) => JSON.stringify({ result: { workspaces: workspaces.map((w) => ({ label: w.label, agent_status: w.status, ...(w.id !== undefined && { workspace_id: w.id }) })) } });

/**
 * The org's listing with `worker-2` unknown and its pane refused, as the paneless line test reads it.
 * @param commandArguments the arguments of the herdr call
 */
const goneRun = async (commandArguments: string[]) => herdrOf([{ label: "worker-2", status: "unknown", id: "w4" }], { gone: ["w4:p1"] })(commandArguments);

/**
 * The org's listing: the standing panes and `others`, with the panes in `gone` refused by `pane read` and those in `broken` failing for another reason.
 *
 * @param others the agents listed besides the standing panes
 * @param options the panes that are refused or fail
 * @param options.gone the pane ids that `pane read` refuses as no longer existing
 * @param options.broken the pane ids whose read fails for another reason
 */
function herdrOf(others: ListingWorkspace[], { gone = [] as string[], broken = [] as string[] } = {}) {
  return (arguments_: string[]): string => {
    if (arguments_[2] === "workspace" && arguments_[3] === "list") return listing({ label: "ceo", status: "idle", id: "w1" }, { label: "orchestrator", status: "idle", id: "w2" }, ...others);
    if (arguments_[2] === "pane" && arguments_[3] === "read") return paneReadScreen(arguments_[4], { gone, broken });
    throw new Error(`unexpected herdr call: ${arguments_.join(" ")}`);
  };
}

function paneReadScreen(pane: string, { gone, broken }: PaneReadFaults): string {
  if (gone.includes(pane)) throw PANE_GONE;
  if (broken.includes(pane)) throw new Error("herdr did not answer");
  return "a screen";
}

const READ_CASES: [string, HerdrRun][] = [
  ["a listing of working agents", herdrOf([{ label: "worker-1", status: "working", id: "w3" }])],
  ["an org with no workspaces", () => listing()],
  ["a pane herdr no longer has", herdrOf([{ label: "worker-2", status: "unknown", id: "w4" }, { label: "worker-3", status: "unknown", id: "w5" }], { gone: ["w4:p1"] })],
  ["a pane that cannot be read for another reason", herdrOf([{ label: "worker-2", status: "unknown", id: "w4" }], { broken: ["w4:p1"] })],
  ["a workspace with no id", () => listing({ label: "worker-9", status: "unknown" })],
  ["herdr not answering", () => { throw new Error("no herdr"); }],
  ["an answer that is not JSON", () => "not json"],
  ["an answer with no workspaces", () => '{"result":{}}'],
];

for (const [name, answer] of READ_CASES) {
  test(`readAgentsAsync answers as readAgents does for ${name}, with the same calls in the same order`, async () => {
    const sync = scripted(answer);
    const later = scripted(answer);
    const saidSync: string[] = [];
    const saidAsync: string[] = [];
    const expected = readAgents({ run: sync.sync, say: (line) => { saidSync.push(line); } });
    const actual = await readAgentsAsync({ run: later.later, say: (line) => { saidAsync.push(line); } });
    assert.deepEqual(actual, expected);
    assert.deepEqual(later.calls, sync.calls);
    assert.deepEqual(saidAsync, saidSync);
  });
}

test("readAgentsAsync keeps null (herdr did not answer) apart from [] (the org has no workspaces)", async () => {
  assert.equal(await readAgentsAsync({ run: async () => { throw new Error("no herdr"); } }), null);
  assert.deepEqual(await readAgentsAsync({ run: async () => listing() }), []);
});

test("readAgentsAsync marks a pane herdr no longer has as paneless, and only then", async () => {
  const run = herdrOf([{ label: "worker-2", status: "unknown", id: "w4" }, { label: "worker-3", status: "unknown", id: "w5" }], { gone: ["w4:p1"], broken: ["w5:p1"] });
  const agents = await readAgentsAsync({ run: async (arguments_) => run(arguments_), say: () => {} });
  assert.equal(agents?.find((a) => a.label === "worker-2")?.paneless, true);
  assert.equal(agents?.find((a) => a.label === "worker-3")?.paneless, undefined);
});

test("readAgentsAsync says the paneless line once per change in the set, through one sink", async () => {
  const said: string[] = [];
  const say = (line: string) => { said.push(line); };
  await readAgentsAsync({ run: goneRun, say });
  await readAgentsAsync({ run: goneRun, say });
  assert.deepEqual(said, ["treated 1 listed agents with no pane as ended: worker-2"]);
});

const OPEN_ANSWER = (workspace: string | undefined, pane: string | undefined) => JSON.stringify({ result: { ...(pane !== undefined && { root_pane: { pane_id: pane } }), ...(workspace !== undefined && { workspace: { workspace_id: workspace } }) } });

const OPEN_CASES: [string, HerdrRun][] = [
  ["a pane opened", () => OPEN_ANSWER("w7", "w7:p1")],
  ["herdr refusing to create", () => { throw Object.assign(new Error("Command failed"), { stderr: "no room\n" }); }],
  ["a workspace with no pane id, which is closed", (arguments_) => (arguments_.includes("close") ? '{"type":"ok"}' : OPEN_ANSWER("w7", undefined))],
  ["a workspace with no pane id that will not close", (arguments_) => { if (arguments_.includes("close")) throw new Error("close refused"); return OPEN_ANSWER("w7", undefined); }],
  ["an answer naming neither", (arguments_) => (arguments_.includes("close") ? "{}" : OPEN_ANSWER(undefined, undefined))],
];

for (const [name, answer] of OPEN_CASES) {
  test(`openPaneAsync answers as openPane does for ${name}, with the same calls`, async () => {
    const sync = scripted(answer);
    const later = scripted(answer);
    const environment = { A11Y_REVIEWER_SESSION: "reviewer-1" };
    const expected = openPane(sync.sync, "reviewer-1", { env: environment, cwd: "/tree", session: "tickets" });
    const actual = await openPaneAsync(later.later, "reviewer-1", { env: environment, cwd: "/tree", session: "tickets" });
    assert.deepEqual(actual, expected);
    assert.deepEqual(later.calls, sync.calls);
  });
}

for (const [name, answer] of [["a workspace that closes", () => "{}"], ["a workspace that will not close", () => { throw new Error("busy"); }]] as [string, StringAnswer][]) {
  test(`closedNoteAsync words ${name} as closedNote does`, async () => {
    const sync = scripted(answer);
    const later = scripted(answer);
    assert.equal(await closedNoteAsync(later.later, "w7", { session: "tickets" }), closedNote(sync.sync, "w7", { session: "tickets" }));
    assert.deepEqual(later.calls, sync.calls);
  });
}

test("HEY-513: a session started again under its label has both its folders made young before herdr is asked for its workspace", async () => {
  const base = temporaryDirectory("async-pane-tmp-");
  const memory = { base: temporaryDirectory("async-pane-memory-"), preload: "/state/preload.cjs" };
  const folders = [base, memory.base].map((under) => join(under, "run-t-reviewer-1"));
  for (const folder of folders) {
    mkdirSync(folder, { mode: 0o700 });
    utimesSync(folder, new Date(0), new Date(0));
  }
  const before = Date.now() - 1000;
  const youngAtCreate: boolean[] = [];
  await openPaneAsync(async () => {
    youngAtCreate.push(...folders.map((folder) => statSync(folder).mtimeMs >= before));
    return "{}";
  }, "reviewer-1", { env: {}, tmpBase: base, memory });
  assert.deepEqual(youngAtCreate.slice(0, 2), [true, true]);
});

test("HEY-487: openPaneAsync gives the pane its memory folder, as openPane does", async () => {
  const base = temporaryDirectory("async-pane-tmp-");
  const memory = { base: temporaryDirectory("async-pane-memory-"), preload: "/state/preload.cjs" };
  const herdr = recordingHerdr();
  await openPaneAsync(async (commandArguments) => herdr.run(commandArguments), "reviewer-1", { env: {}, tmpBase: base, memory });
  const create = present(herdr.calls.find((commandArguments) => commandArguments.includes("create")), "the herdr call that creates the pane");
  assert.ok(create.includes(`ATOMAUT_MEMORY_FOLDER=${join(memory.base, "run-t-reviewer-1")}`), create.join(" "));
});
