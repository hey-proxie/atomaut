// @ts-check

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { VERBS } from "../answers/correct-program.ts";
import { createLedger, describeError, readLedgerLines } from "../ledger/ledger.ts";
import { EXIT } from "../ledger/record-program.ts";
import { defaultLedgerPath } from "../ledger/state.ts";
import type { CommandRunOptions, GateLoad, Invocation, TestBody, WaitCondition } from "./ask-ceo.types.ts";
import { isWhatClearsItNamed, main, orderText, RECIPIENT } from "./ask-ceo-program.ts";

const NOW = Date.parse("2026-10-04T15:00:00Z");
const REPO = "a11ign/a11ign";
const ROW = 3490;
const REF = "45";
const CHAIRMAN_WORDS = "Ask ceo whether the freeze applies.";
const GH_ACCOUNT = { GH_CONFIG_DIR: "/leads/gh", HERDR_WORKSPACE_ID: "w9" };
const CLEARS = `Waiting-for: unlabelled answer:ceo #${ROW}`;
const QUESTION = `Does the freeze in #3333 apply to the messaging rows?\nThe answer is yes or no.\n${CLEARS}`;
const WITHOUT_CLEARS = QUESTION.replace(`\n${CLEARS}`, "");

const seen: Invocation[] = [];
/**
 * The predicate is the gate's own parser, `wait-condition.ts`, which reads the host's declaration (`ATOMAUT_HOST`) at import, so without one the cases that need it are skipped.
 */
const gate: GateLoad = await loadGate();
/** The gate's parser, or the reason it could not be loaded. */
async function loadGate(): Promise<GateLoad> {
  try {
    const waitModule = await import("../../holds/wait-condition.ts");
    return { parseWaits: waitModule.parseWaits };
  } catch (error) {
    return { reason: describeError(error) };
  }
}
const skip = "reason" in gate ? gate.reason : false;
/**
 * rstest's shim refuses a `describe()` option (a dropped `{ skip }` would RUN what node:test skips), so the skip is on each test it covers.
 * @param name the test's title
 * @param body the test's body
 */
const hosted = (name: string, body: TestBody) => test(name, { skip }, body);

const scratch = mkdtempSync(join(tmpdir(), "messaging-ask-ceo-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const commandCounter = { count: 0 };

/**
 * @param text the text to hash
 */
const sha256Of = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/**
 * The command with everything injected. `ran` is what `prompt:session` is made to return; every invocation is kept in `seen`.
 * @param argv the command's arguments
 * @param options the injected parts, all optional
 * @param options.messaging whether messaging is on in the project
 * @param options.env the environment of the caller
 * @param options.stdin the question on standard input
 * @param options.inbound whether the ledger holds the chairman's message and its converse line
 * @param options.ran what `prompt:session` returns
 * @param options.crash why `prompt:session` could not be run, in place of what it returns
 */
async function run(argv: string[], { messaging = true, env: environment = GH_ACCOUNT, stdin = QUESTION, inbound = true, ran = { status: 0, stderr: "", stdout: "PROMPTED ceo, on a cleared context\n" }, crash }: CommandRunOptions = {}) {
  const base = join(scratch, `command-${commandCounter.count += 1}`);
  const [root, home] = [join(base, "root"), join(base, "home")];
  mkdirSync(join(root, ".agent-org"), { recursive: true });
  const messagingKey = { provider: "telegram", tokenFile: "~/.config/agent-org/token", chairmanFile: "~/.config/agent-org/chairman.json" };
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ tracker: [{ key: "", repo: REPO }], ...(messaging && { messaging: messagingKey }) }));
  const ledgerPath = defaultLedgerPath(home, {});
  const ledger = createLedger({ path: ledgerPath, now: () => NOW });
  if (inbound) {
    ledger.append({ direction: "in", updateId: 11, verdict: "forward", reason: null, kind: "message", userId: 7, chatId: 7, chatType: "private", length: CHAIRMAN_WORDS.length, sha256: sha256Of(CHAIRMAN_WORDS) });
    ledger.append({ direction: "in", origin: "converse", updateId: 11, messageRef: REF, verdict: "queued", handoff: "handoff/liaison/x", ackRef: "46", error: null });
  }
  const [out, error] = [([]), ([])];
  seen.length = 0;
  const code = await main(argv, {
    root, home, env: environment, now: () => NOW, stdin: async () => stdin, out: (line) => { out.push(line); }, err: (line) => { error.push(line); },
    parseWaits: "parseWaits" in gate ? gate.parseWaits : () => [],
    run: (invocation) => { seen.push(invocation); return crash === undefined ? { status: 0, stdout: "", stderr: "", ...ran } : { status: null, stdout: "", stderr: "", error: crash }; },
  });
  return { code, out, err: error, ledgerLines: () => readLedgerLines(ledgerPath) };
}

const VERB_COUNT = 3;
const GOOD = [`--row=${ROW}`, `--message=${REF}`];

describe("chairman:ask-ceo", () => {
  hosted("1. a ref the ledger holds and a question that names what clears it sends ONE order to ceo, as a decision, from the liaison (the positive control)", async () => {
    const result = await run(GOOD);
    assert.deepEqual([result.code, result.err], [EXIT.ok, []]);
    assert.equal(seen.length, 1, "one order, and the runner DID run: the refusals below are read against this");
    assert.deepEqual(seen[0].args, ["run", "prompt:session", "--", "ceo", "--needs-decision"]);
    assert.equal(seen[0].env.HERDR_WORKSPACE_ID, "w9", "the caller's environment travels, which is how prompt:session derives the sender from the caller's own workspace");
    assert.match(seen[0].input, /^Asked of you by the liaison, for a ruling; not from a session and not written by the chairman\./);
    assert.match(seen[0].input, new RegExp(`Row: ${REPO}#${ROW}`));
    assert.ok(seen[0].input.includes(QUESTION), "the question is carried whole, its Waiting-for line in it");
    assert.match(result.out[0], /^chairman:ask-ceo: delivered to ceo/);
  });

  hosted("2. a ref the ledger does not hold is refused, and nothing is sent", async () => {
    const result = await run([`--row=${ROW}`, "--message=99"]);
    assert.equal(result.code, EXIT.refused);
    assert.match(result.err[0], /no message from the chairman with ref 99/);
    assert.deepEqual(seen, []);
    const empty = await run(GOOD, { inbound: false });
    assert.equal(empty.code, EXIT.refused, "an empty ledger holds no ref at all");
    assert.deepEqual(seen, []);
  });

  hosted("3. THE PREDICATE, AS A PAIR: the question without its Waiting-for line is refused, the same question with it is sent", async () => {
    const without = await run(GOOD, { stdin: WITHOUT_CLEARS });
    assert.equal(without.code, EXIT.refused);
    assert.match(without.err[0], /names nothing that clears it, so nothing was sent/);
    assert.deepEqual(seen, [], "nothing reached prompt:session");
    const withIt = await run(GOOD, { stdin: `${WITHOUT_CLEARS}\n${CLEARS}` });
    assert.equal(withIt.code, EXIT.ok);
    assert.equal(seen.length, 1);
  });

  hosted("3b. what is NOT a clearing clause: prose naming a row, a wait outside the grammar, `manual`, and a Waiting-for line inside a code fence", async () => {
    const refused = [
      `${WITHOUT_CLEARS}\nPlease rule on #${ROW}: does it apply?`,
      `${WITHOUT_CLEARS}\nWaiting-for: soon`,
      `${WITHOUT_CLEARS}\nWaiting-for: manual`,
      `${WITHOUT_CLEARS}\nWaiting-for: closed the freeze row`,
      `${WITHOUT_CLEARS}\n\`\`\`\n${CLEARS}\n\`\`\``,
    ];
    for (const stdin of refused) {
      const result = await run(GOOD, { stdin });
      assert.equal(result.code, EXIT.refused, stdin);
    }
    assert.deepEqual(seen, []);
    for (const wait of ["closed #3333", "merged #3333", "labelled needs:ruling #3333", `unlabelled answer:ceo #${ROW}`]) {
      const sent = await run(GOOD, { stdin: `${WITHOUT_CLEARS}\nWaiting-for: ${wait}` });
      assert.deepEqual([sent.code, seen.length], [EXIT.ok, 1], `${wait}: sent`);
    }
  });

  hosted("3c. an empty question is refused; so is one that is only whitespace", async () => {
    for (const stdin of ["", "  \n"]) {
      const result = await run(GOOD, { stdin });
      assert.equal(result.code, EXIT.refused);
    }
    assert.deepEqual(seen, []);
  });

});

describe("chairman:ask-ceo, its target and what `prompt:session` answers", () => {
  hosted("4. the target is ceo only: no argument names another session, and a flag or a positional is refused before anything is sent", async () => {
    assert.equal(RECIPIENT, "ceo");
    for (const extra of [["--to=worker-1"], ["--session=worker-1"], ["--label=reviewer-3"], ["--target", "product-manager"], ["worker-1"], ["--needs-decision"]]) {
      const result = await run([...GOOD, ...extra]);
      assert.equal(result.code, EXIT.refused, extra.join(" "));
    }
    assert.deepEqual(seen, [], "none of them reached the runner");
    await run(GOOD);
    assert.equal((seen)[0].args.filter((argument: string) => !argument.startsWith("-") && !["run", "prompt:session"].includes(argument)).join(','), "ceo", "the one session named in the invocation is ceo");
  });

  hosted("4b. the source names ceo once, as the constant, and takes no target from argv", () => {
    const code = readFileSync(new URL("ask-ceo-program.ts", import.meta.url), "utf8").split("\n").filter((line) => !/^\s*(\/\/|\/?\*)/.test(line)).join("\n");
    assert.match(code, /export const RECIPIENT = "ceo";/);
    assert.equal((code.match(/"ceo"/g) ?? []).length, 1, "the literal appears once");
    assert.match(code, /const commandArguments = \["run", "prompt:session", "--", RECIPIENT, DECISION_FLAG\];/, "the invocation names the constant");
    assert.doesNotMatch(code, /process\.argv/, "the module reads no argv of its own");
    assert.match(readFileSync(new URL("ask-ceo.ts", import.meta.url), "utf8"), /await main\(process\.argv\.slice\(2\)\)/, "argv reaches only main, whose parseArgs is strict");
    assert.equal(/values\.(to|session|label|target)/.test(code), false, "no option is read as a target");
  });

  hosted("5. a delivery exits 0; a refusal, a busy ceo's too, exits 2 with its words and is run ONCE; a crash exits 1", async () => {
    const busy = await run(GOOD, { ran: { status: 1, stderr: "NOT PROMPTED, AND NOT QUEUED: \"ceo\" is working. THIS ORDER WAS NOT SENT. run it again when \"ceo\" is between tasks.\n" } });
    assert.deepEqual([busy.code, busy.out, seen.length], [EXIT.refused, [], 1], "the liaison is never told a question is held when nothing holds it");
    assert.match(busy.err[0], /nothing was sent: .*run it again when "ceo" is between tasks/);

    const delivered = await run(GOOD, { ran: { status: 0, stdout: "PROMPTED ceo, cleared first\n", stderr: "" } });
    assert.deepEqual([delivered.code, seen.length], [EXIT.ok, 1]);
    assert.match(delivered.out[0], /delivered to ceo: PROMPTED ceo/);

    const refused = await run(GOOD, { ran: { status: 1, stderr: "NOT PROMPTED, AND NOT QUEUED: no session named \"ceo\".\n" } });
    assert.deepEqual([refused.code, seen.length], [EXIT.refused, 1], "refused by the queue: still one call, never a second");
    assert.ok(refused.err[0].includes("NOT PROMPTED, AND NOT QUEUED: no session named \"ceo\"."), "the queue's words, verbatim");

    const crashed = await run(GOOD, { crash: new Error("spawn pnpm ENOENT") });
    assert.deepEqual([crashed.code, seen.length], [EXIT.failed, 1]);
    assert.match(crashed.err[0], /could not run prompt:session \(spawn pnpm ENOENT\).*do not assume it was/);
  });

  hosted("a command that cannot start sends nothing: messaging off, no account, no --message, no --row", async () => {
    const cases = [["messaging off", GOOD, { messaging: false }], ["no declared account", GOOD, { env: {} }], ["no --message", [`--row=${ROW}`], undefined], ["no --row", [`--message=${REF}`], undefined]];
    for (const [name, argv, options] of cases) {
      const result = await run(argv, options);
      assert.equal(result.code, EXIT.refused, String(name));
    }
    assert.deepEqual(seen, []);
  });

  hosted("a question writes no ledger line of its own and no row comment (it reaches `prompt:session` and nothing else)", async () => {
    const result = await run(GOOD);
    assert.equal(result.ledgerLines().filter((line) => line.direction !== "in").length, 0);
  });

  hosted("6. package.json carries chairman:ask-ceo, and the verb set of chairman:correct is unchanged", () => {
    const scripts = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")).scripts;
    assert.equal(scripts["chairman:ask-ceo"], "node src/messaging/asks/ask-ceo.ts");
    assert.deepEqual(VERBS, ["withdraw", "reroute", "re-ask"]);
    assert.equal(VERBS.length, VERB_COUNT, "VERBS is still three: ask-ceo is a command of its own and not a fourth correction");
  });
});

/**
 * The waits a question names, read the way the gate reads a `Waiting-for:` line, for the predicate tests.
 * @param text the question's text
 */
const waits = (text: string): WaitCondition[] => text.matchAll(/^Waiting-for: (\w+)/gm).map((match) => ({ state: match[1] })).toArray();

describe("the predicate and the order text, without a host", () => {
  test("namesWhatClearsIt reads only readable waits, and the order names the liaison as its author", () => {
    assert.equal(isWhatClearsItNamed(QUESTION, waits), true);
    assert.equal(isWhatClearsItNamed(WITHOUT_CLEARS, waits), false);
    assert.equal(isWhatClearsItNamed("Waiting-for: manual", waits), false);
    assert.match(orderText({ ref: REF, row: { repo: REPO, number: ROW }, text: ` ${QUESTION}\n\n` }), /^Asked of you by the liaison.*message 45\.\nRow: a11ign\/a11ign#3490\n\nDoes the freeze/);
  });

  test("the cases above ran: they were skipped for no reason but a host's absence, and with the host they were not skipped at all (the control for the skip)", () => {
    if (skip === false) return;
    assert.match(skip, /project\.json|ATOMAUT_HOST|\.agent-org|declaration/i, `skipped for a reason that is not the host's absence: ${skip}`);
  });
});

test("HEY-68: the question about a message from a provider's identity does not call it a Telegram message", () => {
  const order = orderText({ ref: "9", row: { repo: "a11ign/a11ign", number: 1 }, text: "which?", from: "room" });
  assert.match(order, /It follows message 9 from room \(speaker not verified\)\./);
  assert.doesNotMatch(order, /Telegram/);
  assert.match(orderText({ ref: "9", row: { repo: "a11ign/a11ign", number: 1 }, text: "which?" }), /It follows the chairman's Telegram message 9\./);
});
