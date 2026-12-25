// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every herdr call here is injected or a fake `herdr` on PATH; no case asks which GitHub account the host declares
/**
 * HEY-103: which herdr session this host's seats live in. A ticket-only host answers `tickets.herdrSession` (default `tickets`); every other host, and no host file at all, answers `org`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { ORG_SESSION as HERDR_ORG_SESSION } from "../agents/herdr-agents.ts";
import { claudeProjectFolder, DEFAULT_HERDR_SESSION, homeSeatSession, liaisonTranscripts, ORG_SESSION, SeatSessionRefusal, seatSessionOf } from "./seat-session.ts";

const TICKET_HOST = { tickets: { herdrSession: "board-x" } };
const PROJECT_HOST = { primary: "app", projects: [{ name: "app" }], tickets: { herdrSession: "board-x" } };

/** A reader for a test that must not read: reaching it fails the test. */
const mustNotRead = (): never => { throw new Error("must not read"); };
/** A reader for a host file that is absent. */
const missingFile = (): never => { throw new Error("ENOENT"); };

test("the leaf's own `org` is herdr-agents.ts's, and the default board session is `tickets`", () => {
  assert.equal(ORG_SESSION, HERDR_ORG_SESSION);
  assert.equal(DEFAULT_HERDR_SESSION, "tickets");
});

test("a ticket-only host answers the session its file names", () => {
  assert.equal(seatSessionOf(TICKET_HOST), "board-x");
  assert.equal(seatSessionOf({ tickets: { herdrSession: "a_b-1" }, projects: [] }), "a_b-1");
});

test("a ticket-only host that leaves the key out answers the board's default, `tickets`", () => {
  assert.equal(seatSessionOf({ tickets: {} }), "tickets");
});

test("a ticket-only host whose value is no herdr session name is refused in settings.ts's words", () => {
  for (const herdrSession of ["has space", "", "a/b", 7, null]) {
    assert.throws(() => seatSessionOf({ tickets: { herdrSession } }), (error: unknown) => error instanceof SeatSessionRefusal && /tickets\.herdrSession must be a herdr session name/.test(error.message), JSON.stringify(herdrSession));
  }
});

test("a project host keeps `org`, even when its file also sets tickets.herdrSession", () => {
  assert.equal(seatSessionOf(PROJECT_HOST), "org");
  assert.equal(seatSessionOf({ projects: [{ name: "app" }], tickets: { herdrSession: "board-x" } }), "org", "projects and no primary is a broken row-mode file, not a ticket-only one");
  assert.equal(seatSessionOf({ primary: "app" }), "org");
});

test("anything that is not a host file's object keeps `org`", () => {
  for (const host of [null, undefined, "x", 3, [], {}]) assert.equal(seatSessionOf(host), "org", JSON.stringify(host));
});

test("homeSeatSession reads the file $ATOMAUT_HOST names", () => {
  const files: Record<string, string> = { "/h/ticket.json": JSON.stringify(TICKET_HOST), "/h/project.json": JSON.stringify(PROJECT_HOST) };
  const read = (path: string) => files[path] ?? (() => { throw new Error(`ENOENT ${path}`); })();
  assert.equal(homeSeatSession({ env: { ATOMAUT_HOST: "/h/ticket.json" }, read }), "board-x");
  assert.equal(homeSeatSession({ env: { ATOMAUT_HOST: "/h/project.json" }, read }), "org");
});

test("with $ATOMAUT_HOST unset or empty the answer is `org`, and nothing is read", () => {
  assert.equal(homeSeatSession({ env: {}, read: mustNotRead }), "org");
  assert.equal(homeSeatSession({ env: { ATOMAUT_HOST: "" }, read: mustNotRead }), "org");
});

test("a host file that is set and cannot be read or parsed is refused, naming the path, never guessed as `org`", () => {
  assert.throws(() => homeSeatSession({ env: { ATOMAUT_HOST: "/h/gone.json" }, read: missingFile }), (error: unknown) => error instanceof SeatSessionRefusal && error.message.includes("/h/gone.json"));
  assert.throws(() => homeSeatSession({ env: { ATOMAUT_HOST: "/h/bad.json" }, read: () => "{not json" }), (error: unknown) => error instanceof SeatSessionRefusal && error.message.includes("/h/bad.json"));
});

test("the process's own answer, from the test run's fixture host, is `org` and is the same every time", () => {
  assert.equal(homeSeatSession(), "org");
  assert.equal(homeSeatSession(), "org");
});

test("a ticket host's liaison transcripts are the Claude Code project folder of its own folder, and nowhere else", () => {
  const ticketHost = JSON.stringify({ clones: {}, tickets: { herdrSession: "work" } });
  const environment = { ATOMAUT_HOST: "/h/host.json", HOME: "/Users/dan" };
  assert.equal(liaisonTranscripts({ env: environment, read: () => ticketHost }), "/Users/dan/.claude/projects/-Users-dan--local-state-atomaut-liaison");
  assert.equal(liaisonTranscripts({ env: { ...environment, CLAUDE_CONFIG_DIR: "/Users/dan/.claude-work" }, read: () => ticketHost }),
    "/Users/dan/.claude-work/projects/-Users-dan--local-state-atomaut-liaison");
  const ownState = JSON.stringify({ clones: {}, stateDir: "/srv/state", tickets: {} });
  assert.equal(liaisonTranscripts({ env: environment, read: () => ownState }), "/Users/dan/.claude/projects/-srv-state-liaison");
});

test("a host with a project, or no host file, keeps the machine-wide transcript search", () => {
  assert.equal(liaisonTranscripts({ env: { ATOMAUT_HOST: "/h/host.json", HOME: "/Users/dan" }, read: () => JSON.stringify({ primary: "app", clones: {}, tickets: {} }) }), undefined);
  assert.equal(liaisonTranscripts({ env: {} }), undefined);
  assert.equal(claudeProjectFolder("/Users/dan/.local/state/atomaut/liaison"), "-Users-dan--local-state-atomaut-liaison");
});
