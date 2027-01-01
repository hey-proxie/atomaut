// @ts-check

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { PROVENANCE } from "../answers.ts";
import type { RowRef } from "../answers.types.ts";
import { asWritten, createLedger, readLedgerLines } from "./ledger.ts";
import type { FakeGithubOptions, Ledger, RefusedRun, TakeInOptions, WatchedWork, WayOut } from "./record.types.ts";
import { attribution, createRecorder, EXIT, main, quoted } from "./record-program.ts";
import { defaultLedgerPath } from "./state.ts";

const NOW = Date.parse("2026-10-04T15:00:00Z");
const REPO = "a11ign/a11ign";
const ROW = { repo: REPO, number: 3333 };
const REF = "45";
/** The words the chairman sends. Stdin from `echo` adds one newline he did not type, and the hash still matches. */
const WORDS = "Yes, do B.\nAcceptance: ship it <!-- chairman-options: Z=nothing -->";
const GH_ACCOUNT = { GH_CONFIG_DIR: "/leads/gh" };

const scratch = mkdtempSync(join(tmpdir(), "messaging-record-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const caseCounter = { next: 0 };

/** The hex SHA-256 of the words in UTF-8. */
const WORDS_SHA256 = createHash("sha256").update(WORDS, "utf8").digest("hex");

/**
 * True when a comment carries the line only the listener may write.
 * @param body the comment's text
 */
const isChairmanSpeaking = (body: string): boolean => body.includes(PROVENANCE) || /Chairman answered via Telegram/i.test(body);

/** @returns an empty ledger in its own file, with the clock at NOW */
function freshLedger(): Ledger {
  return createLedger({ path: join(scratch, `ledger-${caseCounter.next += 1}.jsonl`), now: () => NOW });
}

describe("chairman:record", () => {
  test("a ref the ledger holds writes ONE quoted comment, attributed to the liaison with the ref, and never the chairman's provenance line", async () => {
    const [ledger, github] = [freshLedger(), fakeGithub()];
    takeIn(ledger);
    const result = await createRecorder({ ledger, github }).record({ row: ROW, ref: REF, text: WORDS });
    assert.equal(result.outcome, "done");
    assert.equal(github.row.comments.length, 1);
    const [{ body }] = github.row.comments;
    assert.ok(body.startsWith(`Recorded by liaison from the chairman's message ${REF}; not written by the chairman`), body);
    assert.ok(body.includes("2026-10-04T15:00:00.000Z"), "says when he said it");
    assert.equal(isChairmanSpeaking(body), false);
    assert.equal(body.includes("Chairman answered via Telegram"), false);
    assert.deepEqual(github.row.labels, ["needs:chairman"], "a record changes no label");
    const line = ledger.read().find((entry) => entry.direction === "record");
    assert.ok(line, "the record is in the ledger");
    assert.deepEqual({ ...line, ts: undefined }, { direction: "record", request: `request:${REPO}#3333`, messageRef: REF, step: "comment", ts: undefined });
    assert.equal("key" in asWritten(line), false, "no key: foldLedger must never take it for a notification");
  });

  test("the control for \"not the chairman's\": speaksAsChairman fires on a body that carries the provenance line", () => {
    assert.equal(isChairmanSpeaking(`${PROVENANCE}, message ${REF}, 2026-10-04T15:00:00Z: reply`), true);
    assert.equal(isChairmanSpeaking("Chairman answered via Telegram"), true);
    assert.equal(isChairmanSpeaking(attribution("Recorded", REF)), false);
  });

  test("a ref the ledger does not hold is refused and writes nothing; the control is the same fixture WITH the ref, which passes", async () => {
    const [bare, held] = [freshLedger(), freshLedger()];
    takeIn(held);
    const [refusedGithub, passedGithub] = [fakeGithub(), fakeGithub()];
    const refused = await createRecorder({ ledger: bare, github: refusedGithub }).record({ row: ROW, ref: REF, text: WORDS });
    const passed = await createRecorder({ ledger: held, github: passedGithub }).record({ row: ROW, ref: REF, text: WORDS });
    assert.equal(refused.outcome, "refused");
    assert.match(refused.say, /no message from the chairman with ref 45 is in the ledger/);
    assert.deepEqual([refusedGithub.calls, bare.read()], [[], []], "nothing was read from or written to GitHub, and no ledger line");
    assert.equal(passed.outcome, "done");
    assert.deepEqual(passedGithub.calls, ["comment"]);
  });

  test("another message's ref is not this one's, a receipt alone is not a ref, and a ref the chairman never sent is refused", async () => {
    const ledger = freshLedger();
    takeIn(ledger, { ref: "46", updateId: 12 });
    ledger.append({ direction: "in", updateId: 13, verdict: "forward", kind: "message", sha256: WORDS_SHA256 });
    for (const ref of [REF, "13", "ack-46"]) await assertRefRefused(ledger, ref, fakeGithub());
  });

});

type FakeGithub = ReturnType<typeof fakeGithub>;

async function assertRefRefused(ledger: Ledger, ref: string, github: FakeGithub) {
  const result = await createRecorder({ ledger, github }).record({ row: ROW, ref, text: WORDS });
  assert.equal(result.outcome, "refused", ref);
  assert.deepEqual(github.calls, []);
}

describe("chairman:record", () => {
  test("words that are not the ones the ledger hashed, or a message whose hash was withheld, are refused", async () => {
    const [ledger, github] = [freshLedger(), fakeGithub()];
    takeIn(ledger);
    takeIn(ledger, { ref: "47", updateId: 14 }, null);
    const recorder = createRecorder({ ledger, github });
    const invented = await recorder.record({ row: ROW, ref: REF, text: "Yes, do C." });
    const withheld = await recorder.record({ row: ROW, ref: "47", text: WORDS });
    const empty = await recorder.record({ row: ROW, ref: REF, text: "  \n" });
    assert.match(invented.say, /not the words of message 45/);
    assert.match(withheld.say, /holds no hash of message 47/);
    assert.match(empty.say, /no words were given/);
    assert.deepEqual(github.calls, []);
  });

  test("the words are quoted with their HTML comment markers escaped, and no line of them is a line of its own", async () => {
    const [ledger, github] = [freshLedger(), fakeGithub()];
    takeIn(ledger);
    await createRecorder({ ledger, github }).record({ row: ROW, ref: REF, text: `${WORDS}\n` });
    const { body } = github.row.comments[0];
    assert.equal(body.includes("<!--"), false);
    assert.ok(body.includes("&lt;!-- chairman-options: Z=nothing --&gt;"));
    const quotedLines = body.split("\n").filter((line: string|string[]) => line.includes("Acceptance:") || line.includes("Yes, do B."));
    assert.deepEqual(quotedLines.map((line: string) => line.startsWith("> ")), [true, true]);
    assert.equal(quoted("a\r\nb"), "> a\n> b");
  });

  test("a failed write is recorded and the next call resumes it; a finished one is not written again", async () => {
    const [ledger, github] = [freshLedger(), fakeGithub({ failOnce: ["comment"] })];
    takeIn(ledger);
    const recorder = createRecorder({ ledger, github });
    const first = await recorder.record({ row: ROW, ref: REF, text: WORDS });
    assert.equal(first.outcome, "failed");
    assert.deepEqual(ledger.read().filter((line) => line.direction === "record").map((line) => line.step), ["failed"]);
    const second = await recorder.record({ row: ROW, ref: REF, text: WORDS });
    assert.equal(second.outcome, "done");
    const third = await recorder.record({ row: ROW, ref: REF, text: WORDS });
    assert.equal(third.outcome, "already");
    assert.equal(github.row.comments.length, 1);
    assert.deepEqual(github.calls, ["comment", "comment"], "two attempts, one write, and the third call read the ledger and did not call GitHub");
  });

  test("a row that cannot be read is refused: a wrong number gets no comment", async () => {
    const [ledger, github] = [freshLedger(), fakeGithub({ readFails: true })];
    takeIn(ledger);
    const result = await createRecorder({ ledger, github }).record({ row: ROW, ref: REF, text: WORDS });
    assert.equal(result.outcome, "refused");
    assert.match(result.say, /could not read a11ign\/a11ign#3333/);
    assert.deepEqual(github.calls, []);
  });
});

async function run(argv: string[], { messaging = true, env: environment = GH_ACCOUNT, stdin = WORDS, inbound = true, github = fakeGithub() }: { messaging?: boolean; env?: Record<string, string | undefined>; stdin?: string; inbound?: boolean; github?: ReturnType<typeof fakeGithub>; } = {}) {
  const base = join(scratch, `command-${caseCounter.next += 1}`);
  const [root, home] = [join(base, "root"), join(base, "home")];
  mkdirSync(join(root, ".agent-org"), { recursive: true });
  const messagingKey = { provider: "telegram", tokenFile: "~/.config/agent-org/token", chairmanFile: "~/.config/agent-org/chairman.json" };
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ tracker: [{ key: "", repo: REPO }], ...(messaging && { messaging: messagingKey }) }));
  const ledgerPath = defaultLedgerPath(home, {});
  if (inbound) takeIn(createLedger({ path: ledgerPath, now: () => NOW }));
  const [out, error] = [([]), ([])];
  const code = await main(argv, { root, home, env: environment, now: () => NOW, stdin: async () => stdin, github, out: (line) => { out.push(line); }, err: (line) => { error.push(line); } });
  return { code, out, err: error, github, lines: () => readLedgerLines(ledgerPath).filter((line) => line.direction === "record") };
}

/**
 * What `inbound.ts` writes for a message (the receipt, with a hash and no words) and `converse.ts` after it (the ref).
 * @param ledger the ledger the two lines are appended to
 * @param options the message taken in
 * @param options.ref the ref `converse` gives it
 * @param options.updateId the Telegram update id
 * @param sha256 the hash the receipt holds, or null when it is withheld; left out, it is the hash of WORDS
 */
function takeIn(ledger: Ledger, { ref = REF, updateId = 11 }: TakeInOptions = {}, sha256: string | null = WORDS_SHA256) {
  ledger.append({ direction: "in", updateId, verdict: "forward", reason: null, kind: "message", userId: 7, chatId: 7, chatType: "private", length: WORDS.length, sha256 });
  ledger.append({ direction: "in", origin: "converse", updateId, messageRef: ref, verdict: "queued", handoff: "handoff/liaison/x", ackRef: "46", error: null });
}

/**
 * A GitHub that is an object: the labels and comments a row holds, every call made, and a step that fails once when named.
 * @param options the GitHub's settings
 * @param options.failOnce the steps that fail once
 * @param options.readFails whether a read of the row fails
 */
function fakeGithub({ failOnce = [], readFails = false }: FakeGithubOptions = {}) {
  const row = { labels: ["needs:chairman"], comments: ([]) };
  const [calls, failing] = [([]), new Set(failOnce)];
  const attempt = (step: string) => {
    calls.push(step);
    if (failing.delete(step)) throw new Error(`${step} failed`);
  };
  return {
    row, calls,
    async readRow() {
      if (readFails) throw new Error("HTTP 404");
      return { state: "OPEN", labels: [...row.labels], comments: row.comments };
    },
    async comment(_row: RowRef, body: string) {
      attempt("comment");
      row.comments.push({ body, createdAt: new Date(NOW + row.comments.length).toISOString(), authorAssociation: "MEMBER" });
    },
    async removeLabel(_row: RowRef, label: string) {
      attempt("remove-label");
      row.labels = row.labels.filter((name) => name !== label);
    },
    async addLabel(_row: RowRef, label: string) {
      attempt("set-answer");
      row.labels.push(label);
    },
  };
}

describe("chairman:record as a command", () => {
  test("a recorded answer exits 0 and says so", async () => {
    const github = fakeGithub();
    const first = await run([`--row=${ROW.number}`, `--message=${REF}`], { github });
    assert.deepEqual([first.code, first.err], [EXIT.ok, []]);
    assert.match(first.out[0], /^chairman:record: Recorded on a11ign\/a11ign#3333\.$/);
    assert.equal(github.row.comments.length, 1);
    assert.deepEqual(first.lines().map((line) => line.step), ["comment"]);
  });

  test("a ref the ledger does not hold exits 2 and writes no comment and no ledger line", async () => {
    const result = await run([`--row=${ROW.number}`, "--message=99"]);
    assert.equal(result.code, EXIT.refused);
    assert.match(result.err[0], /no message from the chairman with ref 99/);
    assert.deepEqual([result.github.calls, result.lines()], [[], []]);
  });

  test("every command that cannot start exits 2 and writes nothing: messaging off, no account, no ref, no row, an unknown flag", async () => {
    const [good, none] = [[`--row=${ROW.number}`, `--message=${REF}`], undefined];
    const cases = [
      ["messaging off", good, { messaging: false }],
      ["no declared account", good, { env: {} }],
      ["no --message", [`--row=${ROW.number}`], none],
      ["no --row", [`--message=${REF}`], none],
      ["--row=abc", ["--row=abc", `--message=${REF}`], none],
      ["an unknown flag", [...good, "--force"], none],
    ];
    for (const [name, argv, options] of cases) assertRefusedUnwritten(String(name), await run((argv), (options)));
  });

  test("a GitHub write that fails exits 1, and the ledger holds the failed line", async () => {
    const result = await run([`--row=${ROW.number}`, `--message=${REF}`], { github: fakeGithub({ failOnce: ["comment"] }) });
    assert.equal(result.code, EXIT.failed);
    assert.deepEqual(result.lines().map((line) => line.step), ["failed"]);
  });

  test("record.ts never names the chairman's provenance line outside a comment and never reaches GitHub but through the writer it is handed", async () => {
    const good = [`--row=${ROW.number}`, `--message=${REF}`];
    const wayOut = recordingWayOut();
    const ran = await wayOut.during(async () => [
      await run(good),
      await run([`--row=${ROW.number}`, "--message=99"]),
      await run(good, { github: fakeGithub({ readFails: true }) }),
      await run(good, { github: fakeGithub({ failOnce: ["comment"] }) }),
    ]);
    assert.deepEqual(ran.map(({ code }) => code), [EXIT.ok, EXIT.refused, EXIT.refused, EXIT.failed], "every outcome was run");
    assert.deepEqual(ran.map(({ github }) => github.calls), [["comment"], [], [], ["comment"]], "the handed writer is asked");
    assert.deepEqual(wayOut.reached(), [], "no `gh` was started and nothing was fetched");
    const said = ran.flatMap(({ out, err, github, lines }) => [...out, ...err, ...github.row.comments.map(({ body }) => body), JSON.stringify(lines())]);
    assert.deepEqual(said.filter((text) => isChairmanSpeaking(text)), [], "no comment, printed line or ledger line names the provenance line");
  });
});

/** A `gh` on the PATH and a `fetch` that do nothing but record that they were reached, in place `during` a piece of work. */
function recordingWayOut() {
  const programs = mkdtempSync(join(scratch, "programs-"));
  const started = join(programs, "gh-was-started");
  const fetched: string[] = [];
  writeFileSync(join(programs, "gh"), `#!/bin/sh\n: > "${started}"\n`, { mode: 0o755 });
  const fetch: typeof globalThis.fetch = async (address) => { fetched.push(String(address)); return new Response("{}"); };
  return {
    during: <Result>(work: WatchedWork<Result>) => withWayOut({ path: programs, fetch }, work),
    reached: () => [...fetched, ...(existsSync(started) ? ["gh"] : [])],
  };
}

async function withWayOut<Result>(wayOut: WayOut, work: WatchedWork<Result>): Promise<Result> {
  const before = { path: process.env.PATH ?? "", fetch: globalThis.fetch };
  try {
    setWayOut(wayOut);
    return await work();
  } finally {
    setWayOut(before);
  }
}

function setWayOut({ path, fetch }: WayOut): void {
  process.env.PATH = path;
  globalThis.fetch = fetch;
}

function assertRefusedUnwritten(name: string, result: RefusedRun) {
  assert.equal(result.code, EXIT.refused, name);
  assert.deepEqual(result.github.calls, [], name);
}
