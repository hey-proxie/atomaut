/**
 * HEY-674: `GET /api/filings` with `text=1` gives each finding's whole text, its severity, its repository and the run it came from
 */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { mcpRoutes } from "../../board-routes/mcp-routes.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { FOUND_FILE } from "../agent-filing/found.ts";
import { loadHeld, saveHeld } from "../held/held.ts";
import type { FilingsView } from "../route.types.ts";
import { wholeFilingsRoute } from "./detail-route.ts";
import { finding, findingsBoard, NOW } from "./findings-board.test.support.ts";
import type { ListedView, RefusedBody, TestBoard } from "./into-ticket.test.types.ts";

const REQUEST = `Write a ticket for the flaky lane. ${"It fails on Tuesdays. ".repeat(80)}End of request.`;

const pick = ({ text, severity, repository, runKey }: Record<string, unknown>) => ({ text, severity, repository, runKey });

/** The members that `GET /api/filings` lists of `board` for the parameters `query`, by their title. */
async function listed(board: TestBoard, query: string) {
  const dependencies = { stateDir: board.stateDir, now: () => NOW, queue: board.dependencies.queue };
  const answer = present(await wholeFilingsRoute(dependencies as never, { method: "GET", path: "/api/filings", query: new URLSearchParams(query) }), "the route's answer");
  const members = (answer[1] as FilingsView).groups.flatMap((group) => group.members as unknown as Record<string, unknown>[]);
  return { status: answer[0], members, of: (start: string) => present(members.find(({ title }) => String(title).startsWith(start)), `the member ${start}`) };
}

test("HEY-674: each finding and writer request is listed with its whole text, severity, repository and run", async () => {
  const board = findingsBoard();
  const named = finding("a timer never fires", { severity: "defect", repository: "atomaut" });
  const queued = finding("the voice helper macOS build has never completed");
  board.found("A11-9", named);
  board.found("A11-10", queued);
  board.requested("A11-11", REQUEST);
  board.entries.push({ ticket: { key: "A11-10", labels: [] }, repos: ["agent-org"] } as unknown as Entry);
  const view = await listed(board, "state=held&text=1");
  assert.deepEqual(pick(view.of("a timer")), { text: named.description, severity: "defect", repository: "atomaut", runKey: "A11-9" });
  assert.equal(view.of("the voice").text, queued.description);
  assert.deepEqual(pick(view.of("Write a ticket")), { text: REQUEST, severity: null, repository: null, runKey: "A11-11" });
});

test("HEY-674: the repository of a finding that names none is that of its run's queue entry", async () => {
  const board = findingsBoard();
  board.found("A11-9", finding("a timer never fires"));
  board.entries.push({ ticket: { key: "A11-9", labels: ["repo:agent-org"] }, repos: ["agent-org"] } as unknown as Entry);
  const view = await listed(board, "state=held&text=1");
  assert.equal(view.of("a timer").repository, "agent-org");
});

test("HEY-674: a text whose run's file is gone is null and says why", async () => {
  const board = findingsBoard();
  board.found("A11-9", finding("a timer never fires"));
  rmSync(join(ticketDirectory({ stateDir: board.stateDir }, "A11-9"), FOUND_FILE));
  const view = await listed(board, "state=held&text=1");
  const member = view.of("a timer");
  assert.equal(member.text, null);
  assert.match(String(member.textMissing), /found-on-path\.json is gone or no longer holds it/);
});

test("HEY-674: ids lists only the groups that hold them, and an id that names nothing is refused", async () => {
  const board = findingsBoard();
  const [one] = board.found("A11-9", finding("a timer never fires"), finding("the voice helper macOS build has never completed"));
  const view = await listed(board, `state=held&id=${encodeURIComponent(one.slice(0, 20))}`);
  assert.deepEqual(view.members.map(({ id }) => id), [one]);
  assert.equal(view.members[0].text, undefined, "no text unless asked");
  const dependencies = { stateDir: board.stateDir, now: () => NOW };
  const refused = await wholeFilingsRoute(dependencies as never, { method: "GET", path: "/api/filings", query: new URLSearchParams("state=held&id=found:A11-9:nothing") });
  assert.deepEqual([refused?.[0], (refused?.[1] as RefusedBody).error], [404, "found:A11-9:nothing is not a held filing: filings lists them"]);
});

test("HEY-674: the MCP routes answer the detail, and leave the plain listing to the route that had it", async () => {
  const board = findingsBoard();
  const named = finding("a timer never fires");
  board.found("A11-9", named);
  const dependencies = { stateDir: board.stateDir, now: () => NOW };
  const get = (query: string) => mcpRoutes(dependencies as never, { method: "GET", path: "/api/filings", body: {}, query: new URLSearchParams(query) });
  const answer = await get("state=held&text=1");
  assert.equal((answer?.[1] as ListedView).groups[0].members[0].text, named.description);
  assert.equal(await get("state=held"), undefined);
});

test("HEY-674: a severity the run's file no longer says is the one the board recorded, and an entry that names no repository gives none", async () => {
  const board = findingsBoard();
  const named = finding("a timer never fires", { severity: "defect" });
  board.found("A11-9", named);
  const [entry] = loadHeld(board.stateDir);
  saveHeld(board.stateDir, [{ ...entry, severity: "silent-failure" }]);
  writeFileSync(join(ticketDirectory({ stateDir: board.stateDir }, "A11-9"), FOUND_FILE), JSON.stringify([finding("a timer never fires")]));
  board.entries.push({ ticket: { key: "A11-9", labels: [] }, repos: [] } as unknown as Entry);
  const view = await listed(board, "state=held&text=1");
  const member = view.of("a timer");
  assert.deepEqual([member.severity, member.repository], ["silent-failure", null]);
});

test("HEY-674: a text that cannot be read still says the repository of its run's queue entry", async () => {
  const board = findingsBoard();
  board.found("A11-9", finding("a timer never fires"));
  rmSync(join(ticketDirectory({ stateDir: board.stateDir }, "A11-9"), FOUND_FILE));
  board.entries.push({ ticket: { key: "A11-9", labels: [] }, repos: ["agent-org"] } as unknown as Entry);
  const view = await listed(board, "state=held&text=1");
  assert.equal(view.of("a timer").repository, "agent-org");
});
