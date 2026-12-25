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
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { isLeadSeat, sessionsFile } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { isPersistentRole } from "../ticket-mode/seat-prompt/context-window.ts";
import { hostMessagingConfig, messagingRootOf, readMessagingConfig, TICKET_ONLY_CHECKOUT } from "./config.ts";
import { createFakeProvider } from "./providers/fake-provider.ts";
import { readLedgerLines } from "./ledger/ledger.ts";
import { main as reply } from "./replies/reply-cli.ts";
import { SPOKEN_PERSONA } from "./answers/spoken.ts";
import { defaultLedgerPath } from "./ledger/state.ts";
import type { ForwardedRun, ForwardedSpokenMessage, RecordingHerdr, TicketHost } from "./ticket-host-delivery.types.ts";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const CONVERSE = join(SRC, "messaging", "converse.ts");
const REPLY_CLI = join(SRC, "messaging", "replies/reply-cli.ts");
const SESSION = "board-x";
const LIAISON_REPLY = "The board is quiet. Nothing is waiting on you.";

const scratch = mkdtempSync(join(tmpdir(), "ticket-host-delivery-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const directoryCounter = { count: 0 };

/** A ticket-only host file in a new directory: `tickets.herdrSession` is {@link SESSION}, and `tickets.messaging` is `messaging` when it is given. */
function ticketHost(messaging?: unknown): TicketHost {
  const directory = freshDirectory();
  const home = join(directory, "home");
  mkdirSync(home);
  const hostPath = join(directory, "host.json");
  writeFileSync(hostPath, JSON.stringify({ clones: {}, tickets: { port: 4899, herdrSession: SESSION, ...(messaging === undefined ? {} : { messaging }) } }));
  return { directory, hostPath, home };
}

/** A new directory in the scratch directory. */
function freshDirectory(): string {
  const directory = join(scratch, `case-${directoryCounter.count++}`);
  mkdirSync(directory);
  return directory;
}

const VOICE = { provider: "voice", liveDelivery: ["liaison"] };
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
  const callEnd = CALL_END.replaceAll("\n", String.raw`\n`);
  const script = [
    "#!/bin/sh",
    String.raw`printf '%s\t' "$@" >> "${log}"`,
    `printf '${callEnd}' >> "${log}"`,
    `case "$*" in *"workspace list"*) echo '${listing}';; esac`,
  ].join("\n") + "\n";
  writeFileSync(join(bin, "herdr"), script);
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
  const modules = ["sessions/prompt-session.ts", "ticket-mode/seat-prompt/handoff-queue.ts", "seat/seat-drain.ts"].map((file) => join(SRC, file));
  const script = `for (const file of ${JSON.stringify(modules)}) await import(file);`;
  const ran = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: childEnvironment(host), encoding: "utf8", timeout: 60_000 });
  assert.equal(ran.status, 0, ran.stderr);
});

/** The text of each `agent prompt liaison <text>` call among `calls`, the argv of what herdr was asked. */
const promptsOf = (calls: string[][]): string[] => calls.filter((call) => call[2] === "agent" && call[3] === "prompt" && call[4] === "liaison").map((call) => call[5]);

test("a spoken message to an idle liaison is typed into it in the host's herdr session, with the spoken persona, and the liaison is not cleared", () => {
  const sent = forwardSpokenMessage(ticketHost(VOICE), "idle");
  assert.equal(sent.action, "forward");
  assert.equal(sent.result.outcome, "delivered");
  assert.ok(sent.calls.length > 0, "herdr was asked");
  assert.deepEqual([...new Set(sent.calls.map((call) => `${call[0]} ${call[1]}`))], [`--session ${SESSION}`], `every call names the host's session: ${sent.calls.map((call) => call.slice(0, 5).join(" ")).join(" | ")}`);
  const prompts = promptsOf(sent.calls);
  assert.equal(prompts.length, 1, `one order and no /clear: ${prompts.join(" | ")}`);
  assert.ok(prompts[0].includes("what is the board doing"));
  for (const line of SPOKEN_PERSONA) assert.ok(prompts[0].includes(line), `the persona line reaches the seat: ${line}`);
  assert.ok(sent.calls.every((call) => call.every((word) => !/^\/(?:clear|compact)/.test(word))), "a persistent seat is neither cleared nor compacted before an order");
});

test("a spoken message to a working liaison is typed into it at once, in the host's session (live delivery)", () => {
  const sent = forwardSpokenMessage(ticketHost(VOICE), "working");
  assert.equal(sent.result.outcome, "delivered");
  assert.equal(promptsOf(sent.calls).length, 1);
  assert.deepEqual([...new Set(sent.calls.map((call) => call[1]))], [SESSION]);
});

test("the roster the tool ships for a ticket-only host marks the liaison a persistent lead seat; a project host reads its own file as before", () => {
  const shipped = fileURLToPath(new URL("../ticket-mode/liaison/sessions.json", import.meta.url));
  assert.equal(isPersistentRole("liaison", shipped), true);
  assert.equal(isLeadSeat("liaison", shipped), true);
  assert.equal(isPersistentRole("ceo", shipped), false);
  assert.notEqual(sessionsFile(), shipped, "this process is a project host (the fixture the runner lays), so it reads the project's roster");
  assert.match(sessionsFile(), /\.agent-org\/roles\/sessions\.json$/);
});

/** `chairman:reply` run with `argv` under `host`'s environment, with the voice provider it is handed the test's fake of. */
async function replyOn(host: TicketHost, argv: string[]) {
  const provider = createFakeProvider({ id: "voice", capabilities: { spoken: true } });
  const [out, error]: string[][] = [[], []];
  const code = await reply(argv, {
    root: freshDirectory(), home: host.home, env: { ATOMAUT_HOST: host.hostPath, GH_CONFIG_DIR: join(host.home, "gh") }, providers: { voice: () => provider },
    out: (line) => { out.push(line); }, err: (line) => { error.push(line); },
  });
  return { code, out: out.join("\n"), err: error.join("\n"), provider };
}

test("`chairman:reply --to <the inbound's ref>` on a ticket-only host sends through the voice provider and exits 0", async () => {
  const host = ticketHost(VOICE);
  assert.equal(forwardSpokenMessage(host, "idle").result.outcome, "delivered");
  const inbound = readLedgerLines(defaultLedgerPath(host.home)).find((line) => line.direction === "in" && line.messageRef !== undefined);
  assert.ok(inbound, "the inbound line is in the ledger");
  assert.equal(inbound.messageRef, "event-41");
  const sent = await replyOn(host, ["--to", inbound.messageRef, `My read: ${LIAISON_REPLY}`]);
  assert.equal(sent.code, 0, sent.err);
  assert.deepEqual(sent.provider.sent.map(({ replyTo }) => replyTo), ["event-41"]);
  assert.ok(sent.provider.sent[0].text.includes(LIAISON_REPLY));
  assert.deepEqual(readLedgerLines(defaultLedgerPath(host.home)).filter((line) => line.direction === "reply").map((line) => line.replyTo), ["event-41"]);
});

test("a ticket host's reply to a row or a pull request is refused by name, not thrown out of the command", async () => {
  const host = ticketHost(VOICE);
  const sent = await replyOn(host, ["Row {{issue:3071.state}}"]);
  assert.equal(sent.code, 2);
  assert.match(sent.err, /REFUSED \{\{issue:3071\.state\}\}.*this host has no project/);
  assert.deepEqual(sent.provider.sent, []);
});

test("`chairman:reply` as a process on a ticket-only host with no `tickets.messaging` refuses, naming the host file and the key", () => {
  const host = ticketHost();
  const ran = spawnSync(process.execPath, [REPLY_CLI, "hello"], { env: childEnvironment(host), cwd: host.directory, encoding: "utf8", timeout: 60_000 });
  assert.equal(ran.status, 2, ran.stderr);
  assert.ok(ran.stderr.includes(host.hostPath), ran.stderr);
  assert.match(ran.stderr, /tickets\.messaging/);
  assert.match(ran.stderr, /messaging is OFF/);
});

test("`chairman:reply` as a process on a ticket-only host whose messaging is switched off refuses the same way", () => {
  const host = ticketHost({ provider: "voice", enabled: false });
  const ran = spawnSync(process.execPath, [REPLY_CLI, "hello"], { env: childEnvironment(host), cwd: host.directory, encoding: "utf8", timeout: 60_000 });
  assert.equal(ran.status, 2, ran.stderr);
  assert.match(ran.stderr, /messaging is OFF .*tickets\.messaging/);
});

test("on a project host `project.json` is read as before: the reply reads the project of the directory it runs in, whatever the host file says", async () => {
  const root = freshDirectory();
  mkdirSync(join(root, ".agent-org"));
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ tracker: [{ key: "", repo: "a/b" }] }));
  const [out, error]: string[][] = [[], []];
  const code = await reply(["hello"], { root, home: freshDirectory(), env: { GH_CONFIG_DIR: "/workers/gh" }, out: (line) => { out.push(line); }, err: (line) => { error.push(line); } });
  assert.equal(code, 2);
  assert.match(error.join("\n"), /messaging is OFF \(no `messaging` key in \.agent-org\/project\.json\); nothing was sent/);
});

test("`hostMessagingConfig` reads `tickets.messaging` for the blank root and the project's key for any other", () => {
  const host = ticketHost(VOICE);
  const onHost = hostMessagingConfig({ root: TICKET_ONLY_CHECKOUT, hostPath: host.hostPath, home: host.home });
  assert.equal(onHost.enabled, true);
  assert.equal(onHost.enabled && onHost.provider, "voice");
  const root = freshDirectory();
  mkdirSync(join(root, ".agent-org"));
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ tracker: [{ key: "", repo: "a/b" }] }));
  assert.deepEqual(hostMessagingConfig({ root, hostPath: host.hostPath, home: host.home }), readMessagingConfig(root, { home: host.home }));
  assert.equal(hostMessagingConfig({ root, hostPath: host.hostPath, home: host.home }).enabled, false, "the host file's tickets.messaging is not read for a project");
});

test("`messagingRootOf` is the blank root only for the file of a ticket-only host", () => {
  const cwd = "/somewhere";
  assert.equal(messagingRootOf({ cwd, hostPath: ticketHost().hostPath }), TICKET_ONLY_CHECKOUT);
  const project = join(freshDirectory(), "host.json");
  writeFileSync(project, JSON.stringify({ primary: "app", projects: [{ id: "app", checkout: "/c" }], tickets: {} }));
  assert.equal(messagingRootOf({ cwd, hostPath: project }), cwd);
  assert.equal(messagingRootOf({ cwd, hostPath: join(scratch, "missing.json") }), cwd);
  assert.equal(messagingRootOf({ cwd, hostPath: undefined }), cwd);
  assert.equal(messagingRootOf({ cwd, hostPath: "" }), cwd);
});
