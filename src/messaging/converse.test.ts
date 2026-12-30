// @ts-check

import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, test as skippableTest, test } from "node:test";
import { fileURLToPath } from "node:url";

import { CHAIRMAN_SENDER, createConverse, FALLBACK_RECIPIENT, inHostSession, RECIPIENT } from "./converse.ts";
import type { HerdrOrder, TestBody } from "./converse.types.ts";
import { harness } from "./converse/converse-fixture.test.support.ts";
import { CHAIRMAN, chairmanUpdate, ROSTER } from "./converse/converse-fixture/chairman-and-seats.test.support.ts";
import { entries, START } from "./converse/converse-fixture/queue-file.test.support.ts";
import { fakeQueue } from "./converse/converse-fixture/queue-ports.test.support.ts";
import { real, realModules, skipReason } from "./converse/converse-fixture/real-queue-modules.test.support.ts";
import { scratch } from "./converse/converse-fixture/scratch.test.support.ts";
import { createLedger } from "./ledger/ledger.ts";

describe("the queue file, when the listener names none", () => {
  test("the port's own path is used: an order lands there, and the acknowledgement is read back from it", async () => {
    const run = harness({ queue: fakeQueue });
    const path = join(dirname(run.queuePath), "the-port-names-this");
    const ledger = createLedger({ path: join(dirname(path), "l.jsonl"), now: () => START });
    const lone = createConverse({ chairman: CHAIRMAN, ledger, send: (m) => run.provider.send(m),
      agents: () => ROSTER, now: () => START, queue: { ...fakeQueue, defaultQueuePath: () => path } });
    const outcome = await lone.forward(run.accept(chairmanUpdate(1)));
    assert.equal(outcome.outcome, "queued");
    const sessions = entries(path).map((entry) => entry.session);
    assert.deepEqual(sessions, ["liaison"]);
  });

  test("with no path given and a port that names none, it throws rather than queueing nowhere", async () => {
    const run = harness({ queue: fakeQueue });
    const ledger = createLedger({ path: join(dirname(run.queuePath), "l2.jsonl"), now: () => START });
    const lone = createConverse({ chairman: CHAIRMAN, ledger, send: (m) => run.provider.send(m),
      agents: () => ROSTER, now: () => START, queue: fakeQueue });
    const outcome = lone.forward(run.accept(chairmanUpdate(2)));
    await assert.rejects(outcome, /no queue path was given/);
  });
});

const MESSAGING = fileURLToPath(new URL(".", import.meta.url));
/** What reaches an order to a session: the queue's writers and the two modules that own them. `herdr ... agent prompt` is the direct path. */
const QUEUE_CALLERS = /\b(queueOrLose|queueHandoff|promptOrQueue|clearThenPrompt)\b|prompt-session(?:-program)?\.ts|\/wake\.ts|["']agent["']\s*,\s*["']prompt["']/;

/**
 * @param directory the directory to search
 * @returns the files under `directory` that call the queue, comments aside
 */
function queueCallersIn(directory: string): string[] {
  const readSource = (file: string) => withoutComments(readFileSync(join(directory, file), "utf8"));
  return sourceFiles(directory).filter((file) => QUEUE_CALLERS.test(readSource(file)));
}

/**
 * @param source the file's text
 * @returns the code with comment lines removed: the call is judged by what it does and not by what the header says
 */
function withoutComments(source: string): string {
  return source.split("\n").filter((line) => !/^\s*(\/\/|\/?\*)/.test(line)).join("\n");
}

/**
 * @param directory the directory to walk
 * @param base the directory the paths are relative to: `directory` itself unless a caller walks a subdirectory
 * @returns every non-test `.ts` under `directory`, as paths relative to `base`
 */
function sourceFiles(directory: string, base: string = directory): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path, base);
    return entry.name.endsWith(".ts") && !entry.name.includes(".test.") && !entry.name.endsWith(".types.ts") ? [relative(base, path)] : [];
  });
}

describe("done-when 1: no queue entry is ever addressed to anyone but the liaison by this module (one caller, one label)", () => {
  const callers = queueCallersIn(MESSAGING);

  test("the scan finds the caller it is meant to find (its positive control), and the matcher notices each way to queue", () => {
    assert.ok(sourceFiles(MESSAGING).length > 10, "the walk reached the messaging sources");
    assert.ok(callers.includes("converse.ts"), "converse.ts is the caller the scan exists to bound");
    for (const sample of ["queueHandoff(path, { session: 'worker-1' })", "queueOrLose({})", "promptOrQueue(x)", "import './prompt-session.ts'", "run(['agent', 'prompt', 'worker-1'])"]) {
      assert.ok(QUEUE_CALLERS.test(sample), `the matcher notices ${sample}`);
    }
  });

  test("converse.ts is the ONLY file under src/messaging/ that queues or prompts", () => {
    assert.deepEqual(callers, ["converse.ts"]);
  });

  test("THE CONTROL THE SCAN CAN FAIL: a directory holding converse.ts and a fixture with a second caller is refused (two callers, not one)", () => {
    const fixture = join(scratch, "scan-fixture");
    mkdirSync(fixture, { recursive: true });
    copyFileSync(join(MESSAGING, "converse.ts"), join(fixture, "converse.ts"));
    assert.deepEqual(queueCallersIn(fixture), ["converse.ts"], "without the second caller the copy passes, so the next failure is the fixture's");
    writeFileSync(join(fixture, "second-caller.ts"), 'import { queueOrLose } from "../sessions/prompt-session-program.ts";\nqueueOrLose({ label: "ceo", text: "x" });\n');
    assert.deepEqual(queueCallersIn(fixture), ["converse.ts", "second-caller.ts"]);
    assert.notDeepEqual(queueCallersIn(fixture), ["converse.ts"], "the assertion above would fail on this directory");
  });

  test("no part of converse.ts names a recipient or passes a label: both are converse.ts's own", () => {
    const parts = sourceFiles(join(MESSAGING, "converse"), MESSAGING).filter((file) => !file.includes(".test."));
    assert.ok(parts.length > 0, "the walk reached the parts");
    const codeOf = (file: string) => withoutComments(readFileSync(join(MESSAGING, file), "utf8"));
    for (const file of parts) assert.doesNotMatch(codeOf(file), /\blabel:|"ceo"|"liaison"/, file);
  });

  test("its one call names the recipient by a constant: the liaison first, ceo only as the fallback, each written once and no other label anywhere in its code", () => {
    const code = withoutComments(readFileSync(join(MESSAGING, "converse.ts"), "utf8"));
    assert.equal(RECIPIENT, "liaison");
    assert.equal(FALLBACK_RECIPIENT, "ceo");
    assert.match(code, /export const RECIPIENT = "liaison";/);
    assert.match(code, /export const FALLBACK_RECIPIENT = "ceo";/);
    assert.equal((code.match(/\.promptOrQueue\(/g) ?? []).length, 1, "one call to the queue: `promptOrQueue`, which delivers to an idle seat and queues for a busy one");
    assert.deepEqual(code.match(/\blabel: [^,;]+,/g), ["label: recipient,"], "the call's label is a parameter; no other `label:` is passed anywhere");
    assert.equal(code.matchAll(/(?<!function )\bdispatch\(queuePort, delivery, /g).toArray().length, 1, "dispatch is reached only through attempt");
    const attempts = code.matchAll(/(?<!function )\battempt\(queuePort, \{ recipient: (\w+), /g).map((match) => match[1]).toArray();
    assert.deepEqual(attempts, ["RECIPIENT", "FALLBACK_RECIPIENT"], "attempt is reached twice, the liaison first and the fallback second, by the constants");
    assert.equal(code.matchAll(/(?<!function )\bsubmit\(await port\(\), /g).toArray().length, 2, "submit is reached twice: once for a message, once for a button, and neither names a recipient");
    assert.equal((code.match(/"ceo"/g) ?? []).length, 1, "ceo is named once, as the fallback constant, and nowhere else");
    assert.equal((code.match(/"liaison"/g) ?? []).length, 1, "and the liaison once, as its own");
  });
});

const skippableCase = (name: string, body: TestBody) => skippableTest(name, { skip: skipReason }, body);

describe("done-when 4: resolveSender never yields the chairman sender", () => {
  const WORKSPACES = [["w1", "ceo"], ["w2", "product-manager"], ["w3", "orchestrator"], ["w4", "worker-2909"], ["w5", "reviewer-3"], ["w6", "chairman"], ["w7", "chairman via telegram"]]
    .map(([workspace_id, label]) => ({ workspace_id, label, agent_status: "idle" }));
  const LOOKALIKE = "w7";
  const run = () => JSON.stringify({ result: { workspaces: WORKSPACES } });
  const resolve = (id: string | undefined) => realModules().session.resolveSender(run, id);

  skippableCase("every id in the fixture resolves to ITS OWN label (the positive control: a resolver that returns null for all would pass the next assertion), and none is the chairman's", () => {
    const others = WORKSPACES.filter((w) => w.workspace_id !== LOOKALIKE);
    for (const { workspace_id, label } of others) {
      assert.equal(resolve(workspace_id), label);
      assert.notEqual(resolve(workspace_id), CHAIRMAN_SENDER);
    }
  });

  skippableCase("a workspace LABELLED with the chairman's sender resolves to nobody, not to the chairman (a11ign/a11ign#3060)", () => {
    assert.equal(resolve(LOOKALIKE), null);
  });

  skippableCase("an id herdr does not list, or no id at all, resolves to nobody rather than to the chairman", () => {
    for (const id of ["w99", "", undefined, "chairman via Telegram", "converse"]) assert.equal(resolve(id), null);
  });
});

test("which queue this run exercised: a skipped `real` suite names its reason, and a host run proves it loaded", () => {
  if ("reason" in real) {
    assert.match(real.reason, /cannot load here/, "the skip carries the refusal");
    return;
  }
  assert.equal(typeof real.port.session.promptOrQueue, "function", "the real promptOrQueue was the one driven");
});

test("an order to the liaison is checked against its own transcripts when they are known, and every other order keeps the machine-wide search", () => {
  const sent: HerdrOrder[] = [];
  const deliver = inHostSession((order: HerdrOrder) => { sent.push(order); return 0; },
    { seatSession: () => "work", liaisonRoot: "/home/.claude/projects/-state-liaison" });
  deliver({ label: RECIPIENT });
  deliver({ label: FALLBACK_RECIPIENT });
  assert.deepEqual(sent, [{ label: RECIPIENT, session: "work", contextRoot: "/home/.claude/projects/-state-liaison" }, { label: FALLBACK_RECIPIENT, session: "work" }]);
  const rowHost: Pick<HerdrOrder, "label" | "contextRoot">[] = [];
  inHostSession((order: Pick<HerdrOrder, "label" | "contextRoot">) => { rowHost.push(order); return 0; }, { seatSession: () => "org", liaisonRoot: undefined })({ label: RECIPIENT });
  assert.equal(rowHost[0].contextRoot, undefined, "a host with a project keeps the search it had");
});
