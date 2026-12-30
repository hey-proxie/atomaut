import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { testEach } from "../../../lib/test-each.ts";
import { createFakePublisher } from "../../../plugins/fakes/publisher.ts";
import { boardLogOf } from "../../board-log/board-log-capture.ts";
import { paneFixture } from "../../fixtures/pane/pane-fixtures.ts";
import { duringBoardStop, markBoardStopping, takingStopBack } from "../../pool/board-stop.ts";
import { herdrName, type QueueStore as Store } from "../../pool/pool.ts";
import { newPoolContext } from "../../pool/pool-context.ts";
import { poolFixture } from "../../pool/pool-fixture.ts";
import { publishDirectory, publishFolder } from "../../pool/pool-paths.ts";
import { createdWith, MIN, movableReads, T0 } from "../../pool-resume/pool-resume-fixture.ts";
import { STARTED_AGAIN_PROMPT } from "../../pool-resume/resume-prompt.ts";
import type { Queue, WriterRun } from "../../queue/queue-entries-and-outcomes.ts";
import { queueWriter } from "../../queue-store/queue.ts";
import { writerDirectory, writerFolder } from "../../ticket-source/ticket-paths.ts";
import { WAITING_FILE } from "../../worker-files/run-file-names.ts";
import { quickWatch } from "../quick-look.ts";
import type { Given, Hooks, Kind, Uncheckable } from "./board-run-reseat.test.types.ts";

const MENU = paneFixture("resume-menu");
const IDLE_PANE = paneFixture("idle");
const OLD_PANE = "w9:p1";
const STOPPED = "it stopped without writing an outcome";
const KINDS: readonly Kind[] = ["quick", "grill", "verify", "migrate", "here", "publish"];
const HOST_FILE = "/work/.agent-org/host.json";
const BARE = { HOME: "/home/agent" };
const NO_BUS = { DBUS_SESSION_BUS_ADDRESS: "disabled:" };
const TICKETS = { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." },
  publish: { run: "Post these pull requests: {prs}, then write {dir}/published.json", connectors: ["^mcp__chat__send$"] } };

/** What a run's `--name` starts with, by kind. */
const NAMED: Record<Kind, string> = { quick: "writer", grill: "writer", verify: "verify", migrate: "migrate", here: "here", publish: "publish" };

/** The id of a run of `kind`: its digits are the workspace the fake herdr lists the run's agent in until it opens another. */
const idOf = (kind: Kind): string => (kind === "publish" ? "p9" : "w9");

const onBoard = (queue: Queue, { kind, waitingSince, seenWorking = true }: Given): Queue => {
  const live = { phase: "running" as const, queuedAt: T0, startedAt: T0, workspace: "w9", pane: OLD_PANE, seenWorking };
  if (kind === "publish") return { ...queue, publish: { ...live, id: idOf(kind), keys: [], prs: [] } };
  const run: WriterRun = { ...live, id: idOf(kind), request: "Show them", mode: kind, placement: "manual", form: { repo: "nbl-ui-netbox" }, tickets: [],
    ...(waitingSince !== undefined && { waiting: { question: "Which goal?", since: waitingSince } }) };
  return { ...queue, writers: [run] };
};

/** One running run of the `given` kind in pane `w9:p1`, restored bare and idle unless said otherwise, before the board's first pass. */
function started(given: Given) {
  const clock = { now: T0 };
  const { held, reads, setHerdr } = movableReads();
  const made = poolFixture({ keys: [], now: () => clock.now, restartReads: reads, tickets: given.tickets ?? TICKETS });
  const isPublish = given.kind === "publish";
  const name = herdrName(`${isPublish ? "publish" : "writer"}-${idOf(given.kind)}`);
  const directory = isPublish ? publishDirectory(made.settings, idOf(given.kind)) : writerDirectory(made.settings, idOf(given.kind));
  const folder = isPublish ? publishFolder(made.settings) : writerFolder(made.settings, idOf(given.kind));
  mkdirSync(directory, { recursive: true });
  made.store.set(onBoard(made.store.get(), given));
  made.herdr.screens.set(OLD_PANE, given.screen ?? IDLE_PANE);
  if (given.env !== "unreadable") made.herdr.envs.set(OLD_PANE, given.env ?? BARE);
  made.status.set(name, given.status ?? "idle");
  const hooks: Hooks = { refused: null, on: {} };
  const answer = made.herdr.run;
  const herdr = (arguments_: string[]): string => {
    hooks.on[String(arguments_[3])]?.();
    if (arguments_[3] === hooks.refused) throw Object.assign(new Error("herdr exited 1"), { stderr: "no\n" });
    return answer(arguments_);
  };
  const dependencies = { restartReads: reads, herdr, publisher: createFakePublisher(), ...given.dependencies };
  let pool = made.restart(dependencies);
  const run = () => (isPublish ? present(made.store.get().publish, "the publish run of the board") : present(made.store.get().writers, "the list of writer runs on the board")[0]);
  const advance = async (ms = 30_000): Promise<void> => {
    clock.now += ms;
    await pool.tick();
  };
  const see = async (status: string, ms = 30_000): Promise<void> => {
    made.status.set(name, status);
    await advance(ms);
  };
  const restartBoard = (): void => void (pool = made.restart(dependencies));
  const sent = (noun: string, verb: string): string[][] => made.herdr.calls.filter((arguments_) => arguments_[2] === noun && arguments_[3] === verb);
  const starts = (): string[][] => sent("agent", "start").map((arguments_) => arguments_.slice(arguments_.indexOf("--") + 1));
  const creates = (): number => createdWith(made.herdr.calls).length;
  return { ...made, held, setHerdr, hooks, name, dir: directory, folder, run, advance, see, restartBoard, starts, creates,
    closes: () => sent("workspace", "close").map((arguments_) => arguments_[4]), keys: () => sent("agent", "send-keys").length, prompts: () => sent("agent", "prompt").length };
}

/** A person stops every run of the board's own in `store`. */
function finish(store: Store): void {
  const queue = store.get();
  store.set({ ...queue, writers: queue.writers?.map((run) => ({ ...run, phase: "finished" as const })), publish: queue.publish && { ...queue.publish, phase: "finished" } });
}

const linesWith = (lines: readonly string[], part: string): number => lines.filter((line) => line.includes(part)).length;

testEach("HEY-514: a run restored bare and idle with no outcome is started again once, with its environment, flags and session",
  KINDS.map((kind) => ({ name: `a ${kind} run`, kind })), async ({ kind }) => {
    const made = started({ kind });
    const lines = await boardLogOf(async () => {
      await made.advance();
      await made.advance();
    });
    assert.deepEqual([made.creates(), made.closes(), made.run().workspace, made.run().pane, made.run().phase, made.run().startedAt], [1, ["w9"], "w1", "w1:p1", "running", T0]);
    const [environment] = createdWith(made.herdr.calls);
    assert.equal(environment.DBUS_SESSION_BUS_ADDRESS, "disabled:");
    assert.equal(environment.ATOMAUT_TICKET_HOST, ["verify", "migrate", "here"].includes(kind) ? HOST_FILE : undefined);
    const [tail] = made.starts();
    assert.deepEqual(tail.slice(0, 3), [STARTED_AGAIN_PROMPT, "--resume", `session-${made.name}`]);
    for (const flag of ["--model", "--effort", "--settings", "--add-dir"]) assert.ok(tail.includes(flag), flag);
    assert.equal(tail[tail.indexOf("--name") + 1], `${NAMED[kind]}-${idOf(kind)}`);
    assert.deepEqual(tail.slice(-2), ["--disallowedTools", "AskUserQuestion"]);
    assert.equal(linesWith(lines, `${made.name} was started again in w1, not w9`), 1, lines.join(""));
  });

testEach("HEY-514: a run restored bare onto the resume menu is started again with no key pressed",
  KINDS.map((kind) => ({ name: `a ${kind} run`, kind })), async ({ kind }) => {
    const made = started({ kind, status: "blocked", screen: MENU });
    await made.advance();
    assert.deepEqual([made.creates(), made.keys(), made.run().workspace], [1, 0, "w1"]);
  });

testEach("HEY-514: a bare run that is working is left alone, and started again when it stops with no outcome",
  KINDS.map((kind) => ({ name: `a ${kind} run`, kind })), async ({ kind }) => {
    const made = started({ kind, status: "working", seenWorking: false });
    const lines = await boardLogOf(async () => {
      await made.advance();
      await made.advance();
    });
    assert.deepEqual([made.creates(), made.run().seenWorking], [0, true]);
    assert.equal(linesWith(lines, "is working but its pane was restored without its environment"), 1, lines.join(""));
    await made.see("done");
    if (kind === "grill") await made.advance();
    assert.deepEqual([made.creates(), made.run().phase], [1, "running"]);
  });

test("HEY-514: a bare run blocked on another dialog is left, and started again when it next stops", async () => {
  const made = started({ kind: "quick", status: "blocked" });
  await made.advance();
  assert.equal(made.creates(), 0);
  await made.see("idle");
  assert.equal(made.creates(), 1);
});

test("HEY-514: a bare run that wrote its outcome ends on it", async () => {
  const made = started({ kind: "publish" });
  writeFileSync(join(made.dir, "outcome.json"), JSON.stringify({ kind: "published", links: ["https://example.invalid/1"] }));
  writeFileSync(join(made.dir, "published.json"), JSON.stringify({ links: ["https://example.invalid/1"] }));
  await made.advance();
  assert.deepEqual([made.creates(), made.run().phase, made.run().failure], [0, "finished", undefined]);
});

testEach("HEY-514: a pane that holds either marker is not started again",
  [{ name: "the bus address", env: NO_BUS }, { name: "the run's unit", env: { ATOMAUT_RUN_UNIT: "atomaut-run.scope" } }], async ({ env }) => {
    const made = started({ kind: "grill", env });
    await made.advance();
    await made.advance();
    assert.deepEqual([made.creates(), made.closes()], [0, []]);
  });

test("HEY-514: an environment that cannot be read is not judged, and is read again on the next pass", async () => {
  const made = started({ kind: "quick", env: "unreadable", status: "working" });
  await made.advance();
  assert.equal(made.creates(), 0);
  made.herdr.envs.set(OLD_PANE, BARE);
  await made.see("idle");
  assert.equal(made.creates(), 1);
});

test("HEY-514: a run is started again at most once per restart, and again after a second herdr restart", async () => {
  const made = started({ kind: "quick" });
  await made.advance();
  made.herdr.restoreWithoutEnvironment();
  await made.advance();
  assert.equal(made.creates(), 1);
  made.setHerdr("2");
  await made.advance();
  assert.equal(made.creates(), 2);
});

test("HEY-514: a board started after the herdr restart finds a bare run and starts it again", async () => {
  const made = started({ kind: "quick", env: NO_BUS, status: "working" });
  await made.advance();
  made.setHerdr("2");
  made.herdr.envs.set(OLD_PANE, BARE);
  made.status.set(made.name, "idle");
  made.restartBoard();
  await made.advance();
  assert.equal(made.creates(), 1);
});

test("HEY-514: a waiting grill run is started again with no prompt and keeps its question and the time its wait began", async () => {
  const made = started({ kind: "grill", waitingSince: T0 });
  writeFileSync(join(made.dir, WAITING_FILE), JSON.stringify({ question: "Which goal?" }));
  await made.advance();
  await made.advance(3 * MIN);
  assert.equal(made.creates(), 1);
  assert.equal(made.starts()[0][0], "--resume");
  assert.deepEqual((made.run() as WriterRun).waiting, { question: "Which goal?", since: T0 });
});

test("HEY-514: a grill run that asks its question in a bare pane waits on it, and is then started again with no prompt", async () => {
  const made = started({ kind: "grill", status: "working" });
  writeFileSync(join(made.dir, WAITING_FILE), JSON.stringify({ question: "Which goal?" }));
  await made.advance();
  await made.see("done");
  const askedAt = T0 + MIN;
  assert.deepEqual([made.creates(), (made.run() as WriterRun).waiting], [0, { question: "Which goal?", since: askedAt }]);
  await made.advance();
  assert.deepEqual([made.creates(), made.starts()[0][0]], [1, "--resume"]);
});

test("HEY-514: a publish run whose workspace herdr will not close is not ended for it", async () => {
  const made = started({ kind: "publish", seenWorking: false });
  made.herdr.closing.refusal = "pane is busy";
  await made.advance();
  await made.advance();
  assert.deepEqual([made.run().phase, made.run().failure, made.closes().length, made.run().seenWorking], ["running", undefined, 1, false]);
});

test("HEY-514: a waiting grill run that read working before its menu showed is still told nothing", async () => {
  const made = started({ kind: "grill", waitingSince: T0, env: NO_BUS });
  await made.advance();
  made.held.boot = "boot-2";
  made.herdr.envs.set(OLD_PANE, BARE);
  await made.see("working");
  made.herdr.screens.set(OLD_PANE, MENU);
  await made.see("blocked");
  assert.deepEqual([made.creates(), made.starts()[0][0]], [1, "--resume"]);
});

testEach("HEY-514: a run that cannot be started again keeps its pane, says why once, and has its resume menu answered", [
  { name: "no session", given: { kind: "quick" }, lose: true, why: "it has no Claude session to resume" },
  { name: "untrusted folders", given: { kind: "quick", dependencies: { trustDirs: () => { throw new Error("folder not trusted"); } } }, why: "folder not trusted" },
  { name: "an unreadable host file", given: { kind: "verify", dependencies: { hostFileReadable: () => false } }, why: "which cannot be read" },
  { name: "no tickets.writer", given: { kind: "quick", tickets: {} }, why: "this machine names no tickets.writer" },
  { name: "no publisher", given: { kind: "publish", dependencies: { publisher: undefined } }, why: "this machine names no tickets.publish" },
] satisfies Uncheckable[], async ({ given, lose, why }) => {
  const made = started({ ...given, screen: MENU });
  if (lose === true) made.herdr.loseSessions();
  const lines = await boardLogOf(async () => {
    await made.advance();
    assert.equal(made.keys(), 1, "the menu is answered on the pass that keeps the pane");
    await made.advance();
  });
  assert.equal(linesWith(lines, `${made.name} keeps its pane, restored without its environment and flags:`), 1, lines.join(""));
  assert.equal(linesWith(lines, why), 1, lines.join(""));
  assert.deepEqual([made.creates(), made.closes(), made.keys(), made.run().phase], [0, [], 1, "running"]);
});

test("HEY-514: a check run is started again on a machine that names no tickets.writer", async () => {
  const made = started({ kind: "verify", tickets: {} });
  await made.advance();
  assert.equal(made.creates(), 1);
});

test("HEY-514: the run's folders are trusted before its old workspace is closed", async () => {
  const trusted: string[][] = [];
  const made = started({ kind: "quick", dependencies: { trustDirs: (directories) => { trusted.push([...directories]); } } });
  await made.advance();
  assert.deepEqual(trusted[0], [made.folder, made.dir]);
});

test("HEY-514: a blocked run whose pane cannot be read is not started again", async () => {
  const made = started({ kind: "quick", status: "blocked", screen: MENU });
  made.herdr.reading.refusal = "no such pane";
  await made.advance();
  assert.deepEqual([made.creates(), made.closes()], [0, []]);
});

const trustDialog = (folder: string): string => `Is this a project you created or one you trust?\n${folder}`;

testEach("HEY-514: the start dialog of the new pane is answered, as it starts or on a later pass", [
  { name: "a publish run's, at once", kind: "publish" as const, isLate: false }, { name: "a publish run's, later", kind: "publish" as const, isLate: true },
  { name: "a new-ticket run's, later", kind: "quick" as const, isLate: true },
], async ({ kind, isLate }) => {
  const made = started({ kind });
  made.hooks.on.start = () => {
    made.status.set(made.name, "blocked");
    if (!isLate) made.herdr.screens.set("w1:p1", trustDialog(made.folder));
  };
  await made.advance();
  const answeredAtStart = made.keys();
  made.herdr.screens.set("w1:p1", trustDialog(made.folder));
  await made.advance();
  assert.deepEqual([answeredAtStart > 0, made.keys() > answeredAtStart], [!isLate, isLate]);
});

test("HEY-514: a bare run at work is still watched as any working run is, on each pass", async () => {
  const made = started({ kind: "grill", status: "working", seenWorking: false });
  await made.advance();
  assert.equal(made.run().seenWorking, true);
  const queue = made.store.get();
  made.store.set({ ...queue, writers: present(queue.writers, "the list of writer runs on the board").map((run) => ({ ...run, waiting: { question: "Which goal?", since: T0 } })) });
  await made.advance();
  assert.equal((made.run() as WriterRun).waiting, undefined);
});

testEach("HEY-514: a first start writes the run's model into its settings",
  [{ name: "a new-ticket run", isPublish: false, model: "sonnet" }, { name: "a publish run", isPublish: true, model: "haiku" }], async ({ isPublish, model }) => {
    const tickets = { ...TICKETS, writer: { ...TICKETS.writer, model: "sonnet" } };
    const made = poolFixture({ keys: [], tickets });
    const queue = made.store.get();
    const writer = queueWriter(queue, { id: "w1", request: "file it", mode: "quick", placement: "auto", form: {} }, 0);
    made.store.set(isPublish ? { ...queue, publish: { id: "p1", keys: [], prs: [], phase: "queued", queuedAt: 0 } } : writer);
    await made.restart({ publisher: createFakePublisher() }).tick();
    const folder = isPublish ? publishFolder(made.settings) : writerFolder(made.settings, "w1");
    const written = readFileSync(join(folder, ".claude", "settings.local.json"), "utf8");
    assert.equal(JSON.parse(written).model, model);
  });

test("HEY-514: what the board kept of the old pane's menu is dropped, so the new pane is not told to carry on", async () => {
  const made = started({ kind: "quick", env: NO_BUS, screen: MENU });
  await made.advance();
  assert.equal(made.keys(), 1);
  made.setHerdr("2");
  made.herdr.envs.set(OLD_PANE, BARE);
  made.herdr.screens.set(OLD_PANE, IDLE_PANE);
  await made.advance();
  made.herdr.screens.set("w1:p1", IDLE_PANE);
  await made.advance();
  assert.deepEqual([made.creates(), made.prompts()], [1, 0]);
});

test("HEY-514: a waiting grill run whose new pane shows the resume menu while herdr calls it idle has it answered, with no restart read", async () => {
  const made = started({ kind: "grill", waitingSince: T0 });
  await made.advance();
  made.herdr.screens.set("w1:p1", MENU);
  await made.advance();
  assert.deepEqual([made.creates(), made.keys()], [1, 1]);
});

test("HEY-514: a run given another workspace since it was read is read again", async () => {
  const made = started({ kind: "grill", env: NO_BUS, status: "working" });
  writeSession(made.root, made.folder, "its-session");
  await made.advance();
  const queue = made.store.get();
  made.store.set({ ...queue, writers: present(queue.writers, "the list of writer runs on the board").map((run) => ({ ...run, workspace: "w7", pane: "w7:p1" })) });
  made.herdr.envs.set("w7:p1", BARE);
  await made.see("idle");
  assert.deepEqual([made.creates(), made.closes()], [1, ["w7"]]);
});

testEach("HEY-514: a refused close leaves what the publish run's record says of having worked",
  [{ name: "it had worked", seenWorking: true, phase: "finished" }, { name: "it had not", seenWorking: false, phase: "running" }], async ({ seenWorking, phase }) => {
    const made = started({ kind: "publish", seenWorking });
    made.herdr.closing.refusal = "pane is busy";
    await made.advance();
    assert.equal(made.run().phase, phase);
  });

testEach("HEY-514: a quick look leaves a run that was just started alone, and ends another on its outcome",
  [{ name: "a new-ticket run", kind: "quick" as const }, { name: "a publish run", kind: "publish" as const }], async ({ kind }) => {
    const made = started({ kind, status: "done" });
    writeFileSync(join(made.dir, "outcome.json"), JSON.stringify({ kind: "published", links: ["https://example.invalid/1"] }));
    writeFileSync(join(made.dir, "published.json"), JSON.stringify({ links: ["https://example.invalid/1"] }));
    const dependencies = made.deps({ publisher: createFakePublisher() });
    const context = newPoolContext(made.store, dependencies);
    context.startedHere.add(made.name);
    await quickWatch(context);
    assert.equal(made.run().phase, "running");
    context.startedHere.clear();
    await quickWatch(context);
    assert.notEqual(made.run().phase, "running");
  });

test("HEY-514: a board that stops while the old workspace closes starts no new one", async () => {
  const made = started({ kind: "quick" });
  await takingStopBack(async () => {
    made.hooks.on.close = markBoardStopping;
    await made.advance();
  });
  assert.deepEqual([made.creates(), made.closes()], [0, ["w9"]]);
});

test("HEY-514: a run stopped while its environment is read is left as it is", async () => {
  const made = started({ kind: "quick", dependencies: { paneEnv: () => { finish(made.store); return BARE; } } });
  await made.advance();
  assert.deepEqual([made.creates(), made.closes()], [0, []]);
});

test("HEY-514: a workspace herdr will not close is kept, and its resume menu answered", async () => {
  const made = started({ kind: "quick", screen: MENU });
  made.herdr.closing.refusal = "pane is busy";
  const lines = await boardLogOf(async () => {
    await made.advance();
    await made.advance();
  });
  assert.equal(linesWith(lines, "herdr would not close its workspace w9"), 1, lines.join(""));
  assert.deepEqual([made.creates(), made.closes().length, made.keys(), made.run().workspace], [0, 1, 1, "w9"]);
});

/** A transcript of the session `id` that ran in `folder`, under `root`. */
function writeSession(root: string, folder: string, id: string): void {
  const directory = join(root, "transcripts", folder.replaceAll(/[^A-Za-z0-9]/g, "-"));
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `${id}.jsonl`), `${JSON.stringify({ cwd: folder })}\n`);
}

testEach("HEY-514: with no session from herdr, a run resumes its own folder's newest, and a publish run resumes none",
  [{ name: "a new-ticket run", kind: "quick" as const, expected: 1 }, { name: "a check run", kind: "verify" as const, expected: 1 }, { name: "a publish run", kind: "publish" as const, expected: 0 }],
  async ({ kind, expected }) => {
    const made = started({ kind });
    made.herdr.loseSessions();
    writeSession(made.root, made.folder, "older-session");
    await made.advance();
    assert.equal(made.creates(), expected);
    assert.deepEqual(made.starts().map((tail) => tail.slice(1, 3)), expected === 1 ? [["--resume", "older-session"]] : []);
  });

testEach("HEY-514: a new start writes no file of the run's folder again",
  [{ name: "a new-ticket run", kind: "quick" as const }, { name: "a publish run", kind: "publish" as const }], async ({ kind }) => {
    const made = started({ kind, status: "working" });
    const files = ["brief.md", "created.json", "published.json"];
    for (const file of files) writeFileSync(join(made.dir, file), `kept ${file}`);
    await made.advance();
    await made.see("idle");
    assert.equal(made.creates(), 1);
    assert.deepEqual(files.map((file) => readFileSync(join(made.dir, file), "utf8")), files.map((file) => `kept ${file}`));
  });

testEach("HEY-514: a start that fails after the close ends the run with the reason, and the board does not start it again",
  KINDS.map((kind) => ({ name: `a ${kind} run`, kind })), async ({ kind }) => {
    const made = started({ kind, seenWorking: false });
    made.hooks.refused = "create";
    await made.advance();
    assert.equal(made.run().phase, "finished");
    assert.match(String(made.run().failure), /^its pane was restored without its environment, and Claude could not be started again: /);
    made.hooks.refused = null;
    await made.advance();
    await made.advance();
    assert.deepEqual([made.run().phase, made.creates()], ["finished", 0]);
  });

testEach("HEY-514: a run stopped while it is started again stays stopped, and no workspace of it is left open", [
  { name: "a new-ticket run stopped at the close", kind: "quick" as const, at: "close", closes: ["w9"], creates: 0 },
  { name: "a new-ticket run stopped at the start", kind: "quick" as const, at: "start", closes: ["w9", "w1"], creates: 1 },
  { name: "a publish run stopped at the start", kind: "publish" as const, at: "start", closes: ["w9", "w1"], creates: 1 },
  { name: "a new-ticket run stopped while its menu is read", kind: "quick" as const, at: "read", closes: [], creates: 0 },
], async ({ kind, at, closes, creates }) => {
  const made = started(at === "read" ? { kind, status: "blocked", screen: MENU } : { kind });
  made.hooks.on[at] = () => finish(made.store);
  await made.advance();
  await made.advance();
  assert.deepEqual([made.run().phase, made.run().workspace, made.creates(), made.closes()], ["finished", "w9", creates, closes]);
});

testEach("HEY-514: a run just started again is not ended for having no outcome within 2 minutes, and is after them",
  KINDS.map((kind) => ({ name: `a ${kind} run`, kind })), async ({ kind }) => {
    const made = started({ kind });
    await made.advance();
    await made.advance(2 * MIN - 1);
    assert.deepEqual([made.run().failure, (made.run() as Partial<WriterRun>).waiting], [undefined, undefined]);
    await made.advance(1);
    if (kind === "grill") assert.notEqual((made.run() as WriterRun).waiting, undefined);
    else assert.equal(made.run().failure, STOPPED);
  });

testEach("HEY-514: a run started again that is seen working has settled, and ends when it next stops",
  [{ name: "a new-ticket run", kind: "quick" as const }, { name: "a publish run", kind: "publish" as const }], async ({ kind }) => {
    const made = started({ kind });
    await made.advance();
    await made.see("working", 15_000);
    await made.see("done", 15_000);
    assert.equal(made.run().failure, STOPPED);
  });

testEach("HEY-514: a quick look reads no environment and starts nothing",
  [{ name: "a new-ticket run", kind: "quick" as const }, { name: "a publish run", kind: "publish" as const }], async ({ kind }) => {
    let asked = 0;
    const made = started({ kind, dependencies: { paneEnv: () => { asked += 1; return BARE; } } });
    const dependencies = made.deps({ publisher: createFakePublisher() });
    await quickWatch(newPoolContext(made.store, dependencies));
    assert.deepEqual([asked, made.creates(), made.closes()], [0, 0, []]);
  });

test("HEY-514: a stopping board starts nothing", async () => {
  const made = started({ kind: "quick" });
  await duringBoardStop(() => made.advance());
  assert.deepEqual([made.creates(), made.closes(), made.run().phase], [0, [], "running"]);
});
