// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- herdr is a script on a temporary PATH and the voice provider a fake; the reply command is handed a declared account and its readers are never asked for a row
/**
 * HEY-104, STEP 1: A SPOKEN MESSAGE REACHES A TICKET HOST'S LIAISON, AND ITS REPLY GOES OUT THROUGH THE VOICE PROVIDER.
 *
 * A ticket-only host (`hasTicketOnlyShape`) has no project, so three things that read the project's declaration failed there:
 *
 *  1. `prompt-session.ts`, `handoff-queue.ts` and `seat-drain.ts` (the listener's real queue) threw when they were imported.
 *  2. The liaison would have been cleared before every order: whether a seat keeps its context is read from a roster, and the host has none.
 *  3. `chairman:reply` read `messaging` from `<cwd>/.agent-org/project.json`, so it refused on a host whose messaging is `tickets.messaging`.
 *
 * Each test runs as a child process of its own where it must, because the checkout is resolved when `project-config.ts` is imported, and this process's is the fixture project's.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readLedgerLines } from "./ledger/ledger.ts";
import { SPOKEN_PERSONA } from "./answers/spoken.ts";
import { defaultLedgerPath } from "./ledger/state.ts";
import { SESSION, ticketHost, VOICE, replyOn } from "./ticket-host-delivery.test.support.ts";
import type { ForwardedRun, ForwardedSpokenMessage, RecordingHerdr, TicketHost } from "./ticket-host-delivery.types.ts";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const CONVERSE = join(SRC, "messaging", "converse.ts");
const REPLY_CLI = join(SRC, "messaging", "replies/reply-cli.ts");
const LIAISON_REPLY = "The board is quiet. Nothing is waiting on you.";

const idleRuns: { run?: { host: TicketHost; sent: ReturnType<typeof forwardSpokenMessage> } } = {};

/** The one spoken message forwarded to an idle liaison on a voice host: two tests read it. */
function idleForward() {
  if (idleRuns.run !== undefined) return idleRuns.run;
  const host = ticketHost(VOICE);
  idleRuns.run = { host, sent: forwardSpokenMessage(host, "idle") };
  return idleRuns.run;
}
const CALL_END = "\n--end of call--\n";

/** What the forward script printed, run as a child on `host` over a herdr that lists the liaison as `status`, and the calls herdr got. */
function forwardSpokenMessage(host: TicketHost, status: string): ForwardedSpokenMessage {
  const herdr = recordingHerdr(host.directory, status);
  const script = join(host.directory, "forward.mjs");
  writeFileSync(script, forwardScript(defaultLedgerPath(host.home), join(host.directory, "queue")));
  const ran = spawnSync(process.execPath, [script], { env: childEnvironment(host, herdr.path), encoding: "utf8", timeout: 60_000 });
  assert.equal(ran.status, 0, ran.stderr);
  return { ...(JSON.parse(ran.stdout.trim().split("\n").at(-1) as string) as ForwardedRun), calls: herdr.calls() };
}

/** The environment of a child process on `host`: no ticket run's variables, its `HOME`, a declared GitHub account, and `path` (when given) first on `PATH`. */
function childEnvironment(host: TicketHost, path?: string): Record<string, string> {
  return { PATH: `${path === undefined ? "" : `${path}:`}${process.env.PATH ?? ""}`, HOME: host.home, ATOMAUT_HOST: host.hostPath, GH_CONFIG_DIR: join(host.home, "gh") };
}

/** A `herdr` in a PATH directory made under `directory` that records the argv of each call, and lists the liaison as `status`. An order's text has newlines, so a call ends at {@link CALL_END} and not at a line. */
function recordingHerdr(directory: string, status: string): RecordingHerdr {
  const bin = join(directory, "bin");
  mkdirSync(bin);
  const log = join(directory, "herdr-calls");
  const listing = JSON.stringify({ result: { workspaces: [{ workspace_id: "w1", label: "liaison", agent_status: status }], panes: [] } });
  // eslint-disable-next-line unicorn/prefer-string-raw -- the script needs real line breaks and a backslash-t for printf, which String.raw would not produce
  writeFileSync(join(bin, "herdr"), `#!/bin/sh\nprintf '%s\\t' "$@" >> "${log}"\nprintf '${CALL_END.replaceAll("\n", "\\n")}' >> "${log}"\ncase "$*" in *"workspace list"*) echo '${listing}';; esac\n`);
  chmodSync(join(bin, "herdr"), 0o755);
  const calls = (): string[][] => (existsSync(log) ? readFileSync(log, "utf8").split(CALL_END).filter(Boolean).map((call) => call.replace(/\t$/, "").split("\t")) : []);
  return { path: bin, calls };
}

/** The script a child runs: one spoken message from the voice provider's identity, forwarded to the liaison through the REAL queue, over the host's own herdr session. `ledgerPath` and `queuePath` are where it keeps its ledger and the queue file. */
function forwardScript(ledgerPath: string, queuePath: string): string {
  return `
import { createConverse } from ${JSON.stringify(CONVERSE)};
import { createInbound } from ${JSON.stringify(join(SRC, "messaging", "inbound.ts"))};
import { createLedger } from ${JSON.stringify(join(SRC, "messaging", "ledger/ledger.ts"))};
const chairman = { userId: 7, chatId: 42 };
const ledger = createLedger({ path: ${JSON.stringify(ledgerPath)}, now: Date.now });
const inbound = createInbound({ ledger, chairman, identity: { from: "voice" } });
const told = [];
const converse = createConverse({ chairman, queuePath: ${JSON.stringify(queuePath)}, ledger, send: async (message) => { told.push(message.text); return { messageRef: "ack-1" }; }, live: ["liaison"], spoken: true });
const handled = inbound.accept({ id: 41, kind: "message", from: "voice", text: "what is the board doing" });
const result = await converse.forward(handled.accepted);
console.log(JSON.stringify({ action: handled.action, result, told }));
`;
}

test("the modules the listener's real queue loads import on a ticket-only host, which they did not (HEY-103's finding)", () => {
  const host = ticketHost(VOICE);
  const modules = ["sessions/prompt-session-program.ts", "ticket-mode/seat-prompt/handoff-queue.ts", "seat/seat-drain.ts"].map((file) => join(SRC, file));
  const script = `for (const file of ${JSON.stringify(modules)}) await import(file);`;
  const ran = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: childEnvironment(host), encoding: "utf8", timeout: 60_000 });
  assert.equal(ran.status, 0, ran.stderr);
});

/** The text of each `agent prompt liaison <text>` call among `calls`, the argv of what herdr was asked. */
const promptsOf = (calls: string[][]): string[] => calls.filter((commandArguments) => commandArguments[2] === "agent" && commandArguments[3] === "prompt" && commandArguments[4] === "liaison").map((commandArguments) => commandArguments[5]);

test("a spoken message to an idle liaison is typed into it in the host's herdr session, with the spoken persona, and the liaison is not cleared", () => {
  const { sent } = idleForward();
  assert.equal(sent.action, "forward");
  assert.equal(sent.result.outcome, "delivered");
  assert.ok(sent.calls.length > 0, "herdr was asked");
  assert.deepEqual([...new Set(sent.calls.map((commandArguments) => `${commandArguments[0]} ${commandArguments[1]}`))], [`--session ${SESSION}`], `every call names the host's session: ${sent.calls.map((commandArguments) => commandArguments.slice(0, 5).join(" ")).join(" | ")}`);
  const prompts = promptsOf(sent.calls);
  assert.equal(prompts.length, 1, `one order and no /clear: ${prompts.join(" | ")}`);
  assert.ok(prompts[0].includes("what is the board doing"));
  for (const line of SPOKEN_PERSONA) assert.ok(prompts[0].includes(line), `the persona line reaches the seat: ${line}`);
  assert.ok(sent.calls.every((commandArguments) => commandArguments.every((word) => !/^\/(?:clear|compact)/.test(word))), "a persistent seat is neither cleared nor compacted before an order");
});

test("a spoken message to a working liaison is typed into it at once, in the host's session (live delivery)", () => {
  const sent = forwardSpokenMessage(ticketHost(VOICE), "working");
  assert.equal(sent.result.outcome, "delivered");
  assert.equal(promptsOf(sent.calls).length, 1);
  assert.deepEqual([...new Set(sent.calls.map((commandArguments) => commandArguments[1]))], [SESSION]);
});

test("`chairman:reply --to <the inbound's ref>` on a ticket-only host sends through the voice provider and exits 0", async () => {
  const { host, sent: forwarded } = idleForward();
  assert.equal(forwarded.result.outcome, "delivered");
  const inbound = readLedgerLines(defaultLedgerPath(host.home)).find((line) => line.direction === "in" && line.messageRef !== undefined);
  assert.ok(inbound);
  assert.equal(inbound.messageRef, "event-41");
  const sent = await replyOn(host, ["--to", inbound.messageRef, `My read: ${LIAISON_REPLY}`]);
  assert.equal(sent.code, 0, sent.err);
  assert.deepEqual(sent.provider.sent.map(({ replyTo }) => replyTo), ["event-41"]);
  assert.ok(sent.provider.sent[0].text.includes(LIAISON_REPLY));
  assert.deepEqual(readLedgerLines(defaultLedgerPath(host.home)).filter((line) => line.direction === "reply").map((line) => line.replyTo), ["event-41"]);
});

test("`chairman:reply` as a process on a ticket-only host with no `tickets.messaging` refuses, naming the host file and the key", () => {
  const host = ticketHost();
  const ran = spawnSync(process.execPath, [REPLY_CLI, "hello"], { env: childEnvironment(host), cwd: host.directory, encoding: "utf8", timeout: 60_000 });
  assert.equal(ran.status, 2, ran.stderr);
  assert.ok(ran.stderr.includes(host.hostPath), ran.stderr);
  assert.match(ran.stderr, /tickets\.messaging/);
  assert.match(ran.stderr, /messaging is OFF/);
});

test("`chairman:reply` as a process on a ticket-only host whose messaging is switched off refuses the same way", async () => {
  const ran = await replyOn(ticketHost({ provider: "voice", enabled: false }), ["hello"]);
  assert.equal(ran.code, 2, ran.err);
  assert.match(ran.err, /messaging is OFF .*tickets\.messaging/);
});
