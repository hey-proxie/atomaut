/**
 * HEY-674: `file_ticket` with `findings` files one ticket whose parts are their whole texts, and they leave the queue naming it; a filing that fails leaves them held
 */
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import { present } from "../../../lib/present.ts";
import { testEach } from "../../../lib/test-each.ts";
import { Watch, watched } from "../../accepted-writes/scope.ts";
import { loadSignals } from "../../board-signals/store.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { FOUND_FILE } from "../agent-filing/found.ts";
import { loadMarks, marksPath, saveMarks, withMerged } from "../held/marks.ts";
import { loadLedger } from "../ledger.ts";
import { finding, findingsBoard, idOf } from "./findings-board.test.support.ts";

const REQUEST = `Write a ticket for the flaky lane. ${"It fails on Tuesdays. ".repeat(80)}End of request.`;

const descriptionOfFiled = (board: ReturnType<typeof fourHeld>): string => present(board.tracker.ticketOf("FAKE-1")?.description, "the description of the ticket filed");

/** A board that holds three findings of A11-9 and one writer request of A11-10. */
function fourHeld() {
  const board = findingsBoard();
  const findings = [finding("a timer never fires", { severity: "defect", repository: "atomaut" }), finding("the voice helper macOS build has never completed"), finding("rotate the deploy key", { escalation: "access" })];
  const ids = [...board.found("A11-9", ...findings), board.requested("A11-10", REQUEST)];
  return { ...board, findings, ids };
}

test("HEY-674: three findings and a writer request become one ticket that holds each whole text, and leave the queue naming it", async () => {
  const board = fourHeld();
  const [status, answer] = await board.file({ description: "Fix these together.", findings: board.ids });
  assert.equal(status, 200, String(answer.error));
  assert.equal(answer.key, "FAKE-1");
  assert.deepEqual(answer.findings, board.ids);
  assert.equal(answer.unmarked, undefined);
  assert.equal(board.ticketsFiled(), 1);
  const description = descriptionOfFiled(board);
  assert.ok(description.startsWith("Fix these together.\n\nThe parts below are workers' notes"));
  for (const { description: text } of board.findings) assert.ok(description.includes(text), "a finding's whole text");
  assert.ok(description.includes(REQUEST), "the writer request's whole text");
  assert.match(description, /## Part 1: a timer never fires\n\nFrom A11-9's worker\. Severity: defect\. Repository: atomaut\./);
  assert.match(description, /## Part 4: /);
  assert.deepEqual(board.listed(), []);
  assert.deepEqual(board.ids.map((id) => board.marks().merged[id]), ["FAKE-1", "FAKE-1", "FAKE-1", "FAKE-1"]);
  assert.deepEqual(board.dismiss(board.ids[0]), [404, { error: `${board.ids[0]} is merged into FAKE-1 already` }]);
});

test("HEY-674: a pass after the call files none of the findings the ticket took, and records them under its key", async () => {
  const board = fourHeld();
  await board.file({ findings: board.ids.slice(0, 2) });
  await board.pass();
  assert.equal(board.ticketsFiled(), 1);
  assert.deepEqual(board.ids.slice(0, 2).map((id) => loadLedger(board.stateDir).filed[id]?.key), ["FAKE-1", "FAKE-1"]);
  assert.deepEqual(loadSignals(board.stateDir).filter(({ kind }) => kind === "filing-held").map(({ target }) => String(target)).toSorted(compareCodeUnits), board.ids.slice(2).toSorted(compareCodeUnits));
});

test("HEY-674: a description may be left out with findings, and a finding named by a prefix is taken", async () => {
  const board = fourHeld();
  const [status, answer] = await board.file({ findings: [board.ids[1].slice(0, 20)] });
  assert.equal(status, 200, String(answer.error));
  assert.deepEqual(answer.findings, [board.ids[1]]);
  assert.ok(descriptionOfFiled(board).startsWith("The parts below are workers' notes"));
});

testEach("HEY-674: a filing that is refused files no ticket and leaves every finding held", [
  { name: "the tracker refuses", body: {}, status: 502, said: /did not file the ticket.*the findings stay held$/s, arrange: "no-label" },
  { name: "one id of the list names nothing", body: { findings: ["found:A11-9:nothing-at-all"] }, status: 404, said: /nothing was filed or recorded, and the findings stay held$/, arrange: "" },
  { name: "findings is no list", body: { findings: "all" }, status: 400, said: /findings must name 1 to 50 held filings/, arrange: "" },
  { name: "a run's file is gone", body: {}, status: 409, said: /the text of .* cannot be read: .*found-on-path\.json is gone or no longer holds it/, arrange: "file-gone" },
  { name: "the description would be over the limit", body: { description: "x".repeat(49_000) }, status: 400, said: /the description with the findings is \d+ characters, over the limit of 50000: name fewer/, arrange: "" },
  { name: "unlessCovered is asked", body: { unlessCovered: true }, status: 400, said: /findings cannot be filed unlessCovered/, arrange: "" },
], async ({ body, status, said, arrange }) => {
  const board = fourHeld();
  if (arrange === "no-label") board.tracker.setFiling({ labels: { A11: ["Bug"] } });
  else if (arrange === "file-gone") rmSync(join(ticketDirectory({ stateDir: board.stateDir }, "A11-9"), FOUND_FILE));
  const [answered, answer] = await board.file({ findings: board.ids, ...body });
  assert.equal(answered, status);
  assert.match(String(answer.error), said);
  assert.equal(board.ticketsFiled(), 0);
  assert.deepEqual(board.marks().merged, {});
  assert.equal(board.listed().length, 4);
  board.tracker.setFiling({ labels: { A11: ["Ticket mode"] } });
  const [again] = await board.file({ findings: [board.ids[3]] });
  assert.equal(again, 200, "the refused call let its findings go");
});

test("HEY-674: one bad id among good ones takes none of them", async () => {
  const board = fourHeld();
  const [status] = await board.file({ findings: [board.ids[0], "found:A11-9:nothing-at-all"] });
  assert.equal(status, 404);
  assert.equal(board.ticketsFiled(), 0);
  assert.equal(board.listed().length, 4);
});

test("HEY-674: a finding sent to the board that owns its repository cannot be taken", async () => {
  const board = findingsBoard();
  const id = board.hold({ id: idOf("A11-9", "moved"), title: "moved", runKey: "A11-9", why: "moved" });
  const [status, answer] = await board.file({ findings: [id] });
  assert.equal(status, 409);
  assert.match(String(answer.error), /belongs to another board/);
  assert.equal(board.ticketsFiled(), 0);
});

test("HEY-674: marks that cannot be written leave the ticket filed, said with the call that finishes it, and no pass files the findings", async () => {
  const board = fourHeld();
  const { createTicket } = board.dependencies.source as Required<typeof board.dependencies.source>;
  board.dependencies.source.createTicket = async (...given) => {
    const filed = await createTicket(...given);
    mkdirSync(marksPath(board.stateDir), { recursive: true });
    return filed;
  };
  const [status, answer] = await board.file({ findings: [board.ids[0]] });
  assert.equal(status, 200, String(answer.error));
  assert.equal(answer.key, "FAKE-1");
  assert.ok(String(answer.unmarked).includes(`filing_merge(ids: ["${board.ids[0]}"], into: "FAKE-1")`), String(answer.unmarked));
  rmSync(marksPath(board.stateDir), { recursive: true });
  const [again, refusal] = await board.file({ findings: [board.ids[0]] });
  assert.equal(again, 409);
  assert.match(String(refusal.error), /the board is filing one of these findings right now/);
});

testEach("HEY-674: a repeat after the first try's answer was lost answers its ticket and files no second one", [
  { name: "the ticket landed and the board heard an error", lost: "ticket" },
  { name: "the ticket and the marks were written", lost: "reply" },
], async ({ lost }) => {
  const board = fourHeld();
  const { createTicket } = board.dependencies.source as Required<typeof board.dependencies.source>;
  board.dependencies.source.search = async () => {
    const ticket = board.tracker.ticketOf("FAKE-1");
    return ticket === undefined ? [] : [{ ...ticket, createdAt: new Date().toISOString() }];
  };
  if (lost === "ticket") board.dependencies.source.createTicket = async (...given) => {
    await createTicket(...given);
    throw new Error("the connection was reset");
  };
  await board.file({ findings: board.ids });
  board.dependencies.source.createTicket = createTicket;
  const [status, answer] = await watched(new Watch(0), () => board.file({ findings: board.ids }));
  assert.equal(status, 200, String(answer.error));
  assert.equal(answer.key, "FAKE-1");
  assert.equal(board.ticketsFiled(), 1);
  assert.deepEqual(board.ids.map((id) => board.marks().merged[id]), ["FAKE-1", "FAKE-1", "FAKE-1", "FAKE-1"]);
});

test("HEY-674: a finding a person merged into a named one goes into the ticket with it, and is marked with it", async () => {
  const board = fourHeld();
  const [named, merged] = [board.ids[0], board.ids[1]];
  saveMarks(board.stateDir, withMerged(loadMarks(board.stateDir), [merged], named));
  const [status, answer] = await board.file({ findings: [named] });
  assert.equal(status, 200, String(answer.error));
  assert.deepEqual(answer.findings, [named, merged]);
  assert.ok(descriptionOfFiled(board).includes(board.findings[1].description), "the merged finding's whole text");
  assert.equal(board.marks().merged[merged], "FAKE-1");
});

test("HEY-674: a repeat marks no finding whose words only the person's description holds", async () => {
  const board = fourHeld();
  const short = board.requested("A11-11", "document the flag");
  board.dependencies.source.search = async () => {
    const ticket = board.tracker.ticketOf("FAKE-1");
    return ticket === undefined ? [] : [{ ...ticket, createdAt: new Date().toISOString() }];
  };
  const body = { description: "Please document the flag.", findings: [board.ids[0]] };
  await board.file(body);
  const [status] = await watched(new Watch(0), () => board.file(body));
  assert.equal(status, 200);
  assert.equal(board.marks().merged[short], undefined);
});

testEach("HEY-674: findings that are not all ids are refused as no list of them", [
  { name: "a number", findings: [7] },
  { name: "an empty text", findings: [""] },
], async ({ findings }) => {
  const board = fourHeld();
  const [status, answer] = await board.file({ findings });
  assert.equal(status, 400);
  assert.match(String(answer.error), /findings must name 1 to 50 held filings/);
});

testEach("HEY-674: a repeat that can no longer act on its first try's findings is refused and marks nothing more", [
  { name: "the run's file is gone", since: "file-gone", status: 409, said: /cannot be read/ },
  { name: "a person has dismissed a named one", since: "dismissed", status: 404, said: /is dismissed already/ },
], async ({ since, status, said }) => {
  const board = fourHeld();
  const { createTicket } = board.dependencies.source as Required<typeof board.dependencies.source>;
  board.dependencies.source.search = async () => {
    const ticket = board.tracker.ticketOf("FAKE-1");
    return ticket === undefined ? [] : [{ ...ticket, createdAt: new Date().toISOString() }];
  };
  board.dependencies.source.createTicket = async (...given) => {
    await createTicket(...given);
    throw new Error("the connection was reset");
  };
  await board.file({ findings: board.ids });
  if (since === "file-gone") rmSync(join(ticketDirectory({ stateDir: board.stateDir }, "A11-9"), FOUND_FILE));
  else board.dismiss(board.ids[0]);
  const [answered, answer] = await watched(new Watch(0), () => board.file({ findings: board.ids }));
  assert.equal(answered, status, String(answer.error));
  assert.match(String(answer.error), said);
  assert.deepEqual(board.marks().merged, {});
});

test("HEY-674: a description of exactly the limit with its findings is filed, and one character more is refused", async () => {
  const board = fourHeld();
  const over = await board.file({ description: "x".repeat(49_900), findings: [board.ids[1]] });
  const length = Number(/is (\d+) characters/.exec(String(over[1].error))?.[1]);
  const fitting = 49_900 - (length - 50_000);
  const [refused] = await board.file({ description: "x".repeat(fitting + 1), findings: [board.ids[1]] });
  const [filed, answer] = await board.file({ description: "x".repeat(fitting), findings: [board.ids[1]] });
  assert.deepEqual([refused, filed], [400, 200], String(answer.error));
});
