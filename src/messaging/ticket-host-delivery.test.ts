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
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isLeadSeat, sessionsFile } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { isPersistentRole } from "../ticket-mode/seat-prompt/context-window.ts";
import { hostMessagingConfig, messagingRootOf, readMessagingConfig, TICKET_ONLY_CHECKOUT } from "./config.ts";
import { main as reply } from "./replies/reply-cli-program.ts";
import { scratch, ticketHost, freshDirectory, VOICE, replyOn } from "./ticket-host-delivery.test.support.ts";

test("the roster the tool ships for a ticket-only host marks the liaison a persistent lead seat; a project host reads its own file as before", () => {
  const shipped = fileURLToPath(new URL("../ticket-mode/liaison/sessions.json", import.meta.url));
  assert.equal(isPersistentRole("liaison", shipped), true);
  assert.equal(isLeadSeat("liaison", shipped), true);
  assert.equal(isPersistentRole("ceo", shipped), false);
  assert.notEqual(sessionsFile(), shipped, "this process is a project host (the fixture the runner lays), so it reads the project's roster");
  assert.match(sessionsFile(), /\.agent-org\/roles\/sessions\.json$/);
});

test("a ticket host's reply to a row or a pull request is refused by name, not thrown out of the command", async () => {
  const host = ticketHost(VOICE);
  const sent = await replyOn(host, ["Row {{issue:3071.state}}"]);
  assert.equal(sent.code, 2);
  assert.match(sent.err, /REFUSED \{\{issue:3071\.state\}\}.*this host has no project/);
  assert.deepEqual(sent.provider.sent, []);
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
