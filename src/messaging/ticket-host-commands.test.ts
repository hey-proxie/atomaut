// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads and writes host files and a decoy project declaration in temporary directories; no network, `gh` or microphone is reached (every command here stops before it)
/**
 * HEY-175: EVERY MESSAGING COMMAND READS A TICKET-ONLY HOST'S MESSAGING FROM ITS HOST FILE, NEVER FROM A `project.json` UNDER THE CURRENT DIRECTORY.
 *
 * A ticket-only host keeps its messaging in `tickets.messaging` of its host file (HEY-102). Each test runs a command from a directory that holds a DECOY `.agent-org/project.json`
 * whose `messaging` names telegram: a command that still reads through the blank root, or through the current directory, reports the decoy's provider or its absence.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { deliveryFromHost as confidenceDelivery } from "../decision-confidence-post.ts";
import { deliveryFromHost as routeGuardDelivery } from "../routes/route-guard.ts";
import { runMessagingCheck } from "./selftest/check.ts";
import { messagingOffPlace, messagingSiteOf, TICKET_HOST_NO_TRACKER_TO_POST, TICKET_ONLY_CHECKOUT } from "./config.ts";
import { main as pair } from "./providers/pair.ts";
import { main as record } from "./ledger/record.ts";
import { main as reply } from "./replies/reply-cli.ts";
import { main as queue } from "./session-queue.ts";
import { main as watch } from "./watch/watch-list.ts";

const scratch = mkdtempSync(join(tmpdir(), "ticket-host-commands-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let made = 0;

const DECOY = { messaging: { provider: "telegram", tokenFile: "~/.config/agent-org/decoy-token", chairmanFile: "~/.config/agent-org/decoy-chairman" } };

/** What one command printed and the code it returned. */
type Ran = { code: number; out: string; err: string };

/** A host on disk: the directory commands run from (holding the decoy project), the host file, and the `HOME` of the commands. */
type Host = { cwd: string; hostPath: string; home: string; env: Record<string, string | undefined> };

/** A host with a project: its host file declares a primary project, and the project's own `project.json` under `cwd` holds `messaging`. */
function projectHost(messaging: unknown): Host {
  const host = ticketHost(undefined);
  writeFileSync(join(host.cwd, ".agent-org", "project.json"), JSON.stringify(messaging === undefined ? {} : { messaging }));
  writeFileSync(host.hostPath, JSON.stringify({ clones: { app: host.cwd }, primary: "app", projects: [{ name: "app", checkout: host.cwd }] }));
  return host;
}

/**
 * A ticket-only host whose `tickets.messaging` is `messaging` (none when undefined), run from a directory holding the decoy. `named` puts the host file in `$ATOMAUT_HOST`; otherwise
 * the pointer file `<home>/.atomaut/host-file` names it, as onboarding records it.
 */
function ticketHost(messaging: unknown, { named }: { named: boolean } = { named: true }): Host {
  const dir = freshDirectory();
  const cwd = join(dir, "cwd");
  const home = join(dir, "home");
  mkdirSync(join(cwd, ".agent-org"), { recursive: true });
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  writeFileSync(join(cwd, ".agent-org", "project.json"), JSON.stringify(DECOY));
  const hostPath = join(dir, "host.json");
  writeFileSync(hostPath, JSON.stringify({ clones: {}, tickets: { port: 4899, ...(messaging === undefined ? {} : { messaging }) } }));
  if (!named) writeFileSync(join(home, ".atomaut", "host-file"), hostPath);
  return { cwd, hostPath, home, env: named ? { ATOMAUT_HOST: hostPath } : {} };
}

/** A new directory in the scratch directory. */
function freshDirectory(): string {
  const dir = join(scratch, `case-${made++}`);
  mkdirSync(dir);
  return dir;
}

/** Runs `command` over the streams it prints on. */
async function ran(command: (streams: { out: (line: string) => void; err: (line: string) => void }) => Promise<number>): Promise<Ran> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await command({ out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

test("messagingSiteOf finds a ticket-only host through hostFilePath", () => {
  const named = ticketHost({ provider: "voice" });
  assert.deepEqual(messagingSiteOf({ cwd: named.cwd, hostPath: named.hostPath }), { root: TICKET_ONLY_CHECKOUT, hostPath: named.hostPath, ticketOnly: true });
  const project = projectHost({ provider: "voice" });
  assert.deepEqual(messagingSiteOf({ cwd: project.cwd, hostPath: project.hostPath }), { root: project.cwd, hostPath: project.hostPath, ticketOnly: false }, "a host with a project keeps the directory");
  assert.equal(messagingSiteOf({ cwd: named.cwd, hostPath: join(named.cwd, "missing.json") }).ticketOnly, false, "an unreadable host file is not a ticket host's");
});

test("messagingOffPlace names where messaging is set", () => {
  assert.equal(messagingOffPlace({ ticketOnly: false, hostPath: "/h.json" }), "no `messaging` key in .agent-org/project.json");
  assert.equal(messagingOffPlace({ ticketOnly: true, hostPath: "/h.json" }), "no `tickets.messaging` key, or `enabled` is false, in /h.json");
});

test("messaging:check on a ticket-only host reads tickets.messaging, not the cwd's project.json", () => {
  const host = ticketHost({ provider: "voice" });
  const on = runMessagingCheck({ root: host.cwd, hostPath: host.hostPath, home: host.home });
  assert.equal(on.exitCode, 0, on.lines.join("\n"));
  assert.match(on.lines[0], /^messaging: ON, provider voice/);
  assert.doesNotMatch(on.lines.join("\n"), /telegram/);
  const off = ticketHost({ provider: "voice", enabled: false });
  const verdict = runMessagingCheck({ root: off.cwd, hostPath: off.hostPath, home: off.home });
  assert.equal(verdict.exitCode, 0);
  assert.match(verdict.lines[0], /^messaging: OFF \(no `tickets\.messaging` key, or `enabled` is false, in .*host\.json\)/);
  const malformed = ticketHost({ provider: "voice", nope: 1 });
  const refused = runMessagingCheck({ root: malformed.cwd, hostPath: malformed.hostPath, home: malformed.home });
  assert.equal(refused.exitCode, 1);
  assert.match(refused.lines[0], /MALFORMED .*tickets\.messaging\.nope/);
});

test("messaging:check on a project host, and with an explicit root, reads project.json as before", () => {
  const project = projectHost({ provider: "voice" });
  assert.match(runMessagingCheck({ root: project.cwd, hostPath: project.hostPath, home: project.home }).lines[0], /^messaging: ON, provider voice/);
  const off = projectHost(undefined);
  assert.match(runMessagingCheck({ root: off.cwd, hostPath: off.hostPath, home: off.home }).lines[0], /^messaging: OFF \(no `messaging` key in \.agent-org\/project\.json\)/);
  const ticket = ticketHost({ provider: "voice" });
  assert.match(runMessagingCheck({ root: ticket.cwd, home: ticket.home }).lines[0], /^messaging: ON, provider telegram/, "with no host file named, root is a project: the explicit --root path");
});

test("messaging:pair on a ticket-only host", async () => {
  const off = ticketHost(undefined, { named: false });
  const refused = await ran((io) => pair([], { ...io, cwd: off.cwd, env: off.env, home: off.home }));
  assert.equal(refused.code, 1);
  assert.match(refused.out, /messaging: OFF \(no `tickets\.messaging` key, or `enabled` is false, in /);
  assert.doesNotMatch(refused.out + refused.err, /ENOENT|telegram/);
  const on = ticketHost({ provider: "voice" }, { named: false });
  const paired = await ran((io) => pair([], { ...io, cwd: on.cwd, env: on.env, home: on.home }));
  assert.doesNotMatch(paired.out + paired.err, /OFF|ENOENT|telegram/, "voice's own pair step (or its refusal to pair) answered, not a project's");
});

/** A ticket-only host run from a directory whose project declares no messaging. */
function hostOverEmptyProject(): Host {
  const host = ticketHost({ provider: "voice" });
  writeFileSync(join(host.cwd, ".agent-org", "project.json"), "{}");
  return host;
}

const PROJECT_OFF = /messaging: OFF \(no `messaging` key in \.agent-org\/project\.json\)/;

test("messaging:pair with an explicit root reads that project and not the host's tickets.messaging", async () => {
  const host = hostOverEmptyProject();
  const named = await ran((io) => pair([`--root=${host.cwd}`], { ...io, env: host.env, home: host.home }));
  assert.match(named.out, PROJECT_OFF);
});

test("messaging:pair with an empty --root reads the current directory's project", async () => {
  const host = hostOverEmptyProject();
  const empty = await inDirectory(host.cwd, () => ran((io) => pair(["--root="], { ...io, env: host.env, home: host.home })));
  assert.match(empty.out, PROJECT_OFF);
});

/** Runs `work` with `dir` as the current directory, and puts the old one back. */
async function inDirectory<T>(dir: string, work: () => Promise<T>): Promise<T> {
  const leave = enter(dir);
  try {
    return await work();
  } finally {
    leave();
  }
}

/** Makes `dir` the current directory; returns what goes back. */
function enter(dir: string): () => void {
  const before = process.cwd();
  process.chdir(dir);
  return () => process.chdir(before);
}

test("chairman:queue add on a ticket-only host", async () => {
  const on = ticketHost({ provider: "voice" });
  const added = await ran((io) => queue(["add", "--message=1", "--what=a", "--why=b", "--result-wanted=c"], { ...io, root: on.cwd, env: on.env, home: on.home, stdin: async () => "" }));
  assert.doesNotMatch(added.err, /messaging is OFF/);
  const off = ticketHost({ provider: "voice", enabled: false });
  const refused = await ran((io) => queue(["add", "--message=1", "--what=a", "--why=b", "--result-wanted=c"], { ...io, root: off.cwd, env: off.env, home: off.home, stdin: async () => "" }));
  assert.equal(refused.code, 2);
  assert.match(refused.err, /messaging is OFF \(no `tickets\.messaging` key, or `enabled` is false, in .*host\.json\)/);
});

test("chairman:watch on a ticket-only host", async () => {
  const off = ticketHost(undefined, { named: false });
  const refused = await ran((io) => watch(["list"], { ...io, root: off.cwd, env: {}, home: off.home }));
  assert.equal(refused.code, 2);
  assert.match(refused.err, /messaging is OFF \(no `tickets\.messaging` key/);
  const on = ticketHost({ provider: "voice" });
  const listed = await ran((io) => watch(["list"], { ...io, root: on.cwd, env: { ...on.env, GH_CONFIG_DIR: on.home }, home: on.home }));
  assert.equal(listed.code, 0, listed.err);
  assert.match(listed.out, /nothing is being watched/);
  const added = await ran((io) => watch(["add", "row", "7", "--message=1"], { ...io, root: on.cwd, env: { ...on.env, GH_CONFIG_DIR: on.home }, home: on.home }));
  assert.notEqual(added.code, 0);
});

test("chairman:record on a ticket-only host refuses by name", async () => {
  const off = ticketHost({ provider: "voice", enabled: false });
  const unset = await ran((io) => record(["--row=3", "--message=1"], { ...io, root: off.cwd, env: off.env, home: off.home, stdin: async () => "words" }));
  assert.equal(unset.code, 2);
  assert.match(unset.err, /messaging is OFF \(no `tickets\.messaging` key, or `enabled` is false, in /);
  const on = ticketHost({ provider: "voice" });
  const refused = await ran((io) => record(["--row=3", "--message=1"], { ...io, root: on.cwd, env: on.env, home: on.home, stdin: async () => "words" }));
  assert.equal(refused.code, 2);
  assert.match(refused.err, /no tracker rows to record on; nothing was written/);
  assert.throws(() => readFileSync(join(on.home, ".local", "state", "atomaut", "messaging", "ledger.ndjson")), "nothing was written to the ledger");
});

test("chairman:reply finds a ticket-only host without ATOMAUT_HOST", async () => {
  const host = ticketHost({ provider: "voice", enabled: false }, { named: false });
  const refused = await ran((io) => reply(["hello"], { ...io, root: host.cwd, env: { GH_CONFIG_DIR: host.home }, home: host.home }));
  assert.equal(refused.code, 2);
  assert.match(refused.err, /messaging is OFF \(no `tickets\.messaging` key, or `enabled` is false, in .*host\.json\)/);
  assert.doesNotMatch(refused.err, /telegram|ENOENT/);
});

/** Runs `delivery` and says the code it exited with (undefined when it did not) and what it wrote to stderr. */
async function exitOf(delivery: () => Promise<unknown>): Promise<{ code: number | undefined; stderr: string }> {
  const trap = trapExit();
  try {
    await delivery();
    return { code: undefined, stderr: trap.stderr() };
  } catch (error) {
    return { code: (error as { code?: number }).code, stderr: trap.stderr() };
  } finally {
    trap.restore();
  }
}

/** Replaces `process.exit` with a throw of the code it was given and `process.stderr.write` with a capture; says what was captured and puts both back. */
function trapExit(): { stderr: () => string; restore: () => void } {
  const exit = process.exit;
  const write = process.stderr.write;
  let captured = "";
  process.stderr.write = ((chunk: string) => { captured += chunk; return true; }) as typeof process.stderr.write;
  process.exit = ((code?: number) => { throw Object.assign(new Error("exit"), { code }); }) as typeof process.exit;
  return { stderr: () => captured, restore: () => { process.exit = exit; process.stderr.write = write; } };
}

test("the two daily posters stop on a ticket-only host before reading any project", async () => {
  const route = await exitOf(() => routeGuardDelivery(Date.now(), TICKET_ONLY_CHECKOUT));
  assert.equal(route.code, 2);
  assert.ok(route.stderr.includes(TICKET_HOST_NO_TRACKER_TO_POST), route.stderr);
  const confidence = await exitOf(() => confidenceDelivery(Date.now(), TICKET_ONLY_CHECKOUT));
  assert.equal(confidence.code, 2);
  assert.ok(confidence.stderr.includes(TICKET_HOST_NO_TRACKER_TO_POST), confidence.stderr);
});
